import type { SeriesRow, WorkoutRow } from '../core/types.ts';
import { type NormalisedHealth, parseHaeDate } from './health-auto-export.ts';

/**
 * Normaliser for Android's Health Connect, as sent by the open-source Health
 * Connect Webhook app (https://github.com/mcnaveen/health-connect-webhook,
 * docs/webhook.md). One JSON object per sync, with an array per data type:
 *
 *   { "timestamp": "…", "app_version": "…", "timezone": "Pacific/Auckland",
 *     "steps": [{ "count": 120, "start_time": "…", "end_time": "…", "metadata": { "data_origin": "…" } }],
 *     "heart_rate": [{ "bpm": 72, "time": "…" }], "sleep": [{ "session_end_time": "…", "duration_seconds": 27000,
 *     "stages": [{ "stage": "deep", "start_time": "…", "end_time": "…" }] }], "exercise": [{ "type": "running", … }] }
 *
 * Rows use the same metric names as Apple Health, so `query_health` and
 * the sleep summary read both the same way. Reproductive health, sexual
 * activity and nutrition are kept raw only: nothing here turns them into
 * rows an app can read. Times must be ISO 8601 with Z or an offset.
 */
export const HEALTH_CONNECT_NORMALISER_VERSION = 'health-connect-v1';

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : null);

/** Health Connect type → [metric, units, value field(s), scale]. The first value field found wins. */
const METRICS: Record<string, { metric: string; units: string; value: string[]; scale?: number }> = {
  steps: { metric: 'step_count', units: 'count', value: ['count'] },
  heart_rate: { metric: 'heart_rate', units: 'count/min', value: ['bpm', 'avg'] },
  resting_heart_rate: { metric: 'resting_heart_rate', units: 'count/min', value: ['bpm', 'avg'] },
  heart_rate_variability: { metric: 'heart_rate_variability', units: 'ms', value: ['rmssd_millis', 'avg'] },
  distance: { metric: 'distance', units: 'km', value: ['meters'], scale: 0.001 },
  active_calories: { metric: 'active_energy', units: 'kcal', value: ['calories'] },
  total_calories: { metric: 'total_energy', units: 'kcal', value: ['calories'] },
  weight: { metric: 'weight_body_mass', units: 'kg', value: ['kilograms'] },
  lean_body_mass: { metric: 'lean_body_mass', units: 'kg', value: ['kilograms'] },
  bone_mass: { metric: 'bone_mass', units: 'kg', value: ['kilograms'] },
  height: { metric: 'height', units: 'm', value: ['meters'] },
  body_fat: { metric: 'body_fat_percentage', units: '%', value: ['percentage'] },
  blood_glucose: { metric: 'blood_glucose', units: 'mmol/L', value: ['mmol_per_liter'] },
  oxygen_saturation: { metric: 'blood_oxygen_saturation', units: '%', value: ['percentage', 'avg'] },
  body_temperature: { metric: 'body_temperature', units: 'degC', value: ['celsius'] },
  respiratory_rate: { metric: 'respiratory_rate', units: 'count/min', value: ['rate', 'avg'] },
  hydration: { metric: 'dietary_water', units: 'L', value: ['liters'] },
  basal_metabolic_rate: { metric: 'basal_metabolic_rate', units: 'W', value: ['watts'] },
  vo2_max: { metric: 'vo2_max', units: 'ml/(kg·min)', value: ['ml_per_kg_per_min'] },
};

/** Kept raw, never summarised into rows: health details an app has no need to read by default. */
const RAW_ONLY = new Set([
  'menstruation_flow', 'menstruation_period', 'intermenstrual_bleeding', 'ovulation_test', 'cervical_mucus',
  'sexual_activity', 'basal_body_temperature', 'nutrition', 'skin_temperature',
]);

/** Envelope fields, not data. `deleted` is ignored: raw is append-only and rows are views. */
const ENVELOPE = new Set(['timestamp', 'app_version', 'timezone', 'deleted', 'syncType', 'sync_type']);

/** Health Connect sleep stages, by name or by the SDK's integer constant, in Apple Health's names. */
const STAGES: Record<string, string> = {
  awake: 'Awake', awake_in_bed: 'Awake', out_of_bed: 'Awake', sleeping: 'Asleep', light: 'Core', deep: 'Deep', rem: 'REM', unknown: 'Unspecified',
  '0': 'Unspecified', '1': 'Awake', '2': 'Asleep', '3': 'Awake', '4': 'Core', '5': 'Deep', '6': 'REM', '7': 'Awake',
};

function sleepStageName(v: unknown): string {
  const key = String(v ?? '').trim().toLowerCase().replace(/^stage_type_/, '').replace(/[\s-]+/g, '_');
  return STAGES[key] ?? 'Unspecified';
}

function source(r: Json): string {
  const m = isObj(r.metadata) ? r.metadata : {};
  const device = isObj(m.device) ? [m.device.manufacturer, m.device.model].filter((x) => typeof x === 'string').join(' ') : '';
  if (device) return device;
  return typeof m.data_origin === 'string' ? m.data_origin : 'Health Connect';
}

