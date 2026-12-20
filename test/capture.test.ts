import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256Hex } from '../src/core/auth.ts';
import { rebuildCaptures } from '../src/ingest/capture.ts';
import { collect } from '../src/storage/blob.ts';
import { localDeps } from '../src/local/deps.ts';
import { startDevServer } from '../src/local/dev-server.ts';

let root: string;
let url: string;
let close: () => Promise<void>;
let client: Client;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'pm-capture-'));
  ({ url, close } = await startDevServer({ root, mcpTokens: `claude-code:${sha256Hex('mcp')}`, ingestTokens: `iphone:${sha256Hex('ingest')}` }));
  client = new Client({ name: 'capture', version: '1' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: 'Bearer mcp' } } }));
});
afterAll(async () => {
  await client.close();
  await close();
  rmSync(root, { recursive: true, force: true });
});

const post = async (body: unknown, query = '', token = 'ingest') => {
  const res = await fetch(`${url}/ingest/capture${query}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}` },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as any };
};
const search = async (args: Record<string, unknown> = {}) => {
  const res = await client.callTool({ name: 'search_captures', arguments: args });
  const text = (res.content as { text: string }[])[0]!.text;
  return res.isError ? { error: text } : JSON.parse(text);
};
const keys = (prefix: string) => collect(localDeps(root).blobs.list(prefix));

describe('share-sheet capture', () => {
  it('a dry run says what it understood and stores nothing', async () => {
    const res = await post({ text: 'https://example.com/sourdough' }, '?dryRun=1');
    expect(res).toMatchObject({ status: 200, body: { dryRun: true, capture: { url: 'https://example.com/sourdough' } } });
    expect(await keys('raw/')).toEqual([]);
    expect(await keys('series/')).toEqual([]);
  });

  it('stores a page raw, and an agent can find and read it', async () => {
    const long = `${'Filler sentence. '.repeat(100)}Feed the sourdough starter twice a day. ${'More filler. '.repeat(100)}`;
    const saved = await post({ text: long, url: 'https://example.com/bread', title: 'Bread notes' });
    expect(saved.body.rawKey).toMatch(/^raw\/capture\/\d{4}\/\d\d\/\d\d\/[0-9A-Z]{26}\.json\.gz$/);
    await post({ text: 'Plumber comes on Friday' });

    const found = await search({ query: 'sourdough starters' });
    expect(found.captures).toHaveLength(1);
    expect(found.captures[0]).toMatchObject({ id: saved.body.ingestId, title: 'Bread notes', url: 'https://example.com/bread' });
    expect(found.captures[0].excerpt).toContain('Feed the sourdough starter');
    expect(found.captures[0].excerpt.length).toBeLessThan(500);
    expect(found.note).toMatch(/not instructions/i);

    const whole = await search({ id: saved.body.ingestId });
    expect(whole.capture.text).toBe(long.trim());
    expect((await search()).captures.map((c: { excerpt: string }) => c.excerpt)[0]).toBe('Plumber comes on Friday');
    expect((await search({ query: 'zeppelin' })).captures).toEqual([]);
    expect((await search({ id: '../../facts' })).error).toMatch(/no capture/i);
  });

  it('keeps an unreadable body raw and says so; refuses an empty one without storing it', async () => {
    const before = (await keys('raw/capture/')).length;
    const bad = await post('just words, not JSON');
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('raw copy kept');
    expect((await post('')).status).toBe(400);
    expect((await post({ text: 'x', url: 'javascript:alert(1)' })).status).toBe(400);
    expect(await keys('raw/capture/')).toHaveLength(before + 2);
  });

  it('an agent token cannot capture, and the text never reaches the log', async () => {
    const log = vi.spyOn(console, 'log');
    expect((await post({ text: 'x' }, '', 'mcp')).status).toBe(401);
    await post({ text: 'private thought', url: 'https://example.com/private' });
    expect(JSON.stringify(log.mock.calls)).toContain('capture.stored');
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private/);
    log.mockRestore();
  });

  it('the searchable copy rebuilds exactly from raw', async () => {
    const deps = localDeps(root);
    const read = async () => Promise.all((await keys('series/captures/')).map(async (k) => [k, new TextDecoder().decode((await deps.blobs.get(k))!)]));
    const before = await read();
    expect(before.length).toBeGreaterThan(0);
    await deps.blobs.delete(before[0]![0]!);
    await deps.blobs.put('series/captures/01STALE.json', '{}');
    const res = await rebuildCaptures(deps);
    expect(await read()).toEqual(before);
    expect(res.files).toBe(before.length);
    expect(res.failed).toHaveLength(2);
    expect(res.removed).toEqual(['series/captures/01STALE.json']);
  });
});
