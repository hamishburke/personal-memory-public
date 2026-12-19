import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { normaliseHealthAutoExport, parseHaeDate } from '../src/ingest/health-auto-export.ts';

const sample = JSON.parse(readFileSync(new URL('./fixtures/hae-sample.json', import.meta.url), 'utf8'));

describe('parseHaeDate', () => {
  it('parses the documented 24-hour format with offset', () => {
    expect(parseHaeDate('2024-02-06 14:30:00 -0800')).toBe(Date.parse('2024-02-06T22:30:00Z'));
  });
  it('parses 12-hour iOS variants, including the narrow no-break space', () => {
    expect(parseHaeDate('2024-02-06 2:30:00 PM -0800')).toBe(Date.parse('2024-02-06T22:30:00Z'));
    expect(parseHaeDate('2024-02-06 2:30:00 pm -0800')).toBe(Date.parse('2024-02-06T22:30:00Z'));
    expect(parseHaeDate('2024-02-06 12:15:00 AM +0000')).toBe(Date.parse('2024-02-06T00:15:00Z'));
    expect(parseHaeDate('2024-02-06 12:15:00 PM +0000')).toBe(Date.parse('2024-02-06T12:15:00Z'));
  });
  it('parses ISO 8601', () => {
    expect(parseHaeDate('2026-12-17T01:02:03.5Z')).toBe(Date.parse('2026-12-17T01:02:03.500Z'));
    expect(parseHaeDate('2026-12-17T14:02:03+13:00')).toBe(Date.parse('2026-12-17T01:02:03Z'));
  });
  it('refuses to guess', () => {
    expect(parseHaeDate('2024-02-06 14:30:00')).toBeNull(); // no offset
    expect(parseHaeDate('2024-02-31 10:00:00 +0000')).toBeNull(); // no such day
    expect(parseHaeDate('2024-02-06 13:00:00 PM +0000')).toBeNull();
    expect(parseHaeDate('16/12/2026 09:00')).toBeNull();
    expect(parseHaeDate(12345)).toBeNull();
  });
});

describe('normaliseHealthAutoExport', () => {
  const n = normaliseHealthAutoExport(sample, 'ING1');

  it('keeps every parseable sample and counts the rest', () => {
    expect(n.metrics).toHaveLength(7);
    expect(n.skipped).toEqual([expect.objectContaining({ reason: 'step_count_bad: unparseable date' })]);
  });

  it('uses qty, then Avg, then totalSleep as the headline value, and keeps all other fields', () => {
    const hr = n.metrics.filter((r) => r.metric === 'heart_rate');
    expect(hr.map((r) => r.qty)).toEqual([64, 70]);
    expect(JSON.parse(hr[0]!.fields)).toEqual({ Min: 58, Avg: 64, Max: 71 });
    expect(hr[1]!.tsMs).toBe(Date.parse('2026-12-16T08:05:00Z'));

    const sleep = n.metrics.find((r) => r.metric === 'sleep_analysis')!;
    expect(sleep.qty).toBe(7.25);
    expect(JSON.parse(sleep.fields)).toMatchObject({ deep: 1.2, rem: 1.95, sleepStart: '2026-12-15 23:10:00 +1300' });

    const bp = n.metrics.find((r) => r.metric === 'blood_pressure')!;
    expect(bp.qty).toBeNull();
    expect(JSON.parse(bp.fields)).toEqual({ systolic: 118, diastolic: 76 });
    expect(bp.source).toBe('Omron');
  });

  it('normalises v2 and v1 workouts, converting units', () => {
    const [strength, ride] = n.workouts;
    expect(strength).toMatchObject({
      workoutId: '8B1C-WORKOUT-1',
      name: 'Traditional Strength Training',
      durationS: 3900,
      avgHeartRate: 121,
      source: 'Hevy',
    });
    expect(strength!.activeEnergyKcal).toBeCloseTo(350, 5); // 1464.4 kJ
    // Per-minute arrays stay in raw; only their sizes are kept here.
    expect(JSON.parse(strength!.fields).arrayLengths).toEqual({ heartRateData: 1, activeEnergy: 1 });

    expect(ride).toMatchObject({ workoutId: `Cycling|${Date.parse('2026-12-16T18:00:00Z')}`, durationS: 2400, activeEnergyKcal: 350 });
    expect(ride!.distanceKm).toBeCloseTo(15, 1);
  });

  it('reports a payload without data instead of throwing', () => {
    expect(normaliseHealthAutoExport({ foo: 1 }, 'X').skipped).toHaveLength(1);
    expect(normaliseHealthAutoExport(null, 'X').skipped).toHaveLength(1);
  });
});
