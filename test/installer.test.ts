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
  const event = (RequestType: string, extra = {}) => ({
    RequestType,
    ResourceProperties: { Kind: 'tokens', Labels: { mcp: ['claude-code'], ingest: ['claude-code-hook', 'iphone'], owner: ['phone'] }, ...extra },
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

  it('keeps tokens from an existing store working, and lists every label without a hash', async () => {
    const store = new Map<string, string>();
    const old = sha256Hex('old phone token');
    const out = await run(event('Create', { Keep: { mcp: '', ingest: '', owner: `old-phone:${old}` } }), deps(store));
    expect(authenticate(parseTokenTable(out.owner), 'Bearer old phone token')).toBeNull(); // spaces are not a token
    expect(parseTokenTable(out.owner).map((t) => t.label)).toEqual(['phone', 'old-phone']);
    expect(JSON.parse(out.labels!)).toContainEqual({ scope: 'owner', label: 'old-phone' });
    expect(out.labels).not.toContain(old);
  });

  it('refuses a kept token that is not a label and hash, without repeating it', async () => {
    const failed = run(event('Create', { Keep: { owner: 'phone:pm_owner_pasted_by_mistake' } }), deps(new Map()));
    await expect(failed).rejects.toThrow(/label:sha256/);
    await expect(failed).rejects.not.toThrow(/pasted_by_mistake/);
  });
});

describe('installer: spending alert', () => {
  const event = (RequestType: string, extra = {}) => ({
    RequestType,
    ResourceProperties: { Kind: 'budget', Email: 'owner@example.com', Limit: '5', Region: 'ap-southeast-6', ...extra },
  });
  const budget = (fail?: string) => {
    const calls: unknown[] = [];
    return {
      calls,
      deps: {
        deleteBudget: async () => void calls.push('delete'),
        createBudget: async (b: unknown) => {
          if (fail) throw new Error(fail);
          calls.push(b);
        },
      } as Deps,
    };
  };

  it('sets the same limits as the normal deploy', async () => {
    const { calls, deps } = budget();
    expect((await run(event('Create'), deps)).status).toBe('On: $5 a month');
    expect(calls[1]).toMatchObject({
      Budget: { BudgetLimit: { Amount: '5', Unit: 'USD' }, CostFilters: { Region: ['ap-southeast-6'] }, TimeUnit: 'MONTHLY', BudgetType: 'COST' },
    });
    const notes = (calls[1] as { NotificationsWithSubscribers: { Notification: { NotificationType: string; Threshold: number } }[] }).NotificationsWithSubscribers;
    expect(notes.map((n) => [n.Notification.NotificationType, n.Notification.Threshold])).toEqual([['ACTUAL', 80], ['ACTUAL', 100], ['FORECASTED', 100]]);
  });

  it('is off without an email or with a limit of 0, and goes with the stack', async () => {
    for (const e of [event('Update', { Email: '' }), event('Update', { Limit: '0' }), event('Delete')]) {
      const { calls, deps } = budget();
      await run(e, deps);
      expect(calls).toEqual(['delete']);
    }
  });

  it('says so, and still installs, if the account is not allowed to create one', async () => {
    expect((await run(event('Create'), budget('not allowed').deps)).status).toBe('Not set up: not allowed');
  });
});
