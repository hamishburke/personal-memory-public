import { describe, expect, it } from 'vitest';
import { nightOf, summariseSleep } from '../src/core/sleep.ts';
import { formatLocal } from '../src/core/time.ts';
import { normaliseHealthAutoExport } from '../src/ingest/health-auto-export.ts';
import { normaliseShortcuts } from '../src/ingest/shortcuts.ts';
import { readFileSync } from 'node:fs';

const TZ = 'Pacific/Auckland';
const fmt = (ms: number) => formatLocal(ms, TZ);
const stage = (value: string, start: string, end: string) => ({ value, start, end });

describe('nightOf', () => {
  it('keeps the 18:00 cutoff when clocks move back at midnight', () => {
    expect(nightOf(Date.parse('2024-04-06T18:00:00-03:00'), 'America/Santiago')).toBe('2024-04-07');
  });

  it('labels a night with the wake-up date; the boundary is 18:00 local', () => {
    expect(nightOf(Date.parse('2026-12-14T23:30:00+13:00'), TZ)).toBe('2026-12-15');
    expect(nightOf(Date.parse('2026-12-15T03:00:00+13:00'), TZ)).toBe('2026-12-15');
    expect(nightOf(Date.parse('2026-12-15T17:59:00+13:00'), TZ)).toBe('2026-12-15'); // afternoon nap
    expect(nightOf(Date.parse('2026-12-15T18:00:00+13:00'), TZ)).toBe('2026-12-16');
  });
});

describe('summariseSleep', () => {
  it('keeps a night that crosses midnight together and leaves Awake out of asleep', () => {
    const body = JSON.stringify({ metric: 'Sleep', samples: [
      stage('Core', '2026-12-14T23:00:00+13:00', '2026-12-15T01:00:00+13:00'),
      stage('Awake', '2026-12-15T01:00:00+13:00', '2026-12-15T01:15:00+13:00'),
      stage('DeepDeep', '2026-12-15T01:15:00+13:00', '2026-12-15T02:15:00+13:00'),
      stage('REM', '2026-12-15T02:15:00+13:00', '2026-12-15T03:45:00+13:00'),
      stage('Core', '2026-12-15T23:30:00+13:00', '2026-12-16T06:30:00+13:00'),
    ] });
    const nights = summariseSleep(normaliseShortcuts(body, 'I').metrics, TZ, fmt);
    expect(nights).toEqual([
      { night: '2026-12-15', start: '2026-12-14 23:00:00', end: '2026-12-15 03:45:00', asleepHours: 4.5, awakeHours: 0.25, inBedHours: 0, stages: { Core: 2, Awake: 0.25, Deep: 1, REM: 1.5 }, samples: 4 },
      { night: '2026-12-16', start: '2026-12-15 23:30:00', end: '2026-12-16 06:30:00', asleepHours: 7, awakeHours: 0, inBedHours: 0, stages: { Core: 7 }, samples: 1 },
    ]);
  });

  it('undoes doubled stage names stored before the normaliser fix', () => {
    const row = { metric: 'sleep_analysis', units: 'hr', tsMs: Date.parse('2026-12-15T01:00:00+13:00'), qty: 1, source: '', ingestId: 'I', fields: JSON.stringify({ valueText: 'DeepDeep', endMs: Date.parse('2026-12-15T02:00:00+13:00') }) };
    expect(summariseSleep([row], TZ, fmt)[0]).toMatchObject({ asleepHours: 1, stages: { Deep: 1 } });
  });

  it('reads Health Auto Export nightly totals', () => {
    const n = normaliseHealthAutoExport(JSON.parse(readFileSync(new URL('./fixtures/hae-sample.json', import.meta.url), 'utf8')), 'I');
    const nights = summariseSleep(n.metrics.filter((r) => r.metric === 'sleep_analysis'), TZ, fmt);
    expect(nights).toEqual([
      { night: '2026-12-16', start: '2026-12-15 23:10:00', end: '2026-12-16 06:45:00', asleepHours: 7.25, awakeHours: 0.3, inBedHours: 0, stages: { Core: 4.1, Deep: 1.2, REM: 1.95, Awake: 0.3 }, samples: 1 },
    ]);
  });

  it('ignores the zero-length placeholder a broken Shortcut sent', () => {
    const body = JSON.stringify({ metric: 'Sleep', samples: [stage('CoreCore', '2026-12-17T23:00:00+13:00', '2026-12-17T23:00:00+13:00')] });
    expect(summariseSleep(normaliseShortcuts(body, 'I').metrics, TZ, fmt)).toEqual([]);
  });
});
