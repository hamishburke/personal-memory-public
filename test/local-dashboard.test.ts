import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { localDeps } from '../src/local/deps.ts';
import { OPENER, portFor, startLocalDashboard } from '../src/local/dashboard.ts';
import { buildServer } from '../src/mcp/server.ts';

let folder: string, root: string, ui: string;
const open: { close: () => Promise<void> }[] = [];

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'pm-local-'));
  root = join(folder, 'store');
  ui = join(folder, 'ui');
  await mkdir(join(ui, 'assets'), { recursive: true });
  await writeFile(join(ui, 'index.html'), '<html><head></head><body>Dashboard</body></html>');
  await writeFile(join(ui, 'assets', 'app-1.js'), 'ok');
  await writeFile(join(ui, 'secret.js'), 'no');
});
afterEach(async () => {
  for (const d of open.splice(0)) await d.close();
  await rm(folder, { recursive: true, force: true });
});

interface Answer { status: number; body: string; headers: Record<string, string | string[] | undefined> }
/** Node's own client, because fetch won't send a chosen Host or an unnormalised path. */
const call = (port: number, path: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}) => new Promise<Answer>((done, fail) => {
  const req = request({ host: '127.0.0.1', port, path, method: opts.method, headers: opts.headers, agent: false }, res => {
    let body = '';
    res.setEncoding('utf8').on('data', d => body += d).on('end', () => done({ status: res.statusCode!, body, headers: res.headers }));
  });
  req.on('error', fail).end(opts.body);
});

