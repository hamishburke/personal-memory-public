import type { SeriesRow, WorkoutRow } from '../core/types.ts';
import { type NormalisedHealth, parseHaeDate } from './health-auto-export.ts';

/**
 * Normaliser for an Apple Shortcuts automation (free alternative to Health
 * Auto Export Premium). The Shortcut builds one dictionary per sample and
 * posts them grouped by metric:
 *
 *   { "metric": "step_count", "unit": "count",
 *     "samples": [{ "value": 120, "start": "2026-12-17T09:00:00+13:00",
 *                   "end": "2026-12-17T09:10:00+13:00", "source": "Apple Watch" }] }
 *
 * Also accepted: { "metrics": [ <that shape>, ... ] }, a bare array of those,
 * and newline-delimited JSON samples (metric/unit then come from the query
 * string), because how Shortcuts serialises lists and numbers varies.
 * Dates must be ISO 8601 with an offset (Shortcuts: Format Date → ISO 8601).
 *
 * Workouts can come alongside, from a Shortcut, an Android automation or a
 * script, with or without metrics (v4):
 *
 *   { "workouts": [{ "name": "Run", "start": "…+13:00", "end": "…+13:00",
 *                    "distance_km": 5.2, "active_energy_kcal": 410, "avg_heart_rate": 151, "source": "Watch" }] }
 */
export const SHORTCUTS_NORMALISER_VERSION = 'shortcuts-v4';

/** Shortcuts' Health type names → the Health Auto Export names used elsewhere. */
const TYPE_NAMES: Record<string, string> = {
  steps: 'step_count',
  'heart rate': 'heart_rate',
  'resting heart rate': 'resting_heart_rate',
  'heart rate variability': 'heart_rate_variability',
  'walking heart rate average': 'walking_heart_rate_average',
  'active energy': 'active_energy',
  'resting energy': 'basal_energy_burned',
  'walking + running distance': 'walking_running_distance',
  'cycling distance': 'cycling_distance',
  'flights climbed': 'flights_climbed',
  'exercise minutes': 'apple_exercise_time',
  'stand minutes': 'apple_stand_time',
  weight: 'weight_body_mass',
  'body fat percentage': 'body_fat_percentage',
  'lean body mass': 'lean_body_mass',
  'body mass index': 'body_mass_index',
  'vo2 max': 'vo2_max',
  'respiratory rate': 'respiratory_rate',
  'blood oxygen': 'blood_oxygen_saturation',
  sleep: 'sleep_analysis',
  'sleep analysis': 'sleep_analysis',
  'mindful minutes': 'mindful_minutes',
};

