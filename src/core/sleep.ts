import { parseHaeDate } from '../ingest/health-auto-export.ts';
import { sleepStage } from '../ingest/shortcuts.ts';
import type { SeriesRow } from './types.ts';

/**
 * Per-night sleep summary. A night is labelled with the date you wake up,
 * and runs from 18:00 the evening before to 18:00 that day (local time), so
 * a night that crosses midnight stays together and an afternoon nap counts
 * toward that day.
 *
 * Works for both inputs:
 * - stage segments (Shortcuts, or Health Auto Export with Summarize off):
 *   one row per stage, qty = hours, stage name in fields.valueText or fields.value
 * - nightly totals (Health Auto Export with Summarize on): one row per night,
 *   qty = totalSleep, stage hours in fields (core, deep, rem, awake, inBed)
 */
const ASLEEP = new Set(['Core', 'Deep', 'REM', 'Asleep', 'Unspecified']);
const CUTOFF_HOURS = 6; // shifting by +6 h moves the 18:00 boundary to midnight

export interface NightSummary {
  /** Local date of waking, YYYY-MM-DD. */
  night: string;
  /** First stage start and last stage end, local time (segments only). */
  start?: string;
  end?: string;
  asleepHours: number;
  awakeHours: number;
  inBedHours: number;
  stages: Record<string, number>;
  samples: number;
}

function localDate(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
}

export function nightOf(startMs: number, timeZone: string): string {
  return localDate(startMs + CUTOFF_HOURS * 3_600_000, timeZone);
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function summariseSleep(rows: SeriesRow[], timeZone: string, formatLocal: (ms: number) => string): NightSummary[] {
  interface Acc { stages: Record<string, number>; total: number | null; first: number; last: number; samples: number }
  const nights = new Map<string, Acc>();
  for (const r of rows) {
    const f = JSON.parse(r.fields) as Record<string, unknown>;
    const key = nightOf(r.tsMs, timeZone);
    const acc = nights.get(key) ?? { stages: {}, total: null, first: Infinity, last: -Infinity, samples: 0 };
    acc.samples += 1;
    const named = typeof f.valueText === 'string' ? f.valueText : typeof f.value === 'string' ? f.value : null;
    const stage = named === null ? null : sleepStage(named);
    if (stage !== null) {
      // A stage segment.
      if (r.qty !== null) acc.stages[stage] = (acc.stages[stage] ?? 0) + r.qty;
      const end = typeof f.endMs === 'number' ? f.endMs : r.tsMs + (r.qty ?? 0) * 3_600_000;
      acc.first = Math.min(acc.first, r.tsMs);
      acc.last = Math.max(acc.last, end);
    } else {
      // A nightly total from Health Auto Export.
      const pick = (k: string) => (typeof f[k] === 'number' ? (f[k] as number) : 0);
      for (const [name, k] of [['Core', 'core'], ['Deep', 'deep'], ['REM', 'rem'], ['Asleep', 'asleep'], ['Awake', 'awake'], ['In Bed', 'inBed']] as const) {
        if (pick(k) > 0) acc.stages[name] = (acc.stages[name] ?? 0) + pick(k);
      }
      if (r.qty !== null) acc.total = (acc.total ?? 0) + r.qty;
      const s0 = parseHaeDate(f.sleepStart), s1 = parseHaeDate(f.sleepEnd);
      if (s0 !== null) acc.first = Math.min(acc.first, s0);
      if (s1 !== null) acc.last = Math.max(acc.last, s1);
    }
    nights.set(key, acc);
  }
  return [...nights.entries()]
    // A night with no time in any stage carries no information (e.g. a zero-length placeholder).
    .filter(([, a]) => (a.total ?? 0) > 0 || Object.values(a.stages).some((h) => h > 0))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([night, a]) => {
      let asleep = 0;
      for (const [s, h] of Object.entries(a.stages)) if (ASLEEP.has(s)) asleep += h;
      if (a.total !== null && asleep === 0) asleep = a.total; // totals with no stage breakdown
      return {
        night,
        start: Number.isFinite(a.first) ? formatLocal(a.first) : undefined,
        end: Number.isFinite(a.last) ? formatLocal(a.last) : undefined,
        asleepHours: r2(asleep),
        awakeHours: r2(a.stages.Awake ?? 0),
        inBedHours: r2(a.stages['In Bed'] ?? 0),
        stages: Object.fromEntries(Object.entries(a.stages).map(([k, v]) => [k, r2(v)])),
        samples: a.samples,
      };
    });
}
