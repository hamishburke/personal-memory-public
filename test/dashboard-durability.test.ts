import { describe, expect, it } from 'vitest';
import { withDeadline, metricValue, cappedResult } from '../dashboard/collectors.js';

describe('dashboard durability helpers', () => {
  it('settles a slow collector at its deadline', async () => {
    await expect(withDeadline(() => new Promise(() => {}), 5, 'slow')).resolves.toEqual({ ok: false, reason: 'timeout' });
  });

  it('distinguishes missing or failed metrics from a real zero', () => {
    expect(metricValue(undefined)).toBeNull();
    expect(metricValue({ Datapoints: [] })).toBeNull();
    expect(metricValue({ Datapoints: [{ Sum: 0 }] }, 'Sum')).toBe(0);
  });

  it('marks capped listings as partial', () => {
    expect(cappedResult({ total: 50000, bytes: 10, newest: [] }, true)).toMatchObject({ partial: true });
    expect(cappedResult({ total: 3, bytes: 10, newest: [] }, false)).toMatchObject({ partial: false });
  });
});
