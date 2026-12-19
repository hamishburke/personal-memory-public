import { isoNow } from '../core/ids.ts';
import type { RawStore } from '../storage/raw.ts';

/** Session summaries written by agents that have no hooks (hosted agents). Stored raw, verbatim. */
export async function saveNote(
  raw: RawStore,
  note: { title: string; text: string; kind: string },
  caller: string,
): Promise<{ ingestId: string; key: string }> {
  const body = JSON.stringify({ ...note, caller, at: isoNow() });
  return raw.put({
    source: `notes/${caller}`,
    ext: 'json',
    body: new TextEncoder().encode(body),
    contentType: 'application/json',
    metadata: { caller, kind: note.kind },
  });
}