export function metricName(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const mapped = TYPE_NAMES[s.toLowerCase()];
  if (mapped) return mapped;
  const slug = s
    .toLowerCase()
    .replace(/\+/g, ' ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return /^[a-z][a-z0-9_]{0,63}$/.test(slug) ? slug : null;
}

/**
 * Numbers may arrive as numbers or as text ("1,234", "72", "0.5", "72 count/min").
 * Commas are only treated as thousands separators in the 1,234,567 pattern.
 */
export function parseValue(v: unknown): { qty: number | null; text?: string } {
  if (typeof v === 'number') return Number.isFinite(v) ? { qty: v } : { qty: null };
  if (typeof v !== 'string') return { qty: null };
  const s = v.trim();
  const m = /^(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s+(.*))?$/.exec(s);
  if (!m) return { qty: null, text: s || undefined };
  const qty = Number(m[1]!.replace(/,/g, ''));
  return Number.isFinite(qty) ? { qty, text: m[2] } : { qty: null, text: s };
}

const SLEEP_STAGES = ['In Bed', 'Asleep', 'Awake', 'Core', 'Deep', 'REM', 'Unspecified'];

/**
 * Shortcuts has been seen to render a sleep stage twice ("CoreCore"). Only an
 * exact doubling of a known stage name is undone; anything else is kept as is.
 */
export function sleepStage(text: string): string {
  for (const stage of SLEEP_STAGES) {
    if (text === stage || text === stage + stage) return stage;
  }
  return text;
}

type Json = Record<string, unknown>;

export type Bucket = 'hour' | 'day';
const HOUR_MS = 3_600_000;

/** The UTC offset written in an ISO 8601 string, in ms; null if it has none. */
function offsetMs(iso: unknown): number | null {
  if (typeof iso !== 'string') return null;
  const m = /(Z|([+-])(\d{2}):?(\d{2}))\s*$/.exec(iso.trim());
  if (!m) return null;
  if (m[1] === 'Z') return 0;
  return (m[2] === '-' ? -1 : 1) * (Number(m[3]) * 60 + Number(m[4])) * 60_000;
}

/**
 * Start of the hour or day containing `ms`, in the sample's own offset.
 * Grouped Shortcuts samples start at their first underlying sample, which
 * moves when a late sample syncs; the bucket boundary does not.
 */
export function bucketStart(ms: number, offset: number, bucket: Bucket): number {
  const size = bucket === 'hour' ? HOUR_MS : 24 * HOUR_MS;
  return Math.floor((ms + offset) / size) * size - offset;
}

/**
 * Older pushes carry no "group" flag. Group by Hour with Fill Missing leaves a
 * clear signature: a zero sample that starts and ends exactly on the hour, and
 * never two samples in the same hour. Anything else is left ungrouped.
 */
function looksHourly(samples: unknown[]): boolean {
  const hours = new Set<number>();
  let filled = false;
  for (const s of samples) {
    if (!isObj(s)) return false;
    const start = s.start ?? s.date ?? s.startDate;
    const ms = parseHaeDate(start);
    const off = offsetMs(start);
    if (ms === null || off === null) return false;
    const hour = bucketStart(ms, off, 'hour');
    if (hours.has(hour)) return false;
    hours.add(hour);
    const end = parseHaeDate(s.end ?? s.endDate);
    if (ms === hour && end === ms && parseValue(s.value ?? s.qty).qty === 0) filled = true;
  }
  return filled;
}

function bucketOf(v: unknown): Bucket | undefined {
  if (typeof v !== 'string') return undefined;
  const b = v.trim().toLowerCase();
  return b === 'hour' || b === 'day' ? b : undefined;
}
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

interface Group {
  metric?: unknown;
  unit?: unknown;
  group?: unknown;
  samples: unknown[];
}

export interface ShortcutsDefaults {
  metric?: string;
  unit?: string;
  /** "hour" or "day": the Shortcut used Group By, so samples are buckets. */
  group?: string;
}

/** Turns any accepted body shape into metric groups. */
export function parseShortcutsBody(text: string, defaults: ShortcutsDefaults): Group[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // Newline-delimited JSON: one sample per line.
    const samples = trimmed.split(/\r?\n/).filter((l) => l.trim()).map((line) => {
      try {
        return JSON.parse(line) as unknown;
      } catch {
        return { __unparsed: line };
      }
    });
    return [{ metric: defaults.metric, unit: defaults.unit, group: defaults.group, samples }];
  }
  const groupOf = (g: unknown): Group | null => {
    if (!isObj(g)) return null;
    let samples = g.samples;
    // A list variable dropped into a text field arrives as one string of lines.
    if (typeof samples === 'string') samples = parseShortcutsBody(samples, {})[0]?.samples ?? [];
    if (isObj(samples)) samples = [samples]; // a single sample is not wrapped in a list
    if (!Array.isArray(samples)) return null;
    return { metric: g.metric ?? g.type ?? defaults.metric, unit: g.unit ?? defaults.unit, group: g.group ?? defaults.group, samples };
  };
  if (isObj(parsed) && Array.isArray(parsed.metrics)) return parsed.metrics.map(groupOf).filter((g): g is Group => g !== null);
  if (Array.isArray(parsed)) {
    // Either a list of groups or a list of samples.
    if (parsed.every((p) => isObj(p) && 'samples' in p)) return parsed.map(groupOf).filter((g): g is Group => g !== null);
    return [{ metric: defaults.metric, unit: defaults.unit, group: defaults.group, samples: parsed }];
  }
  // One NDJSON line is also valid JSON: a lone sample object.
  if (isObj(parsed) && !('samples' in parsed) && ('start' in parsed || 'date' in parsed || 'startDate' in parsed)) {
    return [{ metric: defaults.metric, unit: defaults.unit, group: defaults.group, samples: [parsed] }];
  }
  const g = groupOf(parsed);
  return g ? [g] : [];
}

const numberOf = (v: unknown): number | null => parseValue(v).qty;

