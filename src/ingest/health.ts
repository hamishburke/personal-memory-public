import { type BlobStore, collect } from '../storage/blob.ts';
import type { RawStore } from '../storage/raw.ts';
import { ingestIdFromKey, rawKey } from '../storage/raw.ts';
import { isoNow, newId } from '../core/ids.ts';
import type { Uploader } from './transcripts.ts';
import { SERIES_ROOT, type SeriesStore } from '../storage/series.ts';
import { NORMALISER_VERSION, type NormalisedHealth, normaliseHealthAutoExport } from './health-auto-export.ts';
import { normaliseShortcuts, SHORTCUTS_NORMALISER_VERSION, type ShortcutsDefaults } from './shortcuts.ts';
import { HEALTH_CONNECT_NORMALISER_VERSION, normaliseHealthConnect } from './health-connect.ts';
export type { ShortcutsDefaults } from './shortcuts.ts';

export interface HealthIngestResult {
  ingestId: string;
  rawKey: string;
  metrics: number;
  workouts: number;
  skipped: number;
  skippedExamples: { reason: string; sample: string }[];
  seriesKeys: string[];
  /** The first rows as understood, so a Shortcut's "Show Result" can confirm the format. */
  preview: { metric: string; units: string; at: string; qty: number | null; source: string }[];
}

function preview(n: NormalisedHealth): HealthIngestResult['preview'] {
  return n.metrics.slice(0, 3).map((r) => ({ metric: r.metric, units: r.units, at: new Date(r.tsMs).toISOString(), qty: r.qty, source: r.source }));
}

export class InvalidPayloadError extends Error {}

function parseHealthJson(body: Uint8Array, rawKey?: string): unknown {
  try {
    return JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new InvalidPayloadError(rawKey ? `Body is not JSON (raw copy kept at ${rawKey})` : 'Body is not JSON');
  }
}

/**
 * Previews never write. Real pushes keep the raw body before parsing so
 * `pm series rebuild` can recover it even if interpretation fails.
 */
export async function ingestHealthAutoExport(
  deps: { raw: RawStore; series: SeriesStore },
  body: Uint8Array,
  meta: Record<string, string | undefined>,
  opts: { dryRun?: boolean } = {},
): Promise<HealthIngestResult & { dryRun: boolean }> {
  if (opts.dryRun) {
    return { ...(await normaliseAndWrite(null, parseHealthJson(body), 'dry-run', '')), dryRun: true };
  }
  const { ingestId, key } = await deps.raw.put({
    source: 'apple-health',
    ext: 'json',
    body,
    contentType: 'application/json',
    metadata: { ...meta, normaliser: NORMALISER_VERSION },
  });
  return { ...(await normaliseAndWrite(deps.series, parseHealthJson(body, key), ingestId, key)), dryRun: false };
}

/**
 * Android's Health Connect, from the Health Connect Webhook app. Raw first,
 * like every source; with dryRun nothing is stored and the reply shows what
 * would have been.
 */
export async function ingestHealthConnect(
  deps: { raw: RawStore; series: SeriesStore },
  body: Uint8Array,
  meta: Record<string, string | undefined>,
  opts: { dryRun?: boolean } = {},
): Promise<HealthIngestResult & { dryRun: boolean }> {
  if (opts.dryRun) {
    return { ...(await write(null, normaliseHealthConnect(parseHealthJson(body), 'dry-run'), 'dry-run', '', HEALTH_CONNECT_NORMALISER_VERSION)), dryRun: true };
  }
  const { ingestId, key } = await deps.raw.put({
    source: 'health-connect',
    ext: 'json',
    body,
    contentType: 'application/json',
    metadata: { ...meta, normaliser: HEALTH_CONNECT_NORMALISER_VERSION },
  });
  return { ...(await write(deps.series, normaliseHealthConnect(parseHealthJson(body, key), ingestId), ingestId, key, HEALTH_CONNECT_NORMALISER_VERSION)), dryRun: false };
}

async function normaliseAndWrite(series: SeriesStore | null, payload: unknown, ingestId: string, rawKey: string): Promise<HealthIngestResult> {
  return write(series, normaliseHealthAutoExport(payload, ingestId), ingestId, rawKey, NORMALISER_VERSION);
}

