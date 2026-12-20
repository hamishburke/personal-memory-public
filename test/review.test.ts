import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256Hex } from '../src/core/auth.ts';
import { localDeps } from '../src/local/deps.ts';
import { startDevServer } from '../src/local/dev-server.ts';
import { FactLog } from '../src/storage/fact-log.ts';
import { tempDir } from './helpers.ts';

/**
 * The owner review surface, driven through the real dev server: HTTP ->
 * API Gateway v2 event -> the Lambda handler -> the local stores. The only
 * thing that differs from production is S3 and DynamoDB.
 */

const OWNER_TOKEN = 'pm_owner_test-token-phone';
const MCP_TOKEN = 'pm_mcp_test-token-claude';
const INGEST_TOKEN = 'pm_ingest_test-token-phone';

let root: string;
let url: string;
let close: () => Promise<void>;

beforeAll(async () => {
  root = tempDir();
  ({ url, close } = await startDevServer({
    root,
    mcpTokens: `claude-code:${sha256Hex(MCP_TOKEN)}`,
    ingestTokens: `iphone:${sha256Hex(INGEST_TOKEN)}`,
    ownerTokens: `phone:${sha256Hex(OWNER_TOKEN)}`,
    timeZone: 'Pacific/Auckland',
    allowRawHealth: true,
  }));
});
afterAll(() => close());

async function propose(statement: string, category: 'preferences' | 'training' = 'preferences') {
  const { facts } = localDeps(root);
  const { fact } = await facts.propose({ category, statement, evidence: 'Evidence for it.', source: 'test' }, 'agent:claude-code');
  return fact;
}