/** Workouts sent beside (or instead of) metrics, in a plain shape any sender can build. */
export function parseWorkouts(text: string, ingestId: string, out: NormalisedHealth): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    return;
  }
  if (!isObj(parsed) || !Array.isArray(parsed.workouts)) return;
  for (const w of parsed.workouts) {
    if (!isObj(w)) {
      out.skipped.push({ reason: 'workout is not a JSON object', sample: JSON.stringify(w)?.slice(0, 200) ?? '' });
      continue;
    }
    const startMs = parseHaeDate(w.start ?? w.startDate);
    const endMs = parseHaeDate(w.end ?? w.endDate);
    const name = typeof w.name === 'string' && w.name.trim() ? w.name.trim() : typeof w.type === 'string' && w.type.trim() ? w.type.trim() : 'Workout';
    if (startMs === null || endMs === null || endMs < startMs) {
      out.skipped.push({ reason: `workout ${name}: start and end must be ISO 8601 with an offset`, sample: JSON.stringify(w).slice(0, 200) });
      continue;
    }
    const minutes = numberOf(w.duration_minutes);
    const row: WorkoutRow = {
      workoutId: typeof w.id === 'string' && w.id ? w.id : `${name}|${startMs}`,
      name,
      startMs,
      endMs,
      durationS: numberOf(w.duration_seconds) ?? (minutes === null ? null : minutes * 60) ?? (endMs - startMs) / 1000,
      activeEnergyKcal: numberOf(w.active_energy_kcal ?? w.energy_kcal ?? w.calories),
      distanceKm: numberOf(w.distance_km) ?? ((m) => (m === null ? null : m / 1000))(numberOf(w.distance_meters)),
      avgHeartRate: numberOf(w.avg_heart_rate),
      source: typeof w.source === 'string' ? w.source : '',
      fields: JSON.stringify(w),
      ingestId,
    };
    out.workouts.push(row);
  }
}

export function normaliseShortcuts(text: string, ingestId: string, defaults: ShortcutsDefaults = {}): NormalisedHealth {
  const out: NormalisedHealth = { metrics: [], workouts: [], skipped: [] };
  parseWorkouts(text, ingestId, out);
  const groups = parseShortcutsBody(text, defaults);
  if (groups.length === 0 && out.workouts.length === 0) out.skipped.push({ reason: 'body has no samples', sample: text.slice(0, 200) });
  for (const g of groups) {
    const metric = typeof g.metric === 'string' ? metricName(g.metric) : null;
    if (!metric) {
      out.skipped.push({ reason: 'missing or invalid "metric"', sample: JSON.stringify(g.metric) ?? '' });
      continue;
    }
    const groupUnit = typeof g.unit === 'string' ? g.unit.trim() : '';
    // Sleep stages are intervals, never buckets.
    const bucket: Bucket | undefined = metric === 'sleep_analysis' ? undefined : (bucketOf(g.group) ?? (looksHourly(g.samples) ? 'hour' : undefined));
    for (const s of g.samples) {
      if (!isObj(s) || '__unparsed' in s) {
        out.skipped.push({ reason: `${metric}: sample is not a JSON object`, sample: JSON.stringify(s).slice(0, 200) });
        continue;
      }
      const startMs = parseHaeDate(s.start ?? s.date ?? s.startDate);
      if (startMs === null) {
        out.skipped.push({ reason: `${metric}: start is not ISO 8601 with an offset`, sample: JSON.stringify(s).slice(0, 200) });
        continue;
      }
      const endMs = parseHaeDate(s.end ?? s.endDate);
      const { qty: parsedQty, text: valueText } = parseValue(s.value ?? s.qty);
      let qty = parsedQty;
      let derivedUnits: string | undefined;
      // Category samples (sleep stages) have a text value; their size is the
      // duration, which we compute, so its unit is hours whatever was sent.
      if (qty === null && metric === 'sleep_analysis' && endMs !== null && endMs >= startMs) {
        qty = Math.round(((endMs - startMs) / 3_600_000) * 10_000) / 10_000;
        derivedUnits = 'hr';
      }
      const { value: _v, qty: _q, start: _s, date: _d, startDate: _sd, source, unit, ...rest } = s;
      const fields: Json = { ...rest };
      let tsMs = startMs;
      const off = offsetMs(s.start ?? s.date ?? s.startDate);
      if (bucket && off !== null) {
        tsMs = bucketStart(startMs, off, bucket);
        fields.bucket = bucket;
        if (tsMs !== startMs) fields.firstSampleMs = startMs;
      }
      if (endMs !== null) fields.endMs = endMs;
      if (valueText !== undefined) fields.valueText = metric === 'sleep_analysis' ? sleepStage(valueText) : valueText;
      if (typeof s.value === 'string') fields.valueRaw = s.value;
      const row: SeriesRow = {
        metric,
        units: derivedUnits ?? (typeof unit === 'string' && unit.trim() ? unit.trim() : groupUnit),
        tsMs,
        qty,
        fields: JSON.stringify(fields),
        source: typeof source === 'string' ? source : '',
        ingestId,
      };
      out.metrics.push(row);
    }
  }
  return out;
}
