import { parquetReadObjects } from 'hyparquet';
import { describe, expect, it } from 'vitest';
import { formatLocal, parseBound, startOfLocalDay } from '../src/core/time.ts';
import type { SeriesRow } from '../src/core/types.ts';
import { collect } from '../src/storage/blob.ts';
import { FsBlobStore } from '../src/storage/fs-blob.ts';
import { SeriesStore, summariseDaily } from '../src/storage/series.ts';
import { tempDir } from './helpers.ts';

const row = (over: Partial<SeriesRow>): SeriesRow => ({
  metric: 'step_count',
  units: 'count',
  tsMs: Date.parse('2026-12-16T00:00:00Z'),
  qty: 1,
  fields: '{}',
  source: 'Apple Watch',
  ingestId: '01A',
  ...over,
});

describe('time', () => {
  it('finds local midnight in Auckland across DST', () => {
    expect(startOfLocalDay('2026-12-17', 'Pacific/Auckland')).toBe(Date.parse('2026-12-16T11:00:00Z')); // NZDT +13
    expect(startOfLocalDay('2026-07-01', 'Pacific/Auckland')).toBe(Date.parse('2026-06-30T12:00:00Z')); // NZST +12
    // DST starts 02:00 on 27 Sep 2026; midnight that day is still +12.
    expect(startOfLocalDay('2026-09-27', 'Pacific/Auckland')).toBe(Date.parse('2026-09-26T12:00:00Z'));
    expect(startOfLocalDay('2026-09-28', 'Pacific/Auckland')).toBe(Date.parse('2026-09-27T11:00:00Z'));
  });
  it('parses bounds: dates cover the whole local day; timestamps need an offset', () => {
    expect(parseBound('2026-12-17', 'from', 'Pacific/Auckland')).toBe(Date.parse('2026-12-16T11:00:00Z'));
    expect(parseBound('2026-12-17', 'to', 'Pacific/Auckland')).toBe(Date.parse('2026-12-17T11:00:00Z') - 1);
    expect(parseBound('2026-12-17T10:00:00+13:00', 'from', 'UTC')).toBe(Date.parse('2026-12-16T21:00:00Z'));
    expect(() => parseBound('2026-12-17T10:00:00', 'from', 'UTC')).toThrow(/offset/);
    expect(() => parseBound('yesterday', 'from', 'UTC')).toThrow();
  });
  it.each(['2026-02-29', '2026-04-31', '2026-13-01', '2026-02-30T12:00:00Z', '2026-12-17Z'])(
    'rejects invalid calendar bounds in either direction: %s', (input) => {
      for (const side of ['from', 'to'] as const) {
        expect(() => parseBound(input, side, 'UTC')).toThrow();
      }
    },
  );

  it('includes the complete leap day and respects the timestamp offset', () => {
    expect(parseBound('2028-02-29', 'to', 'UTC')).toBe(Date.parse('2028-03-01T00:00:00Z') - 1);
    expect(parseBound('2028-02-29T00:30:00+1300', 'from', 'UTC')).toBe(Date.parse('2028-02-28T11:30:00Z'));
  });

  it('starts a day at its first real instant when clocks skip midnight', () => {
    const zone = 'America/Santiago';
    const first = Date.parse('2024-09-08T01:00:00-03:00');
    expect(startOfLocalDay('2024-09-08', zone)).toBe(first);
    expect(parseBound('2024-09-07', 'to', zone)).toBe(first - 1);
  });

  it('formats local time', () => {
    expect(formatLocal(Date.parse('2026-12-16T11:00:00Z'), 'Pacific/Auckland')).toBe('2026-12-17 00:00:00');
  });
});