async function write(series: SeriesStore | null, n: NormalisedHealth, ingestId: string, rawKey: string, normaliser: string): Promise<HealthIngestResult> {
  const seriesKeys = series ? await series.write(ingestId, n.metrics, n.workouts, normaliser) : [];
  return {
    ingestId,
    rawKey,
    metrics: n.metrics.length,
    workouts: n.workouts.length,
    skipped: n.skipped.length,
    skippedExamples: n.skipped.slice(0, 5),
    seriesKeys,
    preview: preview(n),
  };
}


/**
 * Apple Shortcuts push. With dryRun nothing is stored at all: the reply
 * shows what would have been, so the Shortcut can be tuned without leaving
 * permanent raw records behind.
 */
export async function ingestShortcuts(
  deps: { raw: RawStore; series: SeriesStore; blobs: BlobStore },
  body: Uint8Array,
  meta: Record<string, string | undefined>,
  opts: ShortcutsDefaults & { dryRun?: boolean },
): Promise<HealthIngestResult & { dryRun: boolean }> {
  const text = new TextDecoder().decode(body);
  const defaults: ShortcutsDefaults = { metric: opts.metric, unit: opts.unit, group: opts.group };
  if (opts.dryRun) {
    return { ...(await write(null, normaliseShortcuts(text, 'dry-run', defaults), 'dry-run', '', SHORTCUTS_NORMALISER_VERSION)), dryRun: true };
  }
  const { ingestId, key } = await deps.raw.put({
    source: 'apple-health-shortcuts',
    ext: 'json',
    body,
    contentType: 'application/json',
    metadata: { ...meta, normaliser: SHORTCUTS_NORMALISER_VERSION },
  });
  // Query-string defaults are part of the input (they name the metric for
  // NDJSON bodies), so keep them beside the untouched raw body for rebuilds.
  if (opts.metric || opts.unit || opts.group) {
    await deps.blobs.put(sidecarKey(key), JSON.stringify(defaults), { contentType: 'application/json', ifNoneMatch: true });
  }
  return { ...(await write(deps.series, normaliseShortcuts(text, ingestId, defaults), ingestId, key, SHORTCUTS_NORMALISER_VERSION)), dryRun: false };
}

/** Largest uploaded Shortcuts body processed; bigger ones stay raw and are reported. */
export const MAX_UPLOAD_BYTES = 32 * 1024 * 1024;
const UPLOAD_SUFFIX = '.upload.json';

export function isShortcutsUpload(key: string): boolean {
  return key.startsWith('raw/apple-health-shortcuts/') && key.endsWith(UPLOAD_SUFFIX);
}

const uploadMetaKey = (key: string) => key.slice(0, -UPLOAD_SUFFIX.length) + '.upload.meta.json';

/**
 * For bodies too big to POST (the Lambda event limit is 6 MB): returns a
 * presigned PUT for an uncompressed JSON body, since a phone can't gzip.
 * Query-string defaults and the caller go in a write-once sidecar first, so
 * the upload is processed and rebuilt exactly like a direct push.
 */
export async function startShortcutsUpload(
  deps: { blobs: BlobStore; uploader: Uploader },
  caller: string,
  defaults: ShortcutsDefaults,
): Promise<{ ingestId: string; key: string; upload: { method: 'PUT'; url: string; headers: Record<string, string> } }> {
  const now = Date.now();
  const ingestId = newId(now);
  const key = rawKey('apple-health-shortcuts', ingestId, 'json', now).replace(/\.json\.gz$/, UPLOAD_SUFFIX);
  const meta = { ingestId, key, caller, defaults, requestedAt: isoNow(), normaliser: SHORTCUTS_NORMALISER_VERSION };
  await deps.blobs.put(uploadMetaKey(key), JSON.stringify(meta, null, 2), { contentType: 'application/json', ifNoneMatch: true });
  const upload = await deps.uploader.createUpload(key, 'application/json', { signContentType: false });
  return { ingestId, key, upload: { method: 'PUT', ...upload } };
}

/** Interprets an uploaded Shortcuts body once it lands (S3 event, or the local dev server). */
export async function processShortcutsUpload(deps: { raw: RawStore; series: SeriesStore }, key: string): Promise<HealthIngestResult> {
  if (!isShortcutsUpload(key)) throw new Error(`Not a Shortcuts upload: ${key}`);
  const body = await deps.raw.get(key);
  if (!body) throw new Error(`Upload ${key} not found`);
  return writeShortcutsUpload(deps, key, body);
}

