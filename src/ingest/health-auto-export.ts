import type { SeriesRow, WorkoutRow } from '../core/types.ts';

/**
 * Normaliser for Health Auto Export's REST JSON
 * (https://help.healthyapps.dev/en/health-auto-export/export-format/health-metrics).
 *
 *   { "data": { "metrics": [{ name, units, data: [{ date, qty, source, ... }] }],
 *               "workouts": [{ id, name, start, end, duration, ... }] } }
 *
 * This is interpretation, not storage: the raw payload is saved before this
 * runs, so a better version of this file can re-derive every row later
 * (`pm rebuild-series`). Unknown fields are kept in `fields` rather than
 * dropped, and samples it cannot parse are counted, not fatal.
 */
export const NORMALISER_VERSION = 'hae-v2';

export interface NormalisedHealth {
  metrics: SeriesRow[];
  workouts: WorkoutRow[];
  skipped: { reason: string; sample: string }[];
}

const DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?[\s  ]*([AaPp][Mm])?\s*(Z|[+-]\d{2}:?\d{2})$/;

/**
 * Parses "yyyy-MM-dd HH:mm:ss Z" ("2024-02-06 14:30:00 -0800"), the 12-hour
 * form iOS produces under some locales ("2024-02-06 2:30:00 PM -0800", with a
 * narrow no-break space), and ISO 8601. Returns null rather than guessing
 * when there is no UTC offset.
 */
export function parseHaeDate(input: unknown): number | null {
  if (typeof input !== 'string') return null;
  const m = DATE_RE.exec(input.trim());
  if (!m) return null;
  const [, y, mo, d, hRaw, mi, s, ms, ampm, off] = m;
  let h = Number(hRaw);
  if (ampm) {
    if (h < 1 || h > 12) return null;
    const pm = ampm.toLowerCase() === 'pm';
    h = (h % 12) + (pm ? 12 : 0);
  }
  if (h > 23 || Number(mi) > 59 || Number(s ?? 0) > 60) return null;
  let offsetMin = 0;
  if (off && off !== 'Z') {
    const sign = off.startsWith('-') ? -1 : 1;
    const digits = off.slice(1).replace(':', '');
    offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
  }
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), h, Number(mi), Number(s ?? 0), Number((ms ?? '0').padEnd(3, '0')));
  // Reject dates JS silently rolled over, e.g. 2024-02-31.
  const check = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  if (check.getUTCMonth() !== Number(mo) - 1 || check.getUTCDate() !== Number(d)) return null;
  return utc - offsetMin * 60_000;
}

type Json = Record<string, unknown>;

const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** First numeric value among the keys most metrics use as their headline. */
function primaryValue(point: Json): number | null {
  for (const k of ['qty', 'Avg', 'totalSleep', 'asleep']) {
    const v = num(point[k]);
    if (v !== null) return v;
  }
  return null;
}

function sourceName(v: unknown): string {
  if (typeof v === 'string') return v;
  if (isObj(v) && typeof v.name === 'string') return v.name;
  return '';
}

/** Reads {qty, units} or a bare number and converts to the wanted unit. */
function quantity(v: unknown, want: 'kcal' | 'km' | 'bpm'): number | null {
  if (typeof v === 'number') return num(v);
  if (!isObj(v)) return null;
  const qty = num(v.qty);
  if (qty === null) return null;
  const units = typeof v.units === 'string' ? v.units.toLowerCase() : '';
  if (want === 'kcal') {
    if (units === 'kj') return qty / 4.184;
    if (units === '' || units === 'kcal' || units === 'cal') return qty;
    return null;
  }
  if (want === 'km') {
    if (units === '' || units === 'km') return qty;
    if (units === 'm') return qty / 1000;
    if (units === 'mi') return qty * 1.609344;
    if (units === 'yd') return qty * 0.0009144;
    return null;
  }
  return qty;
}

export function normaliseHealthAutoExport(payload: unknown, ingestId: string): NormalisedHealth {
  const out: NormalisedHealth = { metrics: [], workouts: [], skipped: [] };
  const data = isObj(payload) && isObj(payload.data) ? payload.data : null;
  if (!data) {
    out.skipped.push({ reason: 'payload has no "data" object', sample: preview(payload) });
    return out;
  }

  for (const metric of Array.isArray(data.metrics) ? data.metrics : []) {
    if (!isObj(metric) || typeof metric.name !== 'string' || !Array.isArray(metric.data)) {
      out.skipped.push({ reason: 'malformed metric', sample: preview(metric) });
      continue;
    }
    const units = typeof metric.units === 'string' ? metric.units : '';
    for (const point of metric.data) {
      if (!isObj(point)) {
        out.skipped.push({ reason: `${metric.name}: sample is not an object`, sample: preview(point) });
        continue;
      }
      const tsMs = parseHaeDate(point.date ?? point.startDate ?? point.start);
      if (tsMs === null) {
        out.skipped.push({ reason: `${metric.name}: unparseable date`, sample: preview(point) });
        continue;
      }
      const { date: _d, qty: _q, source, ...rest } = point;
      out.metrics.push({
        metric: metric.name,
        units,
        tsMs,
        qty: primaryValue(point),
        fields: JSON.stringify(rest),
        source: sourceName(source),
        ingestId,
      });
    }
  }

  for (const w of Array.isArray(data.workouts) ? data.workouts : []) {
    if (!isObj(w)) {
      out.skipped.push({ reason: 'workout is not an object', sample: preview(w) });
      continue;
    }
    const startMs = parseHaeDate(w.start);
    const endMs = parseHaeDate(w.end);
    const name = typeof w.name === 'string' ? w.name : 'Workout';
    if (startMs === null || endMs === null) {
      out.skipped.push({ reason: `workout ${name}: unparseable start/end`, sample: preview(w) });
      continue;
    }
    // v2 puts per-minute series in arrays (heartRateData, route, activeEnergy...).
    // They stay in the raw payload; here we keep only their lengths.
    const fields: Json = {};
    const arrays: Record<string, number> = {};
    for (const [k, v] of Object.entries(w)) {
      if (Array.isArray(v)) arrays[k] = v.length;
      else fields[k] = v;
    }
    if (Object.keys(arrays).length) fields.arrayLengths = arrays;
    const hr = isObj(w.heartRate) ? w.heartRate : null;
    out.workouts.push({
      workoutId: typeof w.id === 'string' && w.id ? w.id : `${name}|${startMs}`,
      name,
      startMs,
      endMs,
      durationS: num(w.duration) ?? (endMs - startMs) / 1000,
      // v1 activeEnergy is a quantity; in v2 it is a series array, so prefer activeEnergyBurned.
      activeEnergyKcal: quantity(w.activeEnergyBurned, 'kcal') ?? (Array.isArray(w.activeEnergy) ? null : quantity(w.activeEnergy, 'kcal')),
      distanceKm: quantity(w.distance, 'km'),
      avgHeartRate: quantity(w.avgHeartRate, 'bpm') ?? (hr ? quantity(hr.avg, 'bpm') : null),
      source: sourceName(w.source),
      fields: JSON.stringify(fields),
      ingestId,
    });
  }
  return out;
}

function preview(v: unknown): string {
  const s = JSON.stringify(v) ?? String(v);
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}