function preview(v: unknown): string {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

const hours = (ms: number) => Math.round((ms / 3_600_000) * 10_000) / 10_000;

export function normaliseHealthConnect(payload: unknown, ingestId: string): NormalisedHealth {
  const out: NormalisedHealth = { metrics: [], workouts: [], skipped: [] };
  if (!isObj(payload)) {
    out.skipped.push({ reason: 'body is not a JSON object', sample: preview(payload) });
    return out;
  }
  const row = (metric: string, units: string, tsMs: number, qty: number | null, fields: Json, src: string): SeriesRow => ({
    metric, units, tsMs, qty, fields: JSON.stringify(fields), source: src, ingestId,
  });

  for (const [type, records] of Object.entries(payload)) {
    if (ENVELOPE.has(type)) continue;
    if (!Array.isArray(records)) {
      out.skipped.push({ reason: `${type}: not a list`, sample: preview(records) });
      continue;
    }
    if (RAW_ONLY.has(type)) {
      if (records.length) out.skipped.push({ reason: `${type}: kept raw only, not summarised`, sample: `${records.length} records` });
      continue;
    }
    for (const r of records) {
      if (!isObj(r)) {
        out.skipped.push({ reason: `${type}: record is not an object`, sample: preview(r) });
        continue;
      }
      const src = source(r);
      const { metadata: _m, ...rest } = r;

      if (type === 'sleep') {
        const endMs = parseHaeDate(r.session_end_time ?? r.end_time);
        const duration = num(r.duration_seconds);
        const startMs = parseHaeDate(r.start_time ?? r.session_start_time) ?? (endMs !== null && duration !== null ? endMs - duration * 1000 : null);
        const stages = Array.isArray(r.stages) ? r.stages.filter(isObj) : [];
        let added = 0;
        for (const st of stages) {
          const s = parseHaeDate(st.start_time);
          const e = parseHaeDate(st.end_time);
          if (s === null || e === null || e < s) continue;
          out.metrics.push(row('sleep_analysis', 'hr', s, hours(e - s), { valueText: sleepStageName(st.stage), stage: st.stage, endMs: e }, src));
          added++;
        }
        if (!added && startMs !== null && endMs !== null && endMs > startMs) {
          // A session with no stages is time asleep, as a phone without a watch records it.
          out.metrics.push(row('sleep_analysis', 'hr', startMs, hours(endMs - startMs), { valueText: 'Asleep', endMs }, src));
          added++;
        }
        if (!added) out.skipped.push({ reason: 'sleep: no usable start, end or stages', sample: preview(r) });
        continue;
      }

      if (type === 'exercise') {
        const startMs = parseHaeDate(r.start_time);
        const endMs = parseHaeDate(r.end_time);
        if (startMs === null || endMs === null) {
          out.skipped.push({ reason: 'exercise: start_time or end_time is not ISO 8601 with Z or an offset', sample: preview(r) });
          continue;
        }
        const name = typeof r.type === 'string' && r.type.trim() ? r.type.trim().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()) : 'Workout';
        const meta = isObj(r.metadata) ? r.metadata : {};
        const distance = num(r.distance_meters);
        const workout: WorkoutRow = {
          workoutId: typeof meta.id === 'string' && meta.id ? `hc:${meta.id}` : `hc:${name}|${startMs}`,
          name,
          startMs,
          endMs,
          durationS: num(r.duration_seconds) ?? (endMs - startMs) / 1000,
          activeEnergyKcal: num(r.active_calories) ?? num(r.calories),
          distanceKm: distance === null ? null : distance / 1000,
          avgHeartRate: num(r.avg_heart_rate),
          source: src,
          fields: JSON.stringify(rest),
          ingestId,
        };
        out.workouts.push(workout);
        continue;
      }

      if (type === 'mindfulness') {
        const s = parseHaeDate(r.start_time);
        const e = parseHaeDate(r.end_time);
        const duration = num(r.duration_seconds) ?? (s !== null && e !== null ? (e - s) / 1000 : null);
        if (s === null || duration === null) {
          out.skipped.push({ reason: 'mindfulness: no usable start or duration', sample: preview(r) });
          continue;
        }
        // Titles and notes may be personal writing; keep them raw only.
        out.metrics.push(row('mindful_minutes', 'min', s, Math.round((duration / 60) * 100) / 100, { session_type: r.session_type, endMs: e ?? undefined }, src));
        continue;
      }

      if (type === 'blood_pressure') {
        const t = parseHaeDate(r.time);
        const sys = num(r.systolic);
        const dia = num(r.diastolic);
        if (t === null || (sys === null && dia === null)) {
          out.skipped.push({ reason: 'blood_pressure: no usable time or values', sample: preview(r) });
          continue;
        }
        if (sys !== null) out.metrics.push(row('blood_pressure_systolic', 'mmHg', t, sys, {}, src));
        if (dia !== null) out.metrics.push(row('blood_pressure_diastolic', 'mmHg', t, dia, {}, src));
        continue;
      }

      const spec = METRICS[type];
      if (!spec) {
        out.skipped.push({ reason: `${type}: not a type this version reads (kept raw)`, sample: preview(r) });
        continue;
      }
      const tsMs = parseHaeDate(r.time ?? r.start_time);
      if (tsMs === null) {
        out.skipped.push({ reason: `${type}: time is not ISO 8601 with Z or an offset`, sample: preview(r) });
        continue;
      }
      const field = spec.value.find((f) => num(r[f]) !== null);
      const raw = field ? num(r[field]) : null;
      if (raw === null) {
        out.skipped.push({ reason: `${type}: no value`, sample: preview(r) });
        continue;
      }
      const qty = spec.scale ? Math.round(raw * spec.scale * 1e6) / 1e6 : raw;
      const fields: Json = { ...rest };
      const endMs = parseHaeDate(r.end_time);
      if (endMs !== null) fields.endMs = endMs;
      out.metrics.push(row(spec.metric, spec.units, tsMs, qty, fields, src));
    }
  }
  if (!out.metrics.length && !out.workouts.length && !out.skipped.length) out.skipped.push({ reason: 'body has no records', sample: preview(payload) });
  return out;
}
