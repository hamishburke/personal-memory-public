/**
 * The storage seam. Raw data, the fact log and Parquet series all sit on this
 * one interface, so the only AWS-specific storage code is S3BlobStore.
 */
export interface PutOptions {
  contentType?: string;
  /** Fail instead of overwriting an existing key. The raw layer and fact log always set this. */
  ifNoneMatch?: boolean;
  /** ASCII-only metadata stored with the object. */
  metadata?: Record<string, string>;
}

export interface BlobStore {
  put(key: string, body: Uint8Array | string, options?: PutOptions): Promise<void>;
  /** Returns null when the key does not exist. */
  get(key: string): Promise<Uint8Array | null>;
  /** Keys under a prefix, in lexicographic order. */
  list(prefix: string): AsyncIterable<string>;
  /**
   * Removes a derived object. Only `series/` may be deleted: raw data and the
   * fact log are never removed, and this refuses them whatever the caller.
   */
  delete(key: string): Promise<void>;
}

export const DELETABLE_PREFIX = 'series/';

export function assertDeletable(key: string): void {
  if (!key.startsWith(DELETABLE_PREFIX) || key.includes('..')) throw new Error(`Refusing to delete ${key}: only ${DELETABLE_PREFIX} is derived data`);
}

export class KeyExistsError extends Error {
  constructor(key: string) {
    super(`Refusing to overwrite existing key: ${key}`);
    this.name = 'KeyExistsError';
  }
}

/** Keeps object metadata to printable ASCII, which S3 requires. */
export function asciiMetadata(input: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v === undefined || v === '') continue;
    const key = k.toLowerCase().replace(/[^a-z0-9-]/g, '-');
    out[key] = v.replace(/[^\x20-\x7e]/g, '?').slice(0, 256);
  }
  return out;
}

export async function collect<T>(iter: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iter) out.push(item);
  return out;
}
