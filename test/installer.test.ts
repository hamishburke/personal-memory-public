import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { authenticate, parseTokenTable, sha256Hex } from '../src/core/auth.ts';

type Deps = Record<string, (...args: never[]) => unknown>;
const { run } = createRequire(import.meta.url)('../infra/installer.cjs') as {
  run: (event: object, deps: Deps) => Promise<Record<string, string>>;
};

const files: Record<string, string> = { mcp: 'mcp code', review: 'review code' };
const releaseEvent = (hashes: Record<string, string>) => ({
  RequestType: 'Create',
  ResourceProperties: { Kind: 'release', Version: '1.2.3', BaseUrl: 'https://example.com/v1.2.3', Files: hashes },
});
const releaseDeps = (stored: Map<string, string>, asked: string[] = []): Deps => ({
  fetch: async (url: string) => {
    asked.push(url);
    const body = files[url.split('/').pop()!.replace('.zip', '')];
    return body === undefined ? new Response('', { status: 404 }) : new Response(body);
  },
  putCode: async (key: string, body: Buffer) => void stored.set(key, body.toString()),
});

describe('installer: release', () => {
  it('stores each file that matches its hash, under a key that changes with the code', async () => {
    const stored = new Map<string, string>();
    const asked: string[] = [];
    const keys = await run(releaseEvent({ mcp: sha256Hex('mcp code'), review: sha256Hex('review code') }), releaseDeps(stored, asked));
    expect(asked).toEqual(['https://example.com/v1.2.3/mcp.zip', 'https://example.com/v1.2.3/review.zip']);
    expect(keys.mcp).toContain(sha256Hex('mcp code'));
    expect(stored.get(keys.mcp!)).toBe('mcp code');
    expect(stored.get(keys.review!)).toBe('review code');
  });

  it('stores nothing at all when any file has been changed', async () => {
    const stored = new Map<string, string>();
    await expect(run(releaseEvent({ mcp: sha256Hex('mcp code'), review: sha256Hex('something else') }), releaseDeps(stored))).rejects.toThrow(/does not match/);
    expect(stored.size).toBe(0);
  });

  it('says which download failed', async () => {
    await expect(run(releaseEvent({ gone: sha256Hex('x') }), releaseDeps(new Map()))).rejects.toThrow(/gone\.zip failed: HTTP 404/);
  });
});

describe('installer: tokens', () => {
  const event = (RequestType: string) => ({
    RequestType,
    ResourceProperties: { Kind: 'tokens', Labels: { mcp: ['claude-code'], ingest: ['claude-code-hook', 'iphone'], owner: ['phone'] } },
  });
  const deps = (store: Map<string, string>): Deps => ({
    getToken: async (id: string) => store.get(id),
    createToken: async (id: string, token: string) => void store.set(id, token),
    deleteToken: async (id: string) => void store.delete(id),
  });

  it('returns hashes the server accepts, and never a token', async () => {
    const store = new Map<string, string>();
    const out = await run(event('Create'), deps(store));
    expect([...store.keys()]).toEqual(['mcp/claude-code', 'ingest/claude-code-hook', 'ingest/iphone', 'owner/phone']);
    expect(authenticate(parseTokenTable(out.ingest), `Bearer ${store.get('ingest/iphone')}`)).toBe('iphone');
    expect(authenticate(parseTokenTable(out.mcp), `Bearer ${store.get('owner/phone')}`)).toBeNull();
    for (const token of store.values()) expect(JSON.stringify(out)).not.toContain(token);
  });

  it('keeps the same tokens on an update, and removes them with the stack', async () => {
    const store = new Map<string, string>();
    const first = await run(event('Create'), deps(store));
    expect(await run(event('Update'), deps(store))).toEqual(first);
    await run(event('Delete'), deps(store));
    expect(store.size).toBe(0);
  });
});
