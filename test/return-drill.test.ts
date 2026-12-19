import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDeps } from '../src/local/deps.ts';
import { ingestHealthAutoExport, rebuildHealthSeries } from '../src/ingest/health.ts';
import { checkFreshness } from '../src/monitor/freshness.ts';
import { collect } from '../src/storage/blob.ts';
import { FsBlobStore } from '../src/storage/fs-blob.ts';

const roots: string[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(roots.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});

function root() {
  const p = mkdtempSync(join(tmpdir(), 'pm-return-drill-'));
  roots.push(p);
  return p;
}

const date = (s: string) => Date.parse(s);
const fmt = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('.000Z', ' +0000');

function payload(at: number, steps: number) {
  const t = fmt(at);
  const next = fmt(at + 60 * 60_000);
  return {
    data: {
      metrics: [
        { name: 'step_count', units: 'count', data: [{ date: t, qty: steps, source: 'Synthetic Watch' }] },
        { name: 'sleep_analysis', units: 'hr', data: [{ date: t, totalSleep: 7.25, source: 'Synthetic Watch' }] },
      ],
      workouts: [{ id: `synthetic-${at}`, name: 'Walk', start: t, end: next, duration: 3600, activeEnergyBurned: { qty: 500, units: 'kcal' }, source: 'Synthetic Watch' }],
    },
  };
}

async function snapshot(blobs: FsBlobStore, prefixes: string[]) {
  const out: Record<string, string> = {};
  for (const prefix of prefixes) {
    for (const key of await collect(blobs.list(prefix))) {
      const bytes = await blobs.get(key);
      out[key] = Buffer.from(bytes ?? []).toString('base64');
    }
  }
  return out;
}

async function copyImmutable(source: FsBlobStore, destination: FsBlobStore) {
  for (const prefix of ['raw/', 'facts/log/']) {
    for (const key of await collect(source.list(prefix))) {
      const body = await source.get(key);
      if (body) await destination.put(key, body, { ifNoneMatch: true });
    }
  }
}

async function allDerived(deps: ReturnType<typeof localDeps>) {
  const seriesKeys = await collect(deps.blobs.list('series/'));
  const series: Record<string, string> = {};
  // Each expected object is represented by its immutable key and exact bytes.
  for (const key of seriesKeys) series[key] = Buffer.from((await deps.blobs.get(key)) ?? []).toString('base64');
  const factEvents = [];
  for (const key of await collect(deps.blobs.list('facts/log/'))) {
    const body = await deps.blobs.get(key);
    if (body) factEvents.push(JSON.parse(new TextDecoder().decode(body)));
  }
  const facts = await deps.facts.list({ statuses: ['proposed', 'active', 'rejected', 'retracted', 'superseded'] });
  return { series, factEvents, facts };
}

describe('offline return-after-two-years drill', () => {
  it('reconstructs all derived data from only immutable raw and fact log, repeatably', async () => {
    const original = localDeps(root());
    const history = [
      date('2024-12-18T20:00:00Z'),
      date('2025-06-18T20:00:00Z'),
      date('2025-12-18T20:00:00Z'),
      date('2026-06-18T20:00:00Z'),
      date('2026-12-18T20:00:00Z'),
    ];

    const uploads = process.env.PM_FULL_DRILL === '1'
      ? Array.from({ length: 731 }, (_, i) => history[0]! + i * 86_400_000)
      : history;
    for (const [i, at] of uploads.entries()) {
      vi.useFakeTimers(); vi.setSystemTime(at);
      await ingestHealthAutoExport(original, new TextEncoder().encode(JSON.stringify(payload(at, 1000 + i))), {});
    }

    // Exercise every material lifecycle status through the real service.
    vi.useFakeTimers(); vi.setSystemTime(history[0]!);
    const proposed = await original.facts.propose({ category: 'preferences', statement: 'Uses synthetic data for this drill.', source: 'return-drill' }, 'agent:drill');
    await original.facts.approve(proposed.fact.id);
    await original.facts.propose({ category: 'nutrition', statement: 'A pending synthetic proposal.', source: 'return-drill' }, 'agent:drill');
    vi.setSystemTime(history[1]!);
    const rejected = await original.facts.propose({ category: 'training', statement: 'Rejected synthetic training proposal.', source: 'return-drill' }, 'agent:drill');
    await original.facts.reject(rejected.fact.id);
    vi.setSystemTime(history[2]!);
    const retractable = await original.facts.assert({ category: 'tendencies', statement: 'A synthetic active fact.', source: 'return-drill' });
    await original.facts.retract(retractable.id);
    vi.setSystemTime(history[3]!);
    const old = await original.facts.assert({ category: 'preferences', statement: 'Prefers old synthetic setting.', source: 'return-drill' });
    const correction = await original.facts.assert({ category: 'preferences', statement: 'Prefers corrected synthetic setting.', source: 'return-drill', supersedes: old.id });
    expect(correction.status).toBe('active');

    // Upload is recent, observations are two years old: upload freshness must not hide stale samples.
    const present = date('2028-12-19T00:00:00Z');
    vi.setSystemTime(present);
    await ingestHealthAutoExport(original, new TextEncoder().encode(JSON.stringify(payload(history[0]!, 9999))), {});
    const freshness = await checkFreshness(original, {
      now: present, timeZone: 'Pacific/Auckland',
      checks: [
        { name: 'push', kind: 'raw', prefix: 'raw/apple-health/', suffixes: ['.json.gz'], maxAgeHours: 28, hint: 'synthetic' },
        { name: 'steps', kind: 'metric', metric: 'step_count', maxAgeHours: 36, hint: 'synthetic' },
      ],
    });
    expect(freshness.results.find((r) => r.name === 'push')?.ok).toBe(true);
    expect(freshness.stale).toContain('steps');

    const immutableBefore = await snapshot(original.blobs, ['raw/', 'facts/log/']);
    const sourceExpected = await allDerived(original);
    const firstRestore = localDeps(root());
    await copyImmutable(original.blobs, firstRestore.blobs);
    const secondRestore = localDeps(root());
    await copyImmutable(original.blobs, secondRestore.blobs);

    const compareComplete = async (restored: ReturnType<typeof localDeps>) => {
      const got = await allDerived(restored);
      expect(got.series).toEqual(sourceExpected.series);
      expect(got.facts).toEqual(sourceExpected.facts);
      expect(got.factEvents).toEqual(sourceExpected.factEvents);
    };

    // Negative control: the fresh store has immutable inputs but no derived view.
    await expect(compareComplete(firstRestore)).rejects.toThrow();
    expect((await collect(firstRestore.blobs.list('series/')))).toHaveLength(0);

    for (const restored of [firstRestore, secondRestore]) {
      const seriesResult = await rebuildHealthSeries(restored);
      expect(seriesResult.failed).toEqual([]);
      expect(seriesResult.rows).toBeGreaterThan(0);
      const factRebuild = await restored.facts.rebuild();
      expect(factRebuild.skipped).toEqual([]);
      await compareComplete(restored);
    }
    expect(await snapshot(original.blobs, ['raw/', 'facts/log/'])).toEqual(immutableBefore);
  }, 120_000);
});
