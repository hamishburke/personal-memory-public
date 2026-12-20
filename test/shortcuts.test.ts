import { describe, expect, it } from 'vitest';
import { metricName, normaliseShortcuts, parseValue } from '../src/ingest/shortcuts.ts';

const sample = (over: Record<string, unknown> = {}) => ({
  value: 120,
  start: '2026-12-17T09:00:00+13:00',
  end: '2026-12-17T09:10:00+13:00',
  source: 'Apple Watch',
  ...over,
});

describe('metricName', () => {
  it('maps Shortcuts type names to the Health Auto Export names', () => {
    expect(metricName('Steps')).toBe('step_count');
    expect(metricName('Heart Rate')).toBe('heart_rate');
    expect(metricName('Walking + Running Distance')).toBe('walking_running_distance');
    expect(metricName('step_count')).toBe('step_count');
    expect(metricName('Some New Type')).toBe('some_new_type');
    expect(metricName('  ')).toBeNull();
    expect(metricName('123')).toBeNull();
  });
});

describe('parseValue', () => {
  it('reads numbers and numeric text, including thousands separators and units', () => {
    expect(parseValue(72)).toEqual({ qty: 72 });
    expect(parseValue('1,234')).toEqual({ qty: 1234 });
    expect(parseValue('1,234,567.5')).toEqual({ qty: 1234567.5 });
    expect(parseValue('0.5')).toEqual({ qty: 0.5 });
    expect(parseValue('72 count/min')).toEqual({ qty: 72, text: 'count/min' });
  });
  it('never guesses at ambiguous or non-numeric text', () => {
    expect(parseValue('0,5')).toEqual({ qty: null, text: '0,5' }); // decimal comma: refuse
    expect(parseValue('Core')).toEqual({ qty: null, text: 'Core' });
    expect(parseValue(Number.NaN)).toEqual({ qty: null });
    expect(parseValue(null)).toEqual({ qty: null });
  });
});

