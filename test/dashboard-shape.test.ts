import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.resetModules();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());
const load = () => import('../dashboard/src/lib/shape.ts');

it('gives back sizes on the next visit, and never more rows than asked', async () => {
  (await load()).remember('facts', 500);
  (await load()).remember('hold-connect-wide', [1280, 412]);
  vi.resetModules();
  const { recall, recallAll } = await load();
  expect(recall('facts', 3)).toBe(60);
  expect(recallAll('hold-connect-wide', [])).toEqual([1280, 412]);
  expect(recallAll('hold-connect-wide', [], 400)).toEqual([400, 400]);
});

it('ignores damaged storage, and works without any', async () => {
  store.set('pm-shape', JSON.stringify({ facts: '<img>', topics: [1, null], apps: -4 }));
  const { recall, recallAll } = await load();
  expect([recall('facts', 3), recall('apps', 2), recallAll('topics', [9])]).toEqual([3, 2, [9]]);
  store.set('pm-shape', '{');
  vi.resetModules();
  expect((await load()).recall('facts', 7)).toBe(7);
  vi.stubGlobal('localStorage', undefined);
  vi.resetModules();
  const bare = await load();
  bare.remember('facts', 5);
  expect(bare.recall('facts', 1)).toBe(5);
});
