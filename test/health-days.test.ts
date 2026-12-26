import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { healthDays } from '../src/core/health-days.ts';
import type { SeriesRow, WorkoutRow } from '../src/core/types.ts';
import { FsBlobStore } from '../src/storage/fs-blob.ts';
import { SeriesStore } from '../src/storage/series.ts';
import { buildQuery } from '../dashboard/src/lib/sql.ts';

const zone = 'Pacific/Auckland';
const at = (s: string) => Date.parse(s + '+13:00');
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
function store() {
  const dir = mkdtempSync(join(tmpdir(), 'pm-health-'));
  dirs.push(dir);
  return new SeriesStore(new FsBlobStore(dir));
}
const steps = (time: string, qty: number, ingestId = 'A'): SeriesRow => ({ metric: 'step_count', units: 'count', tsMs: at(time), qty, fields: '{}', source: 'phone', ingestId });

it('gives each local day its steps and the sleep it woke from, without counting a repeated push twice', async () => {
  const series = store();
  await series.write('A', [steps('2026-12-26T00:30:00', 400), steps('2026-12-26T23:30:00', 600)], [], 'v1');
  await series.write('B', [steps('2026-12-26T23:30:00', 650, 'B'),
    { metric: 'sleep_analysis', units: 'hr', tsMs: at('2026-12-26T22:00:00'), qty: 7.5, fields: JSON.stringify({ valueText: 'Core' }), source: 'watch', ingestId: 'B' },
  ], [], 'v1');
  const result = await healthDays(series, { now: at('2026-12-27T09:00:00'), zone, days: 3 });
  expect(result.days).toEqual([
    { day: '2026-12-25', steps: null, asleepHours: null },
    { day: '2026-12-26', steps: 1050, asleepHours: null },
    { day: '2026-12-27', steps: null, asleepHours: 7.5 },
  ]);
});
it('lists workouts newest first, and only the fields the page shows', async () => {
  const series = store();
  const workout = (workoutId: string, name: string, start: string): WorkoutRow => ({ workoutId, name, startMs: at(start), endMs: at(start) + 1800000,
    durationS: 1800, activeEnergyKcal: null, distanceKm: 5.123, avgHeartRate: 150, fields: '{}', source: 'watch', ingestId: 'A' });
  await series.write('A', [], [workout('1', 'Run', '2026-12-25T07:00:00'), workout('2', 'Strength', '2026-12-26T07:00:00')], 'v1');
  const { workouts } = await healthDays(series, { now: at('2026-12-27T09:00:00'), zone, days: 3 });
  expect(workouts).toEqual([
    { name: 'Strength', startMs: at('2026-12-26T07:00:00'), minutes: 30, distanceKm: 5.12 },
    { name: 'Run', startMs: at('2026-12-25T07:00:00'), minutes: 30, distanceKm: 5.12 },
  ]);
});
it('builds queries that keep only the newest copy of each record, before adding anything up', () => {
  const base = { dataset: 'health_metrics', aggregate: 'sum', measure: 'qty', group: 'day', metric: 'step_count', source: "Sam's watch", order: 'asc', limit: 100, range: 7 };
  const sql = buildQuery(base, at('2026-12-27T09:00:00'), zone);
  expect(sql).toContain('PARTITION BY metric, ts_ms ORDER BY ingest_id DESC');
  expect(sql).toMatch(/FROM health_metrics WHERE day BETWEEN '2026-12-21' AND '2026-12-27'\)/);
  // The source is a label on the copy that's kept, so it's filtered afterwards.
  expect(sql).toMatch(/WHERE newest = 1 AND metric = 'step_count' AND source = 'Sam''s watch'/);
  expect(buildQuery({ ...base, dataset: 'health_workouts', measure: 'duration_s', range: 0 }, 0, zone)).toContain('PARTITION BY workout_id ORDER BY ingest_id DESC');
});