describe('normaliseShortcuts', () => {
  it('accepts one metric group', () => {
    const n = normaliseShortcuts(JSON.stringify({ metric: 'Steps', unit: 'count', samples: [sample(), sample({ value: '1,050', start: '2026-12-17T10:00:00+13:00' })] }), 'I1');
    expect(n.skipped).toEqual([]);
    expect(n.metrics.map((r) => [r.metric, r.units, r.qty, r.tsMs, r.source])).toEqual([
      ['step_count', 'count', 120, Date.parse('2026-12-16T20:00:00Z'), 'Apple Watch'],
      ['step_count', 'count', 1050, Date.parse('2026-12-16T21:00:00Z'), 'Apple Watch'],
    ]);
    expect(JSON.parse(n.metrics[0]!.fields)).toEqual({ end: '2026-12-17T09:10:00+13:00', endMs: Date.parse('2026-12-16T20:10:00Z') });
    expect(JSON.parse(n.metrics[1]!.fields).valueRaw).toBe('1,050');
  });

  it('accepts {metrics:[...]}, a list of groups, a list of samples, a single sample object and a samples string', () => {
    const g = { metric: 'heart_rate', unit: 'count/min', samples: [sample({ value: 64 })] };
    expect(normaliseShortcuts(JSON.stringify({ metrics: [g, { ...g, metric: 'Steps' }] }), 'I').metrics).toHaveLength(2);
    expect(normaliseShortcuts(JSON.stringify([g, g]), 'I').metrics).toHaveLength(2);
    expect(normaliseShortcuts(JSON.stringify([sample(), sample()]), 'I', { metric: 'Steps' }).metrics).toHaveLength(2);
    expect(normaliseShortcuts(JSON.stringify({ metric: 'Steps', samples: sample() }), 'I').metrics).toHaveLength(1);
    const asText = [sample(), sample({ value: 5 })].map((s) => JSON.stringify(s)).join('\n');
    expect(normaliseShortcuts(JSON.stringify({ metric: 'Steps', samples: asText }), 'I').metrics.map((r) => r.qty)).toEqual([120, 5]);
  });

  it('accepts newline-delimited samples with the metric from the query string, and counts bad lines', () => {
    const body = `${JSON.stringify(sample())}\nnot json\n\n${JSON.stringify(sample({ value: 7 }))}\n`;
    const n = normaliseShortcuts(body, 'I', { metric: 'Steps', unit: 'count' });
    expect(n.metrics.map((r) => [r.metric, r.qty])).toEqual([['step_count', 120], ['step_count', 7]]);
    expect(n.skipped).toEqual([expect.objectContaining({ reason: 'step_count: sample is not a JSON object' })]);
  });

  it('labels a computed sleep duration in hours even when the Shortcut sends another unit', () => {
    const n = normaliseShortcuts(JSON.stringify({ metric: 'Sleep', unit: 'Count', samples: [sample({ value: 'REM', start: '2026-12-17T01:00:00+13:00', end: '2026-12-17T01:45:00+13:00' })] }), 'I');
    expect(n.metrics[0]).toMatchObject({ units: 'hr', qty: 0.75 });
  });

  it('undoes an exact doubling of a sleep stage name, and nothing else', () => {
    const n = normaliseShortcuts(JSON.stringify({ metric: 'Sleep', samples: ['CoreCore', 'REMREM', 'In BedIn Bed', 'Deep', 'Corey'].map((v) => sample({ value: v })) }), 'I');
    expect(n.metrics.map((r) => JSON.parse(r.fields).valueText)).toEqual(['Core', 'REM', 'In Bed', 'Deep', 'Corey']);
    expect(JSON.parse(n.metrics[0]!.fields).valueRaw).toBe('CoreCore'); // what was sent is kept
  });

  it('snaps grouped buckets to the hour, so re-sends of the same hour share a timestamp', () => {
    const body = (value: number, start: string) => JSON.stringify({ metric: 'Steps', unit: 'count', group: 'hour', samples: [{ value, start, end: '2026-12-17T06:59:00+13:00' }] });
    const a = normaliseShortcuts(body(300, '2026-12-17T06:30:00+13:00'), 'I1').metrics[0]!;
    const b = normaliseShortcuts(body(900, '2026-12-17T06:10:00+13:00'), 'I2').metrics[0]!;
    expect(a.tsMs).toBe(Date.parse('2026-12-17T06:00:00+13:00'));
    expect(b.tsMs).toBe(a.tsMs);
    expect(JSON.parse(b.fields)).toMatchObject({ bucket: 'hour', firstSampleMs: Date.parse('2026-12-17T06:10:00+13:00') });
  });

  it('snaps to the hour in the sample\'s own offset, including half-hour zones', () => {
    const n = normaliseShortcuts(JSON.stringify({ metric: 'Steps', group: 'hour', samples: [{ value: 1, start: '2026-12-17T06:40:00+05:30' }] }), 'I');
    expect(n.metrics[0]!.tsMs).toBe(Date.parse('2026-12-17T06:00:00+05:30'));
  });

  it('snaps day buckets to local midnight', () => {
    const n = normaliseShortcuts(JSON.stringify({ metric: 'Steps', group: 'day', samples: [{ value: 1, start: '2026-12-17T07:12:00+13:00' }] }), 'I');
    expect(n.metrics[0]!.tsMs).toBe(Date.parse('2026-12-17T00:00:00+13:00'));
  });

  it('recognises Group by Hour with Fill Missing even without the flag, as older pushes have none', () => {
    const samples = [
      { value: '22', start: '2026-12-15T00:00:39+13:00', end: '2026-12-15T00:44:58+13:00' },
      { value: '0', start: '2026-12-15T01:00:00+13:00', end: '2026-12-15T01:00:00+13:00' },
      { value: '16', start: '2026-12-15T02:03:42+13:00', end: '2026-12-15T02:03:44+13:00' },
    ];
    const n = normaliseShortcuts(JSON.stringify({ metric: 'Steps', samples }), 'I');
    expect(n.metrics.map((r) => new Date(r.tsMs).toISOString())).toEqual(['2026-12-14T11:00:00.000Z', '2026-12-14T12:00:00.000Z', '2026-12-14T13:00:00.000Z']);
  });

  it('does not infer hourly buckets from ungrouped samples', () => {
    const two = [
      { value: 5, start: '2026-12-15T01:00:00+13:00', end: '2026-12-15T01:00:00+13:00' },
      { value: 7, start: '2026-12-15T01:20:00+13:00', end: '2026-12-15T01:25:00+13:00' },
    ];
    expect(normaliseShortcuts(JSON.stringify({ metric: 'Steps', samples: two }), 'I').metrics.map((r) => r.qty)).toEqual([5, 7]);
    const noFill = [{ value: 5, start: '2026-12-15T01:10:00+13:00' }, { value: 7, start: '2026-12-15T02:20:00+13:00' }];
    expect(normaliseShortcuts(JSON.stringify({ metric: 'Steps', samples: noFill }), 'I').metrics.map((r) => new Date(r.tsMs).getUTCMinutes())).toEqual([10, 20]);
  });

  it('never buckets sleep stages', () => {
    const n = normaliseShortcuts(JSON.stringify({ metric: 'Sleep', group: 'hour', samples: [{ value: 'Core', start: '2026-12-17T01:20:00+13:00', end: '2026-12-17T01:50:00+13:00' }] }), 'I');
    expect(n.metrics[0]!.tsMs).toBe(Date.parse('2026-12-17T01:20:00+13:00'));
  });

  it('treats a lone sample object as one sample', () => {
    expect(normaliseShortcuts(JSON.stringify(sample()), 'I', { metric: 'Steps' }).metrics).toHaveLength(1);
  });

  it('gives sleep stages their duration in hours', () => {
    const n = normaliseShortcuts(JSON.stringify({ metric: 'Sleep', samples: [sample({ value: 'Core', start: '2026-12-16T23:00:00+13:00', end: '2026-12-17T00:30:00+13:00' })] }), 'I');
    expect(n.metrics[0]).toMatchObject({ metric: 'sleep_analysis', units: 'hr', qty: 1.5 });
    expect(JSON.parse(n.metrics[0]!.fields)).toMatchObject({ valueText: 'Core', valueRaw: 'Core' });
  });

  it('skips what it cannot place in time or name, and says why', () => {
    const n = normaliseShortcuts(JSON.stringify({ metrics: [
      { metric: 'Steps', samples: [sample({ start: '17 Dec 2026 at 9:00 AM' }), sample({ start: '2026-12-17T09:00:00' })] },
      { samples: [sample()] },
    ] }), 'I');
    expect(n.metrics).toEqual([]);
    expect(n.skipped.map((s) => s.reason)).toEqual([
      'step_count: start is not ISO 8601 with an offset',
      'step_count: start is not ISO 8601 with an offset',
      'missing or invalid "metric"',
    ]);
    expect(normaliseShortcuts('', 'I').skipped).toEqual([{ reason: 'body has no samples', sample: '' }]);
  });
});

