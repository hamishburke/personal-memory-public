import { decodeTime } from 'ulid';
import { type BlobStore, collect } from '../storage/blob.ts';
import { type Capture, CAPTURES_ROOT, type CaptureStore } from '../storage/captures.ts';
import { ingestIdFromKey, type RawStore } from '../storage/raw.ts';
import { InvalidPayloadError } from './health.ts';

/**
 * Something the owner shared from their phone: a note, a link or a page.
 *
 *   { "text": "…", "url": "https://…", "title": "…", "source": "Safari" }
 *
 * At least one of text and url is needed. A share sheet often hands over a
 * link as plain text, so a body whose text is only a link counts as that url.
 */
export const CAPTURE_NORMALISER_VERSION = 'capture-v1';

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function webUrl(s: string): string | undefined {
  if (/\s/.test(s)) return undefined;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? s : undefined;
  } catch {
    return undefined;
  }
}

export function normaliseCapture(body: Uint8Array, id: string, capturedAt: string): Capture {
  let p: unknown;
  try {
    p = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new InvalidPayloadError('Body is not JSON');
  }
  if (typeof p !== 'object' || p === null || Array.isArray(p)) throw new InvalidPayloadError('Body is not a JSON object');
  const given = p as Record<string, unknown>;
  const text = str(given.text) ?? '';
  const link = str(given.url);
  if (link && !webUrl(link)) throw new InvalidPayloadError('"url" is not a web address');
  const url = link ?? webUrl(text);
  if (!text && !url) throw new InvalidPayloadError('Nothing to keep: send "text", "url" or both');
  return {
    id,
    capturedAt,
    text: text === url ? '' : text,
    url,
    title: str(given.title)?.slice(0, 300),
    source: str(given.source)?.slice(0, 100),
    normaliser: CAPTURE_NORMALISER_VERSION,
  };
}

const timeOf = (id: string) => new Date(decodeTime(id)).toISOString();

export async function ingestCapture(
  deps: { raw: RawStore; captures: CaptureStore },
  body: Uint8Array,
  caller: string,
  dryRun: boolean,
): Promise<{ ingestId: string; rawKey: string; dryRun: boolean; capture: Omit<Capture, 'text'> & { characters: number } }> {
  if (!body.byteLength) throw new InvalidPayloadError('Body is empty');
  const reply = ({ text, ...rest }: Capture) => ({ ...rest, characters: text.length });
  if (dryRun) {
    return { ingestId: 'dry-run', rawKey: '', dryRun, capture: reply(normaliseCapture(body, 'dry-run', new Date().toISOString())) };
  }
  const { ingestId, key } = await deps.raw.put({
    source: 'capture',
    ext: 'json',
    body,
    contentType: 'application/json',
    metadata: { caller, normaliser: CAPTURE_NORMALISER_VERSION },
  });
  let capture: Capture;
  try {
    capture = normaliseCapture(body, ingestId, timeOf(ingestId));
  } catch (err) {
    throw new InvalidPayloadError(`${(err as Error).message} (raw copy kept at ${key})`);
  }
  await deps.captures.write(capture);
  return { ingestId, rawKey: key, dryRun, capture: reply(capture) };
}

/** Re-derives every readable capture from raw, then removes any that raw no longer explains. */
export async function rebuildCaptures(deps: { raw: RawStore; captures: CaptureStore; blobs: BlobStore }): Promise<{ files: number; failed: string[]; removed: string[] }> {
  const before = await collect(deps.blobs.list(`${CAPTURES_ROOT}/`));
  const keep = new Set<string>();
  const failed: string[] = [];
  let files = 0;
  for await (const key of deps.raw.list('raw/capture/')) {
    const id = ingestIdFromKey(key);
    try {
      const body = await deps.raw.get(key);
      if (!body) throw new Error('not found');
      keep.add(await deps.captures.write(normaliseCapture(body, id, timeOf(id))));
      files += 1;
    } catch (err) {
      keep.add(`${CAPTURES_ROOT}/${id}.json`);
      const reason = err instanceof InvalidPayloadError ? err.message : 'could not rebuild capture';
      failed.push(`${key}: ${reason}`);
    }
  }
  const removed = before.filter((k) => !keep.has(k));
  for (const k of removed) await deps.blobs.delete(k);
  return { files, failed, removed };
}