async function start(retryMs = 20) {
  const deps = localDeps(root);
  const server = await startLocalDashboard({ root, ui, deps, timeZone: 'Pacific/Auckland', caller: 'desktop', retryMs });
  open.push(server);
  const file = await readFile(join(root, OPENER), 'utf8');
  return { ...server, server, deps, file, key: file.match(/name="key" value="([^"]+)"/)![1]! };
}
async function signIn(port: number, key: string) {
  const res = await call(port, '/open', { method: 'POST', body: new URLSearchParams({ key }).toString() });
  return { res, cookie: String(res.headers['set-cookie'] ?? '').split(';')[0]! };
}
const act = (port: number, cookie: string, body: unknown, headers: Record<string, string> = {}) => call(port, '/api/action', {
  method: 'POST', body: JSON.stringify(body), headers: { cookie, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json', ...headers },
});
const suggest = async (deps: ReturnType<typeof localDeps>, statement: string) =>
  (await deps.facts.propose({ statement, category: 'preferences', evidence: 'Said so' } as never, 'desktop')).fact.id;

describe('local dashboard', () => {
  it('opens only with the key in the folder’s file', async () => {
    const { port, key } = await start();
    expect((await stat(join(root, OPENER))).mode & 0o777).toBe(0o600);
    expect((await call(port, '/')).status).toBe(401);
    for (const name of ['facts', 'summary', 'health']) expect((await call(port, `/api/${name}`)).status).toBe(401);
    expect((await act(port, '', { action: 'approve', id: 'x' })).status).toBe(401);
    expect((await signIn(port, 'wrong')).res.status).toBe(403);
    expect((await signIn(port, 'wrong')).cookie).toBe('');
    expect((await call(port, `/open?key=${key}`)).status).not.toBe(200);

    const { res, cookie } = await signIn(port, key);
    expect(String(res.headers['set-cookie'])).toMatch(/HttpOnly; SameSite=Strict/);
    expect(res.body).not.toContain(key);
    const home = await call(port, '/', { headers: { cookie } });
    expect(home.status).toBe(200);
    expect(home.body).toContain('name="pm-local"');
    const expired = `pm_${port}=1.${cookie.split('.')[1]}`, stretched = cookie.replace(/=\d+/, '=9999999999999');
    for (const forged of [expired, stretched]) expect((await call(port, '/api/facts', { headers: { cookie: forged } })).status).toBe(401);
  });

  it('records the owner as the one who decided, whatever the request says', async () => {
    const { port, key, deps } = await start();
    const { cookie } = await signIn(port, key);
    const [yes, edit, no] = [await suggest(deps, 'Prefers aisle seats'), await suggest(deps, 'Likes tea'), await suggest(deps, 'Owns a boat')];
    expect((await act(port, cookie, { action: 'approve', id: yes, by: 'desktop' })).status).toBe(200);
    expect((await act(port, cookie, { action: 'edit', id: edit, statement: 'Likes green tea', by: 'desktop' })).status).toBe(200);
    expect((await act(port, cookie, { action: 'reject', id: no, reason: 'Not true', by: 'desktop' })).status).toBe(200);
    let facts = JSON.parse((await call(port, '/api/facts', { headers: { cookie } })).body) as { id: string; status: string; statement: string }[];
    const find = (id: string) => facts.find(f => f.id === id)!;
    expect([find(yes).status, find(edit).status, find(edit).statement, find(no).status]).toEqual(['active', 'active', 'Likes green tea', 'rejected']);
    expect((await act(port, cookie, { action: 'retract', id: yes, reason: 'Changed' })).status).toBe(200);
    facts = JSON.parse((await call(port, '/api/facts', { headers: { cookie } })).body);
    expect(find(yes).status).toBe('retracted');

    const log: Record<string, unknown>[] = [];
    for await (const key of deps.blobs.list('facts/log/')) {
      const text = Buffer.from((await deps.blobs.get(key))!).toString('utf8');
      for (const line of text.trim().split('\n')) log.push(JSON.parse(line));
    }
    const decided = log.filter(e => /approved|rejected|retracted/.test(JSON.stringify(e.type)));
    expect(decided).toHaveLength(4);
    for (const event of decided) expect(event.by).toBe('user');
    expect(JSON.stringify(decided)).toContain('Not true');
  });

  it('turns away other websites', async () => {
    const { port, key, deps } = await start();
    const { cookie } = await signIn(port, key), id = await suggest(deps, 'Prefers aisle seats');
    expect((await call(port, '/', { headers: { cookie, host: `evil.example:${port}` } })).status).toBe(421);
    expect((await act(port, cookie, { action: 'approve', id }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await act(port, cookie, { action: 'approve', id }, { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await deps.facts.list({ statuses: ['proposed'] })).map(f => f.id)).toEqual([id]);
    // A site can't even tell that the app is running.
    expect((await call(port, '/up.gif')).status).toBe(404);
    expect((await call(port, '/', { headers: { cookie } })).headers['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  it('serves only the dashboard’s own files, and limits what it reads', async () => {
    const { port, key } = await start();
    expect((await call(port, '/assets/app-1.js')).body).toBe('ok');
    for (const path of ['/assets/../secret.js', '/assets/..%2fsecret.js', '/assets/%2e%2e/secret.js', '/secret.js', '/assets/', '/assets/none.js'])
      expect((await call(port, path)).status, path).toBe(404);
    const { cookie } = await signIn(port, key);
    expect((await act(port, cookie, { action: 'approve', id: 'x'.repeat(20_000) })).status).toBe(413);
    expect((await act(port, cookie, { action: 'assert', id: 'x' })).status).toBe(400);
    expect((await act(port, cookie, null)).status).toBe(400);
  });

  it('keeps its address and key after a restart, and another app takes over', async () => {
    const first = await start();
    const { cookie } = await signIn(first.port, first.key);
    const second = await start();
    expect([second.port, second.key]).toEqual([first.port, first.key]);
    expect(second.port).toBe(portFor(await import('node:fs/promises').then(fs => fs.realpath(root))));
    await first.server.close();
    await expect.poll(() => call(second.port, '/api/facts', { headers: { cookie } }).then(r => r.status, () => 0)).toBe(200);
  });

  it('gives an assistant no way to approve and never the key', async () => {
    const { deps, key, port } = await start();
    const server = buildServer({ facts: deps.facts, series: deps.series, captures: deps.captures, raw: deps.raw, timeZone: 'UTC', allowRawHealth: true, reviewAt: 'Open the file in the folder.' }, 'desktop');
    const client = new Client({ name: 'test', version: '1' }), [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    expect(tools.filter(t => /approve|retract|assert|reject|dashboard|open/.test(t.name))).toEqual([]);
    const answer = await client.callTool({ name: 'propose_fact', arguments: { statement: 'Prefers aisle seats', category: 'preferences', evidence: 'Said so' } });
    const seen = JSON.stringify([client.getInstructions(), tools, answer, await client.callTool({ name: 'list_proposals', arguments: {} })]);
    expect(seen).toContain('Open the file in the folder.');
    expect(seen).not.toContain(key);
    expect(seen).not.toContain(String(port));
    await client.close();
  });
});