describe('workouts beside metrics', () => {
  const run = { name: 'Run', start: '2026-12-17T17:00:00+13:00', end: '2026-12-17T17:45:00+13:00', distance_km: '5.2', active_energy_kcal: 410, avg_heart_rate: 151, source: 'Watch' };

  it('reads a body of workouts only', () => {
    const n = normaliseShortcuts(JSON.stringify({ workouts: [run] }), 'w1');
    expect(n.skipped).toEqual([]);
    expect(n.workouts).toEqual([expect.objectContaining({ name: 'Run', durationS: 2700, distanceKm: 5.2, activeEnergyKcal: 410, avgHeartRate: 151, source: 'Watch', workoutId: `Run|${Date.parse('2026-12-17T04:00:00Z')}` })]);
  });

  it('reads workouts and metrics in one body', () => {
    const n = normaliseShortcuts(JSON.stringify({ metrics: [{ metric: 'Steps', unit: 'count', samples: [sample()] }], workouts: [{ ...run, distance_km: undefined, distance_meters: 3000, duration_minutes: 40 }] }), 'w2');
    expect(n.metrics).toHaveLength(1);
    expect(n.workouts[0]).toMatchObject({ distanceKm: 3, durationS: 2400 });
  });

  it('skips a workout without an offset on its times', () => {
    const n = normaliseShortcuts(JSON.stringify({ workouts: [{ ...run, end: '2026-12-17 17:45' }] }), 'w3');
    expect(n.workouts).toEqual([]);
    expect(n.skipped[0]!.reason).toMatch(/workout Run: start and end/);
  });
});
