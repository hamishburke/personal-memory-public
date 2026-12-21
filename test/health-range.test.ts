import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { localDeps } from '../src/local/deps.ts';
import { buildServer } from '../src/mcp/server.ts';
import { tempDir } from './helpers.ts';

async function setup(timeZone: string) {
  const deps = localDeps(tempDir());
  const list = vi.spyOn(deps.blobs, 'list').mockImplementation(async function* () {});
  const metrics = vi.spyOn(deps.series, 'queryMetrics');
  const workouts = vi.spyOn(deps.series, 'queryWorkouts');
  const server = buildServer({ ...deps, timeZone, allowRawHealth: true }, 'test');
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  async function query(metric: string | undefined, from: string, to: string) {
    const result = await client.callTool(metric
      ? { name: 'query_health', arguments: { metric, from, to } }
      : { name: 'query_workouts', arguments: { from, to } });
    return result.isError ? (result.content as { text: string }[])[0]!.text : null;
  }
  return { client, query, list, metrics, workouts };
}

describe.each(['UTC', 'Pacific/Auckland'])('local health ranges in %s', (zone) => {
  it.each(['step_count', 'sleep_analysis', undefined])('allows 400 dates and rejects 401 before storage (%s)', async (metric) => {
    const { client, query, list, metrics, workouts } = await setup(zone);
    try {
      expect(await query(metric, '2025-01-01', '2026-02-04')).toBeNull();
      expect(list).toHaveBeenCalledTimes(zone === 'UTC' && metric !== 'sleep_analysis' ? 400 : 401);
      expect(await query(metric, '2025-01-01', '2026-02-05')).toMatch(/limit.*400/);
      expect(await query(metric, '2025-01-02', '2025-01-01')).toMatch(/before/);
      expect(metrics.mock.calls.length + workouts.mock.calls.length).toBe(1);
    } finally {
      await client.close();
    }
  });
});

it('counts the local dates touched by exact and mixed bounds, including the sleep cutoff', async () => {
  const { client, query, metrics, workouts } = await setup('Pacific/Auckland');
  try {
    const first = '2024-12-31T11:00:00.123Z'; // Jan 1 in the store
    const last = '2026-02-04T23:59:59.999+13:00';
    expect(await query('step_count', first, last)).toBeNull();
    expect(metrics).toHaveBeenCalledWith(expect.objectContaining({ fromMs: Date.parse(first), toMs: Date.parse(last) }));
    expect(await query(undefined, first, '2026-02-05')).toMatch(/limit.*400/);
    expect(await query(undefined, first, '2026-02-04T11:00:00Z')).toMatch(/limit.*400/);
    expect(workouts).not.toHaveBeenCalled();
    const beforeCutoff = '2026-02-04T17:59:59.999+13:00';
    expect(await query('sleep_analysis', '2025-01-01', beforeCutoff)).toBeNull();
    expect(metrics).toHaveBeenLastCalledWith(expect.objectContaining({ toMs: Date.parse(beforeCutoff) }));
    expect(await query('sleep_analysis', '2025-01-01', '2026-02-04T18:00:00+13:00')).toMatch(/limit.*400/);
    expect(metrics).toHaveBeenCalledTimes(2);
  } finally {
    await client.close();
  }
});
