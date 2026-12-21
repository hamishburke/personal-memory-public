import { parquetReadObjects } from 'hyparquet';
import { parquetWriteBuffer } from 'hyparquet-writer';
import { MAX_HEALTH_DAYS } from '../core/time.ts';
import type { SeriesRow, WorkoutRow } from '../core/types.ts';
import { type BlobStore, collect } from './blob.ts';

/**
 * Health series as plain Parquet, one file per (ingest, UTC day):
 *
 *   series/apple-health/metrics/day=2026-12-17/<ingestId>.parquet
 *   series/apple-health/workouts/day=2026-12-17/<ingestId>.parquet
 *
 * The `day=` layout is Hive-style, so Athena (see the Glue table in infra/),
 * DuckDB and Spark all read it as a partition column. Pushes overlap in time,
 * so readers de-duplicate on (metric, timestamp) and keep the row from the
 * newest ingest; the source is only a label on the winning row. Athena users
 * should do the same. The source was once part of the key; that broke the
 * moment the Shortcut started sending a source (the same sample landed twice,
 * once under source="" and once under the new source), so the metric double
 * counted. Decision 27.
 */
export const SERIES_ROOT = 'series/apple-health';
// Allow partial UTC partitions at either edge of a local range, including offset changes.
const MAX_UTC_PARTITIONS = MAX_HEALTH_DAYS + 2;
const DAY_MS = 86_400_000;

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function groupByDay<T>(rows: T[], ts: (r: T) => number): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const day = utcDay(ts(r));
    const list = out.get(day);
    if (list) list.push(r);
    else out.set(day, [r]);
  }
  return out;
}

export function metricsToParquet(rows: SeriesRow[], normaliser: string): Uint8Array {
  const buf = parquetWriteBuffer({
    columnData: [
      { name: 'metric', data: rows.map((r) => r.metric), type: 'STRING', nullable: false },
      { name: 'units', data: rows.map((r) => r.units), type: 'STRING', nullable: false },
      { name: 'ts_ms', data: rows.map((r) => BigInt(r.tsMs)), type: 'INT64', nullable: false },
      { name: 'qty', data: rows.map((r) => r.qty), type: 'DOUBLE', nullable: true },
      { name: 'fields', data: rows.map((r) => r.fields), type: 'STRING', nullable: false },
      { name: 'source', data: rows.map((r) => r.source), type: 'STRING', nullable: false },
      { name: 'ingest_id', data: rows.map((r) => r.ingestId), type: 'STRING', nullable: false },
      { name: 'normaliser', data: rows.map(() => normaliser), type: 'STRING', nullable: false },
    ],
  });
  return new Uint8Array(buf);
}

export function workoutsToParquet(rows: WorkoutRow[], normaliser: string): Uint8Array {
  const buf = parquetWriteBuffer({
    columnData: [
      { name: 'workout_id', data: rows.map((r) => r.workoutId), type: 'STRING', nullable: false },
      { name: 'name', data: rows.map((r) => r.name), type: 'STRING', nullable: false },
      { name: 'start_ms', data: rows.map((r) => BigInt(r.startMs)), type: 'INT64', nullable: false },
      { name: 'end_ms', data: rows.map((r) => BigInt(r.endMs)), type: 'INT64', nullable: false },
      { name: 'duration_s', data: rows.map((r) => r.durationS), type: 'DOUBLE', nullable: true },
      { name: 'active_energy_kcal', data: rows.map((r) => r.activeEnergyKcal), type: 'DOUBLE', nullable: true },
      { name: 'distance_km', data: rows.map((r) => r.distanceKm), type: 'DOUBLE', nullable: true },
      { name: 'avg_heart_rate', data: rows.map((r) => r.avgHeartRate), type: 'DOUBLE', nullable: true },
      { name: 'source', data: rows.map((r) => r.source), type: 'STRING', nullable: false },
      { name: 'fields', data: rows.map((r) => r.fields), type: 'STRING', nullable: false },
      { name: 'ingest_id', data: rows.map((r) => r.ingestId), type: 'STRING', nullable: false },
      { name: 'normaliser', data: rows.map(() => normaliser), type: 'STRING', nullable: false },
    ],
  });
  return new Uint8Array(buf);
}

async function readParquet(body: Uint8Array): Promise<Record<string, unknown>[]> {
  const file = body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer;
  return (await parquetReadObjects({ file })) as Record<string, unknown>[];
}

const toNum = (v: unknown): number | null =>
  typeof v === 'bigint' ? Number(v) : typeof v === 'number' ? v : null;

function rowToMetric(r: Record<string, unknown>): SeriesRow {
  return {
    metric: String(r.metric),
    units: String(r.units),
    tsMs: toNum(r.ts_ms) ?? 0,
    qty: toNum(r.qty),
    fields: String(r.fields),
    source: String(r.source),
    ingestId: String(r.ingest_id),
  };
}

function rowToWorkout(r: Record<string, unknown>): WorkoutRow {
  return {
    workoutId: String(r.workout_id),
    name: String(r.name),
    startMs: toNum(r.start_ms) ?? 0,
    endMs: toNum(r.end_ms) ?? 0,
    durationS: toNum(r.duration_s),
    activeEnergyKcal: toNum(r.active_energy_kcal),
    distanceKm: toNum(r.distance_km),
    avgHeartRate: toNum(r.avg_heart_rate),
    source: String(r.source),
    fields: String(r.fields),
    ingestId: String(r.ingest_id),
  };
}