async function writeShortcutsUpload(deps: { raw: RawStore; series: SeriesStore }, key: string, body: Uint8Array): Promise<HealthIngestResult> {
  if (body.byteLength > MAX_UPLOAD_BYTES) throw new InvalidPayloadError(`Upload ${key} is ${body.byteLength} bytes; the limit is ${MAX_UPLOAD_BYTES}. It is kept raw.`);
  const side = await deps.raw.get(uploadMetaKey(key));
  const defaults = side ? ((JSON.parse(new TextDecoder().decode(side)) as { defaults?: ShortcutsDefaults }).defaults ?? {}) : {};
  const id = ingestIdFromKey(key);
  return write(deps.series, normaliseShortcuts(new TextDecoder().decode(body), id, defaults), id, key, SHORTCUTS_NORMALISER_VERSION);
}

/**
 * Re-derives every series file from the raw layer with the current
 * normalisers, then removes series files the rebuild did not produce: rows an
 * older normaliser placed on another day, or no longer emits, would otherwise
 * survive and be counted twice. Files belonging to a raw object that failed
 * to reinterpret are kept, so a bad normaliser never wipes data. Deletes
 * happen after every write, so readers never see a gap.
 */
export async function rebuildHealthSeries(deps: { raw: RawStore; series: SeriesStore; blobs: BlobStore }): Promise<{ files: number; rows: number; failed: string[]; removed: string[] }> {
  const before = await collect(deps.blobs.list(`${SERIES_ROOT}/`));
  const written = new Set<string>();
  const failedIds = new Set<string>();
  let files = 0;
  let rows = 0;
  const failed: string[] = [];
  const rebuild = async (key: string, run: (body: Uint8Array, id: string) => Promise<HealthIngestResult>) => {
    const id = ingestIdFromKey(key);
    let reason = 'could not read raw object';
    try {
      const body = await deps.raw.get(key);
      if (!body) throw new Error(reason);
      reason = 'could not rebuild series';
      const res = await run(body, id);
      for (const k of res.seriesKeys) written.add(k);
      files += 1;
      rows += res.metrics + res.workouts;
    } catch (err) {
      failedIds.add(id);
      // Parser and storage errors may quote the original health payload.
      failed.push(`${key}: ${err instanceof SyntaxError ? 'not valid JSON' : reason}`);
    }
  };
  for await (const key of deps.raw.list('raw/apple-health/')) {
    if (!key.endsWith('.json.gz')) continue;
    await rebuild(key, (body, id) => normaliseAndWrite(deps.series, JSON.parse(new TextDecoder().decode(body)), id, key));
  }
  for await (const key of deps.raw.list('raw/apple-health-shortcuts/')) {
    if (!key.endsWith('.json.gz')) continue;
    await rebuild(key, async (body, id) => {
      const side = await deps.raw.get(sidecarKey(key));
      const defaults = side ? (JSON.parse(new TextDecoder().decode(side)) as ShortcutsDefaults) : {};
      return write(deps.series, normaliseShortcuts(new TextDecoder().decode(body), id, defaults), id, key, SHORTCUTS_NORMALISER_VERSION);
    });
  }
  for await (const key of deps.raw.list('raw/health-connect/')) {
    if (!key.endsWith('.json.gz')) continue;
    await rebuild(key, (body, id) =>
      write(deps.series, normaliseHealthConnect(JSON.parse(new TextDecoder().decode(body)), id), id, key, HEALTH_CONNECT_NORMALISER_VERSION));
  }
  for await (const key of deps.raw.list('raw/apple-health-shortcuts/')) {
    if (!isShortcutsUpload(key)) continue;
    await rebuild(key, (body) => writeShortcutsUpload(deps, key, body));
  }
  const removed: string[] = [];
  for (const key of before) {
    if (written.has(key) || !key.endsWith('.parquet')) continue;
    if (failedIds.has(ingestIdFromKey(key))) continue;
    await deps.blobs.delete(key);
    removed.push(key);
  }
  return { files, rows, failed, removed };
}

function sidecarKey(rawKey: string): string {
  return rawKey.replace(/\.json\.gz$/, '.defaults.json');
}
