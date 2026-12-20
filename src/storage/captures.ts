import { tokenize } from '../core/search.ts';
import { type BlobStore, collect } from './blob.ts';

/**
 * The readable copy of what the owner shared, one JSON object per capture:
 *
 *   series/captures/<ingestId>.json
 *
 * Derived from raw/capture/, so `pm series rebuild` restores it. It exists
 * because agents may never read raw/.
 */
export const CAPTURES_ROOT = 'series/captures';
/** The newest captures a search reads. Each one is an S3 GET. */
export const SEARCH_LIMIT = 300;
const PARALLEL = 25;

export interface Capture {
  id: string;
  /** ISO 8601, UTC, from the time in the ingest id. */
  capturedAt: string;
  text: string;
  url?: string;
  title?: string;
  source?: string;
  normaliser: string;
}

const keyFor = (id: string) => `${CAPTURES_ROOT}/${id}.json`;
const stem = (t: string) => (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') ? t.slice(0, -1) : t);
const words = (text: string) => new Set(tokenize(text).map(stem));

export class CaptureStore {
  constructor(private readonly blobs: BlobStore) {}

  async write(capture: Capture): Promise<string> {
    const key = keyFor(capture.id);
    await this.blobs.put(key, JSON.stringify(capture), { contentType: 'application/json' });
    return key;
  }

  async get(id: string): Promise<Capture | null> {
    if (!/^[0-9A-Z]{26}$/.test(id)) return null;
    return this.read(keyFor(id));
  }

  /** Best match first, or newest first without a query. `total` says how many exist, `searched` how many were read. */
  async search(query: string | undefined, limit: number): Promise<{ captures: Capture[]; searched: number; total: number }> {
    const keys = (await collect(this.blobs.list(`${CAPTURES_ROOT}/`))).reverse();
    const terms = query === undefined ? [] : [...words(query)];
    const wanted = keys.slice(0, query === undefined ? limit : SEARCH_LIMIT);
    const read: Capture[] = [];
    for (let i = 0; i < wanted.length; i += PARALLEL) {
      const batch = await Promise.all(wanted.slice(i, i + PARALLEL).map((k) => this.read(k)));
      read.push(...batch.filter((c): c is Capture => c !== null));
    }
    if (query === undefined) return { captures: read, searched: read.length, total: keys.length };
    const scored = read.map((capture) => {
      const has = words([capture.title, capture.url, capture.text].join(' '));
      return { capture, hits: terms.filter((t) => has.has(t)).length };
    });
    const captures = scored
      .filter((s) => s.hits > 0)
      .sort((a, b) => b.hits - a.hits || b.capture.id.localeCompare(a.capture.id))
      .slice(0, limit)
      .map((s) => s.capture);
    return { captures, searched: read.length, total: keys.length };
  }

  private async read(key: string): Promise<Capture | null> {
    const body = await this.blobs.get(key);
    return body ? (JSON.parse(new TextDecoder().decode(body)) as Capture) : null;
  }
}

/** The part of a capture around its first matching word. */
export function excerpt(text: string, query: string | undefined, size = 400): string {
  if (text.length <= size) return text;
  const terms = query === undefined ? [] : [...words(query)];
  const lower = text.toLowerCase();
  const at = terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0);
  const start = at.length ? Math.max(0, Math.min(...at) - size / 4) : 0;
  return `${start ? '…' : ''}${text.slice(start, start + size)}${start + size < text.length ? '…' : ''}`;
}
