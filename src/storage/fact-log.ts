import type { FactEvent } from '../core/types.ts';
import type { BlobStore } from './blob.ts';

const PREFIX = 'facts/log/';

/**
 * Append-only log of fact events, one JSON object per key. Keys sort by
 * eventId (a ULID), so listing the prefix replays history in order.
 * `pm export-facts` concatenates it into a single JSONL file.
 */
export class FactLog {
  constructor(private readonly blobs: BlobStore) {}

  static keyFor(e: FactEvent): string {
    const d = new Date(e.at);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    return `${PREFIX}${yyyy}/${mm}/${e.eventId}.json`;
  }

  async append(e: FactEvent): Promise<string> {
    const key = FactLog.keyFor(e);
    await this.blobs.put(key, JSON.stringify(e) + '\n', {
      contentType: 'application/json',
      ifNoneMatch: true,
    });
    return key;
  }

  async *events(): AsyncIterable<FactEvent> {
    for await (const key of this.blobs.list(PREFIX)) {
      if (!key.endsWith('.json')) continue;
      const body = await this.blobs.get(key);
      if (body) yield JSON.parse(new TextDecoder().decode(body)) as FactEvent;
    }
  }
}