describe('SeriesStore', () => {
  it('round-trips Parquet (nulls, int64 timestamps) and partitions by UTC day', async () => {
    const blobs = new FsBlobStore(tempDir());
    const store = new SeriesStore(blobs);
    const rows = [row({ qty: null, fields: '{"systolic":118}' }), row({ tsMs: Date.parse('2026-12-17T23:59:59.999Z'), qty: 2.5 })];
    const keys = await store.write('01A', rows, [], 'test-v1');
    expect(keys).toEqual([
      'series/apple-health/metrics/day=2026-12-16/01A.parquet',
      'series/apple-health/metrics/day=2026-12-17/01A.parquet',
    ]);
    const back = await store.queryMetrics({ fromMs: Date.parse('2026-12-15T00:00:00Z'), toMs: Date.parse('2026-12-18T00:00:00Z') });
    expect(back).toEqual(rows);
    // Each row says which normaliser made it, so a rebuild's effect can be seen in Athena.
    const file = (await blobs.get(keys[0]!))!;
    const stored = await parquetReadObjects({ file: new Uint8Array(file).buffer as ArrayBuffer });
    expect(stored.map((r) => r.normaliser)).toEqual(['test-v1']);
  });

  it('keeps the newest ingest when pushes overlap, and filters by metric, source and range', async () => {
    const store = new SeriesStore(new FsBlobStore(tempDir()));
    const t = Date.parse('2026-12-16T05:00:00Z');
    // The iPhone row at t shares (metric, tsMs) with the Watch row from 01A;
    // 01B's Watch row at t wins the key, so the iPhone row is dropped.
    await store.write('01A', [row({ tsMs: t, qty: 100 }), row({ tsMs: t + 1, qty: 5 }), row({ tsMs: t, qty: 9, source: 'iPhone' })], [], 'test-v1');
    await store.write('01B', [row({ tsMs: t, qty: 150, ingestId: '01B' }), row({ metric: 'heart_rate', tsMs: t, qty: 60, ingestId: '01B' })], [], 'test-v1');

    const steps = await store.queryMetrics({ metric: 'step_count', fromMs: t, toMs: t + 1 });
    expect(steps.map((r) => [r.source, r.qty])).toEqual([['Apple Watch', 150], ['Apple Watch', 5]]);
    const watch = await store.queryMetrics({ metric: 'step_count', source: 'Apple Watch', fromMs: t, toMs: t });
    expect(watch.map((r) => r.qty)).toEqual([150]);
  });

  it('filters by source after de-duplication', async () => {
    // The winning row's source is the one kept; an older row that matched
    // the source filter still gets discarded when a newer row at the same
    // (metric, tsMs) has a different source.
    const store = new SeriesStore(new FsBlobStore(tempDir()));
    const t = Date.parse('2026-12-16T05:00:00Z');
    await store.write('01A', [row({ tsMs: t, qty: 9, source: 'iPhone', ingestId: '01A' })], [], 'test-v1');
    await store.write('01B', [row({ tsMs: t, qty: 150, source: 'Apple Watch', ingestId: '01B' })], [], 'test-v1');
    expect(await store.queryMetrics({ metric: 'step_count', source: 'iPhone', fromMs: t, toMs: t })).toEqual([]);
    expect(await store.queryMetrics({ metric: 'step_count', source: 'Apple Watch', fromMs: t, toMs: t }).then((rs) => rs.map((r) => r.qty))).toEqual([150]);
  });

  it('the same (metric, tsMs) from a newer ingest overwrites an older one, even when their sources differ', async () => {
    // The Shortcut sends no source today, so every row has source "". If the
    // Shortcut later starts sending a source, the same hour total would land
    // under two keys (one with source="", one with source="Apple Watch") and
    // double count. The series de-duplicates on (metric, tsMs); the source is
    // only a label on the winning row.
    const store = new SeriesStore(new FsBlobStore(tempDir()));
    const t = Date.parse('2026-12-16T06:00:00Z');
    await store.write('01A', [row({ tsMs: t, qty: 100, source: '', ingestId: '01A' })], [], 'test-v1');
    await store.write('01B', [row({ tsMs: t, qty: 100, source: 'Apple Watch', ingestId: '01B' })], [], 'test-v1');
    const back = await store.queryMetrics({ metric: 'step_count', fromMs: t - 1, toMs: t + 1 });
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ ingestId: '01B', source: 'Apple Watch', qty: 100 });
  });

  it('caps query ranges', async () => {
    const store = new SeriesStore(new FsBlobStore(tempDir()));
    await expect(store.queryMetrics({ fromMs: 0, toMs: 500 * 86_400_000 })).rejects.toThrow(/limit/);
    await expect(store.queryMetrics({ fromMs: 10, toMs: 5 })).rejects.toThrow(/before/);
  });

  it('summarises by local day', () => {
    const rows = [
      row({ tsMs: Date.parse('2026-12-16T10:59:00Z'), qty: 10 }), // 23:59 on the 16th in Auckland
      row({ tsMs: Date.parse('2026-12-16T11:00:00Z'), qty: 20 }), // 00:00 on the 17th
      row({ tsMs: Date.parse('2026-12-16T12:00:00Z'), qty: 40 }),
      row({ tsMs: Date.parse('2026-12-16T13:00:00Z'), qty: null }),
    ];
    expect(summariseDaily(rows, 'Pacific/Auckland')).toEqual([
      { day: '2026-12-16', count: 1, sum: 10, avg: 10, min: 10, max: 10 },
      { day: '2026-12-17', count: 2, sum: 60, avg: 30, min: 20, max: 40 },
    ]);
  });

  it('lists nothing for a store that does not exist yet', async () => {
    expect(await collect(new FsBlobStore(`${tempDir()}/missing`).list(''))).toEqual([]);
  });
});
