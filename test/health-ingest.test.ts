import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '../src/core/auth.ts';
import { newId } from '../src/core/ids.ts';
import { ingestHealthAutoExport, processShortcutsUpload, rebuildHealthSeries } from '../src/ingest/health.ts';
import { localDeps } from '../src/local/deps.ts';
import { startDevServer } from '../src/local/dev-server.ts';
import { collect } from '../src/storage/blob.ts';
import { SERIES_ROOT } from '../src/storage/series.ts';
import { tempDir } from './helpers.ts';

const sample = readFileSync(new URL('./fixtures/hae-sample.json', import.meta.url));

describe('Health Auto Export previews', () => {
  it.each(['1', 'true'])('dryRun=%s leaves no raw or derived files, even for invalid JSON', async (flag) => {
    const root = tempDir();
    const { blobs } = localDeps(root);
    const server = await startDevServer({ root, mcpTokens: '', ingestTokens: `phone:${sha256Hex('test')}` });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const post = (body: Buffer | string, query = `?dryRun=${flag}`) =>
      fetch(`${server.url}/ingest/apple-health${query}`, {
        method: 'POST', headers: { authorization: 'Bearer test', 'content-type': 'application/json' }, body,
      });
    try {
      const valid = await post(sample);
      const invalid = await post('malformed sample');
      expect(await collect(blobs.list(''))).toEqual([]);
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toEqual({ error: 'Body is not JSON' });
      expect(valid.status).toBe(200);
      const preview = await valid.json();
      expect(preview).toMatchObject({
        dryRun: true, ingestId: 'dry-run', rawKey: '', seriesKeys: [], metrics: 7, workouts: 2, skipped: 1,
      });
      const saved = (await (await post(sample, '')).json()) as { preview: unknown; skippedExamples: unknown };
      expect(preview).toMatchObject({ preview: saved.preview, skippedExamples: saved.skippedExamples });
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/Apple Watch|step_count|malformed sample|skippedExamples|preview/);
    } finally {
      log.mockRestore();
      await server.close();
    }
  });
});

describe('health series recovery', () => {
  it.each([
    ['direct', 'missing'], ['direct', 'throws'], ['upload', 'missing'], ['upload', 'throws'],
  ])('preserves existing files on a failed raw read (%s, %s)', async (source, failure) => {
    const deps = localDeps(tempDir());
    const { blobs, raw } = deps;
    const ingestUpload = async () => {
      const key = `raw/apple-health-shortcuts/2026/12/16/${newId()}.upload.json`;
      const start = '2026-12-16T08:00:00Z';
      await blobs.put(key, JSON.stringify({
        metric: 'Steps', samples: [{ start, value: 10 }],
        workouts: [{ name: 'Walk', start, end: '2026-12-16T08:10:00Z' }],
      }), { ifNoneMatch: true });
      return processShortcutsUpload(deps, key);
    };
    const affected = await (source === 'upload' ? ingestUpload() : ingestHealthAutoExport(deps, sample, {}));
    expect(affected.metrics).toBeGreaterThan(0);
    expect(affected.workouts).toBeGreaterThan(0);
    const snapshot = () => Promise.all(affected.seriesKeys.map((key) => blobs.get(key)));
    const before = await snapshot();
    const healthy = await ingestHealthAutoExport(deps, sample, {});
    const missing = healthy.seriesKeys[0]!;
    await blobs.delete(missing);
    const stale = `${SERIES_ROOT}/metrics/day=2025-01-01/${healthy.ingestId}.parquet`;
    await blobs.put(stale, 'obsolete');

    const get = raw.get.bind(raw);
    vi.spyOn(raw, 'get').mockImplementation(async (key) => {
      if (key !== affected.rawKey) return get(key);
      if (failure === 'throws') throw new Error('private sample text');
      return null;
    });
    const result = await rebuildHealthSeries(deps);
    expect(result.failed).toEqual([expect.stringContaining(affected.rawKey)]);
    expect(result.failed[0]).not.toContain('private sample text');
    expect(result.files).toBe(1);
    expect(result.removed).toEqual([stale]);
    expect(await blobs.get(stale)).toBeNull();
    expect(await blobs.get(missing)).not.toBeNull();
    expect(await snapshot()).toEqual(before);
  });
});
