import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { summariseSleep } from '../src/core/sleep.ts';
import { normaliseHealthConnect } from '../src/ingest/health-connect.ts';

const sample = JSON.parse(readFileSync(new URL('./fixtures/health-connect-sample.json', import.meta.url), 'utf8'));
const TZ = 'Pacific/Auckland';

describe('Health Connect normaliser', () => {
  const n = normaliseHealthConnect(sample, 'id1');
  const rows = (metric: string) => n.metrics.filter((r) => r.metric === metric);

  it('reads steps, heart rate, weight and distance under the Apple Health metric names', () => {
    expect(rows('step_count').map((r) => r.qty)).toEqual([4200, 800]);
    expect(rows('step_count')[0]).toMatchObject({ units: 'count', tsMs: Date.parse('2026-11-04T19:00:00Z'), source: 'com.example.fitness' });
    expect(rows('heart_rate').map((r) => r.qty)).toEqual([64, 72]);
    expect(JSON.parse(rows('heart_rate')[1]!.fields)).toMatchObject({ min: 68, max: 80 });
    expect(rows('weight_body_mass')[0]).toMatchObject({ qty: 74.2, units: 'kg' });
    expect(rows('distance')[0]).toMatchObject({ qty: 5.2, units: 'km' });
    expect(rows('blood_pressure_systolic')[0]!.qty).toBe(118);
    expect(rows('blood_pressure_diastolic')[0]!.qty).toBe(76);
  });

  it('turns sleep stages into a night the sleep summary reads like Apple Health', () => {
    const nights = summariseSleep(rows('sleep_analysis'), TZ, (ms) => new Date(ms).toISOString());
    expect(nights).toHaveLength(1);
    expect(nights[0]).toMatchObject({ night: '2026-11-05', asleepHours: 7, awakeHours: 0.5 });
  });

  it('keeps a sleep session with no stages as time asleep', () => {
    const only = normaliseHealthConnect({ sleep: [{ session_end_time: '2026-11-06T07:00:00+13:00', duration_seconds: 28800 }] }, 'id2');
    expect(only.metrics).toHaveLength(1);
    expect(only.metrics[0]).toMatchObject({ metric: 'sleep_analysis', qty: 8, tsMs: Date.parse('2026-11-05T10:00:00Z') });
  });

  it('reads exercise as workouts', () => {
    expect(n.workouts).toEqual([expect.objectContaining({ workoutId: 'hc:run-1', name: 'Running', durationS: 2400, distanceKm: 6.5, source: 'com.example.fitness' })]);
  });

  it('keeps mindfulness minutes but not the titles or notes', () => {
    const m = rows('mindful_minutes')[0]!;
    expect(m.qty).toBe(10);
    expect(m.fields).not.toContain('private');
  });

  it('keeps reproductive health and nutrition raw only, never as rows', () => {
    expect(n.metrics.some((r) => /menstru|nutrition|dietary_energy/.test(r.metric))).toBe(false);
    expect(n.skipped.map((s) => s.reason)).toEqual(expect.arrayContaining(['menstruation_flow: kept raw only, not summarised', 'nutrition: kept raw only, not summarised']));
  });

  it('counts what it cannot read instead of failing', () => {
    const bad = normaliseHealthConnect({ steps: [{ count: 5, start_time: '2026-11-05 08:00' }, 'x'], something_new: [{ a: 1 }] }, 'id3');
    expect(bad.metrics).toEqual([]);
    expect(bad.skipped).toHaveLength(3);
    expect(normaliseHealthConnect('nope', 'id4').skipped[0]!.reason).toBe('body is not a JSON object');
  });
});
