import { gunzipSync, gzipSync } from 'node:zlib';
import { newId } from '../core/ids.ts';
import { asciiMetadata, type BlobStore } from './blob.ts';

/**
 * The raw layer: inputs exactly as received, gzipped, never overwritten.
 *
 *   raw/<source>/YYYY/MM/DD/<ingestId>.<ext>.gz
 *
 * Bucket versioning, retention on the bucket and IfNoneMatch on every write
 * are what make "append-only" true in practice, not just by convention.
 */
export interface RawPut {
  source: string;
  ext: string;
  body: Uint8Array;
  contentType: string;
  metadata?: Record<string, string | undefined>;
  now?: number;
}

const SAFE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function rawKey(source: string, ingestId: string, ext: string, now: number): string {
  for (const part of source.split('/')) {
    if (!SAFE.test(part)) throw new Error(`Bad raw source segment: ${part}`);
  }
  if (!/^[a-z0-9.]{1,16}$/.test(ext)) throw new Error(`Bad extension: ${ext}`);
  const d = new Date(now).toISOString();
  return `raw/${source}/${d.slice(0, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)}/${ingestId}.${ext}.gz`;
}

/** Recovers the ingest id from a raw key. */
export function ingestIdFromKey(key: string): string {
  const file = key.slice(key.lastIndexOf('/') + 1);
  return file.slice(0, file.indexOf('.'));
}

export class RawStore {
  constructor(private readonly blobs: BlobStore) {}

  async put(p: RawPut): Promise<{ ingestId: string; key: string }> {
    const now = p.now ?? Date.now();
    const ingestId = newId(now);
    const key = rawKey(p.source, ingestId, p.ext, now);
    await this.blobs.put(key, gzipSync(p.body), {
      contentType: p.contentType,
      ifNoneMatch: true,
      metadata: asciiMetadata({ ...p.metadata, 'content-encoding-stored': 'gzip', 'received-at': new Date(now).toISOString() }),
    });
    return { ingestId, key };
  }

  async get(key: string): Promise<Uint8Array | null> {
    const body = await this.blobs.get(key);
    if (!body) return null;
    return key.endsWith('.gz') ? new Uint8Array(gunzipSync(body)) : body;
  }

  list(prefix: string): AsyncIterable<string> {
    return this.blobs.list(prefix);
  }
}