async function signIn(): Promise<string> {
  const res = await fetch(`${url}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: OWNER_TOKEN }).toString(),
    redirect: 'manual',
  });
  expect(res.status).toBe(303);
  const cookies = res.headers.getSetCookie();
  expect(cookies.length).toBe(1);
  expect(cookies[0]).toContain('HttpOnly');
  expect(cookies[0]).toContain('SameSite=Strict');
  return cookies[0]!.split(';')[0]!;
}

function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  return fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body: new URLSearchParams(fields).toString(),
    redirect: 'manual',
  });
}

describe('the review page asks for the owner token', () => {
  it('shows a sign-in form and no proposals without a credential', async () => {
    const fact = await propose('Someone proposes a thing.');
    const res = await fetch(`${url}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    const html = await res.text();
    expect(html).toContain('Owner token');
    expect(html).not.toContain('Someone proposes a thing.');
    await localDeps(root).facts.reject(fact.id);
  });

  it('does not accept an MCP or an ingest token', async () => {
    for (const token of [MCP_TOKEN, INGEST_TOKEN]) {
      const res = await fetch(`${url}/`, { headers: { authorization: `Bearer ${token}` } });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain('Owner token');
      const denied = await post('/fact', { id: '01MA1Z6X06C6K0P1H07D14CPZ6', action: 'approve' }, { authorization: `Bearer ${token}` });
      expect(denied.status).toBe(401);
    }
  });

  it('does not let an owner token into the MCP surface', async () => {
    const res = await fetch(`${url}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${OWNER_TOKEN}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'x', version: '1' } } }),
    });
    expect(res.status).toBe(401);
  });

  it('refuses a wrong owner token', async () => {
    const res = await post('/login', { token: 'pm_owner_not-the-token' });
    expect(res.status).toBe(401);
    expect(await res.text()).toContain('not accepted');
  });
});

describe('reviewing proposals', () => {
  it('signs in and lists the pending proposals with their evidence', async () => {
    const fact = await propose('Alex drinks two coffees before noon.');
    const cookie = await signIn();
    const res = await fetch(`${url}/`, { headers: { cookie } });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('Alex drinks two coffees before noon.');
    expect(html).toContain('Evidence for it.');
    expect(html).toContain('Preferences');
    await localDeps(root).facts.reject(fact.id);
  });

  it('approves a proposal and records the owner as the approver', async () => {
    const fact = await propose('A proposal that will be approved.');
    const cookie = await signIn();
    const res = await post('/fact', { id: fact.id, action: 'approve' }, { cookie });
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/?done=approved');

    const { facts } = localDeps(root);
    expect((await facts.get(fact.id))?.status).toBe('active');

    const events = [];
    for await (const e of new FactLog(localDeps(root).blobs).events()) events.push(e);
    const approval = events.find((e) => e.type === 'fact.approved' && e.factId === fact.id);
    expect(approval?.by).toBe('user');
  });

  it('lets only the owner edit and approve, escaping the prefilled statement', async () => {
    const fact = await propose('Writes </textarea><script> in examples.');
    const cookie = await signIn();
    const page = await (await fetch(url, { headers: { cookie } })).text();
    expect(page).toContain('Save and approve');
    expect(page).toContain('&lt;/textarea&gt;&lt;script&gt;');
    const fields = { id: fact.id, action: 'edit', statement: 'Writes HTML examples.', by: 'agent:x' };
    expect((await post('/fact', fields, { authorization: 'Bearer ' + MCP_TOKEN })).status).toBe(401);
    expect((await post('/fact', { ...fields, statement: ' ' }, { cookie })).status).toBe(400);
    expect((await post('/fact', fields, { cookie })).status).toBe(303);
    expect(await localDeps(root).facts.get(fact.id)).toMatchObject({ status: 'active', statement: fields.statement });
    expect((await post('/fact', fields, { cookie })).status).toBe(400);
  });

  it('rejects a proposal', async () => {
    const fact = await propose('A proposal that will be rejected.');
    const cookie = await signIn();
    const res = await post('/fact', { id: fact.id, action: 'reject' }, { cookie });
    expect(res.status).toBe(303);
    expect((await localDeps(root).facts.get(fact.id))?.status).toBe('rejected');
  });

  it('cannot be made to record a different approver', async () => {
    const fact = await propose('A proposal with a forged approver.');
    const cookie = await signIn();
    await post('/fact', { id: fact.id, action: 'approve', by: 'agent:claude-code', assertedBy: 'agent:claude-code' }, { cookie });
    const events = [];
    for await (const e of new FactLog(localDeps(root).blobs).events()) events.push(e);
    const approval = events.find((e) => e.type === 'fact.approved' && e.factId === fact.id);
    expect(approval?.by).toBe('user');
  });

  it('accepts a decision from any origin when the session is valid', async () => {
    // The Origin header is informational, not a gate. Legitimate users reach
    // the page from chat links, PWA mode and in-app browsers that carry a
    // non-API Origin or `null`; refusing those would lock the owner out of
    // the gate the page exists to provide. CSRF is blocked at the cookie
    // layer (SameSite=Strict), not here.
    const fact = await propose('A proposal approved from a chat link.');
    const cookie = await signIn();
    const res = await post('/fact', { id: fact.id, action: 'approve' }, { cookie, origin: 'https://chat.example' });
    expect(res.status).toBe(303);
    expect((await localDeps(root).facts.get(fact.id))?.status).toBe('active');
  });

  it('refuses a decision without a session cookie, regardless of origin', async () => {
    // CSRF: a cross-site POST cannot carry the SameSite=Strict cookie, so the
    // attacker arrives with no credential and gets the login page. The Origin
    // header (which a real browser would set to the attacker's origin) is
    // not what stops them; the missing cookie is.
    const fact = await propose('A proposal an attacker would approve.');
    const res = await post('/fact', { id: fact.id, action: 'approve' }, { origin: url });
    expect(res.status).toBe(401);
    expect((await localDeps(root).facts.get(fact.id))?.status).toBe('proposed');
    await localDeps(root).facts.reject(fact.id);
  });

  it('rejects a fact id that is not a fact id', async () => {
    const cookie = await signIn();
    const res = await post('/fact', { id: 'not-an-id', action: 'approve' }, { cookie });
    expect(res.status).toBe(400);
  });

  it('escapes markup an agent wrote into a proposal', async () => {
    const fact = await propose('<script>alert(1)</script> buy my thing');
    const cookie = await signIn();
    const html = await (await fetch(`${url}/`, { headers: { cookie } })).text();
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
    await localDeps(root).facts.reject(fact.id);
  });

  it('works with the token alone, with no cookie', async () => {
    const fact = await propose('A proposal approved with a bearer token.');
    const res = await post('/fact', { id: fact.id, action: 'approve' }, { authorization: `Bearer ${OWNER_TOKEN}` });
    expect(res.status).toBe(303);
    expect((await localDeps(root).facts.get(fact.id))?.status).toBe('active');
  });

  it('signs out', async () => {
    const cookie = await signIn();
    const res = await post('/logout', {}, { cookie });
    expect(res.status).toBe(303);
    expect(res.headers.getSetCookie()[0]).toContain('Max-Age=0');
  });
});
it('explains disputed approval before an owner acts', async () => {
  const {facts} = localDeps(root);
  const a = await facts.assert({category:'training',statement:'Training venue is the gym',source:'test'});
  await facts.propose({category:'training',statement:'The original booking was outdoors',source:'test',
    basis:'observed',origin:'import:demo',disputes:[a.id],kind:'agent_instruction',sensitivity:'sensitive'},'agent:demo');
  const cookie = await signIn();
  const html = await (await fetch(`${url}/`, {headers:{cookie}})).text();
  expect(html).toContain('import:demo');
  expect(html).toContain('approving it gives no app permission to act');
  expect(html).toContain('sensitive');
  expect(html).toContain('withholds both');
  expect(html).toContain(a.id);
});