export class SeriesStore {
  constructor(private readonly blobs: BlobStore) {}

  /** Writes one file per UTC day touched, each row stamped with the normaliser that made it. Returns the keys written. */
  async write(ingestId: string, metrics: SeriesRow[], workouts: WorkoutRow[], normaliser: string): Promise<string[]> {
    const keys: string[] = [];
    for (const [day, rows] of groupByDay(metrics, (r) => r.tsMs)) {
      const key = `${SERIES_ROOT}/metrics/day=${day}/${ingestId}.parquet`;
      await this.blobs.put(key, metricsToParquet(rows, normaliser), { contentType: 'application/vnd.apache.parquet' });
      keys.push(key);
    }
    for (const [day, rows] of groupByDay(workouts, (r) => r.startMs)) {
      const key = `${SERIES_ROOT}/workouts/day=${day}/${ingestId}.parquet`;
      await this.blobs.put(key, workoutsToParquet(rows, normaliser), { contentType: 'application/vnd.apache.parquet' });
      keys.push(key);
    }
    return keys;
  }

  private async *filesInRange(kind: 'metrics' | 'workouts', fromMs: number, toMs: number): AsyncIterable<Uint8Array> {
    if (!(toMs >= fromMs)) throw new Error('"to" must not be before "from"');
    const days = Math.floor(toMs / DAY_MS) - Math.floor(fromMs / DAY_MS) + 1;
    if (days > MAX_UTC_PARTITIONS) throw new Error(`Storage scan exceeds the limit of ${MAX_UTC_PARTITIONS} UTC partitions`);
    for (let d = Math.floor(fromMs / DAY_MS); d * DAY_MS <= toMs; d++) {
      const prefix = `${SERIES_ROOT}/${kind}/day=${utcDay(d * DAY_MS)}/`;
      for (const key of await collect(this.blobs.list(prefix))) {
        if (!key.endsWith('.parquet')) continue;
        const body = await this.blobs.get(key);
        if (body) yield body;
      }
    }
  }

  /** Samples in [fromMs, toMs], de-duplicated on (metric, tsMs), sorted by time. */
  async queryMetrics(opts: { metric?: string; source?: string; fromMs: number; toMs: number }): Promise<SeriesRow[]> {
    const latest = new Map<string, SeriesRow>();
    for await (const body of this.filesInRange('metrics', opts.fromMs, opts.toMs)) {
      for (const raw of await readParquet(body)) {
        const row = rowToMetric(raw);
        if (opts.metric && row.metric !== opts.metric) continue;
        if (row.tsMs < opts.fromMs || row.tsMs > opts.toMs) continue;
        // Source is a label on the winning row, not part of the sample's
        // identity. See Decision 27: the same hour total from a newer ingest
        // overwrites the older one even when their sources differ.
        const key = `${row.metric}\u0000${row.tsMs}`;
        const prev = latest.get(key);
        if (!prev || prev.ingestId < row.ingestId) latest.set(key, row);
      }
    }
    // Filtering by source is a post-dedup step: the winning row's source is
    // the one that surfaces, so an old row whose source matched the filter
    // would still be lost to a newer row whose source did not.
    const filtered = opts.source === undefined ? [...latest.values()] : [...latest.values()].filter((r) => r.source === opts.source);
    return filtered.sort((a, b) => a.tsMs - b.tsMs || a.metric.localeCompare(b.metric));
  }

  async queryWorkouts(opts: { fromMs: number; toMs: number }): Promise<WorkoutRow[]> {
    const latest = new Map<string, WorkoutRow>();
    for await (const body of this.filesInRange('workouts', opts.fromMs, opts.toMs)) {
      for (const raw of await readParquet(body)) {
        const row = rowToWorkout(raw);
        if (row.startMs < opts.fromMs || row.startMs > opts.toMs) continue;
        const prev = latest.get(row.workoutId);
        if (!prev || prev.ingestId < row.ingestId) latest.set(row.workoutId, row);
      }
    }
    return [...latest.values()].sort((a, b) => a.startMs - b.startMs);
  }
}

export interface DailySummary {
  day: string;
  count: number;
  sum: number;
  avg: number;
  min: number;
  max: number;
}

/** Groups by calendar day in `timeZone` (e.g. Pacific/Auckland). Rows with no numeric value are ignored. */
export function summariseDaily(rows: SeriesRow[], timeZone: string): DailySummary[] {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const days = new Map<string, number[]>();
  for (const r of rows) {
    if (r.qty === null) continue;
    const day = fmt.format(new Date(r.tsMs));
    const list = days.get(day);
    if (list) list.push(r.qty);
    else days.set(day, [r.qty]);
  }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, values]) => {
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;
      for (const v of values) {
        sum += v;
        if (v < min) min = v;
        if (v > max) max = v;
      }
      return { day, count: values.length, sum: round(sum), avg: round(sum / values.length), min: round(min), max: round(max) };
    });
}

const round = (n: number) => Math.round(n * 1000) / 1000;
