import { isoNow, newId } from '../core/ids.ts';
import type { BlobStore } from '../storage/blob.ts';
import { rawKey } from '../storage/raw.ts';

/**
 * Harness write-back. Transcripts can be tens of MB, past API Gateway's
 * 10 MB request cap, so the client asks for an upload URL and PUTs the
 * gzipped file straight to storage. A sidecar .meta.json records who sent
 * it and from where.
 */
export interface Uploader {
  /** URL and headers the client must use to PUT the object at `key`. */
  createUpload(key: string, contentType: string, opts?: { signContentType?: boolean }): Promise<{ url: string; headers: Record<string, string> }>;
}

export interface TranscriptRequest {
  harness: string;
  sessionId: string;
  cwd?: string;
  reason?: string;
  endedAt?: string;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const HARNESS = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function validateTranscriptRequest(body: unknown): TranscriptRequest {
  if (typeof body !== 'object' || body === null) throw new Error('Body must be a JSON object');
  const b = body as Record<string, unknown>;
  if (typeof b.harness !== 'string' || !HARNESS.test(b.harness)) throw new Error('harness must match [a-z0-9-]{1,32}');
  if (typeof b.sessionId !== 'string' || !ID.test(b.sessionId)) throw new Error('sessionId must match [A-Za-z0-9._-]{1,128}');
  const opt = (k: string, max: number) => {
    const v = b[k];
    if (v === undefined) return undefined;
    if (typeof v !== 'string' || v.length > max) throw new Error(`${k} must be a string of at most ${max} chars`);
    return v;
  };
  return { harness: b.harness, sessionId: b.sessionId, cwd: opt('cwd', 1024), reason: opt('reason', 64), endedAt: opt('endedAt', 64) };
}

export async function startTranscriptUpload(
  deps: { blobs: BlobStore; uploader: Uploader },
  req: TranscriptRequest,
  caller: string,
): Promise<{ ingestId: string; key: string; upload: { method: 'PUT'; url: string; headers: Record<string, string> } }> {
  const now = Date.now();
  const ingestId = newId(now);
  const key = rawKey(`transcripts/${req.harness}`, ingestId, 'jsonl', now);
  const meta = { ...req, ingestId, key, caller, requestedAt: isoNow(), encoding: 'gzip' };
  await deps.blobs.put(key.replace(/\.jsonl\.gz$/, '.meta.json'), JSON.stringify(meta, null, 2), {
    contentType: 'application/json',
    ifNoneMatch: true,
  });
  const upload = await deps.uploader.createUpload(key, 'application/gzip');
  return { ingestId, key, upload: { method: 'PUT', ...upload } };
}
