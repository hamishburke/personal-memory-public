import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { generateKeyPair, SignJWT } from 'jose';
import { gateway, parseOauthApps, type Store, type RecordData, googleIdentity } from '../src/web/access.ts';
const base = 'https://memory.example.com';
const address = 'owner@example.com';
const googleId = '123-example.apps.googleusercontent.com';
const redirect = 'https://claude.ai/api/mcp/auth_callback';
const verifier = 'x'.repeat(48);
const challenge = createHash('sha256').update(verifier).digest('base64url');
function fixture(apps?: Map<string, string>) {
  const rows = new Map<string, RecordData>();
  const db: Store = {
    async put(k, v) {
      rows.set(k, v);
    },
    async read(k, take) {
      const v = rows.get(k);
      if (take) rows.delete(k);
      return v;
    },
    async remove(k) {
      rows.delete(k);
    },
  };
  const owner = vi.fn(async () => new Response('owner'));
  const mcp = vi.fn(async (_req: Request, label: string, _binding:string) => new Response(label));
  const app = gateway({ base, db, googleId, owner, mcp, apps, verify: async (id, nonce) => id === nonce });
  const call = (path: string, body?: Record<string, string>, cookie = '', origin = base) =>
    app(
      new Request(base + path, {
        method: body ? 'POST' : 'GET',
        headers: { cookie, origin, 'content-type': 'application/x-www-form-urlencoded' },
        body: body ? new URLSearchParams(body) : undefined,
      }),
    );
  const login = async (page: Response) => {
    const cookie = page.headers.get('set-cookie')!.split(';')[0]!;
    const nonce = (await page.text()).match(/data-nonce="([\w-]+)"/)![1]!;
    return call('/login', { credential: nonce }, cookie);
  };
  const params = {
    response_type: 'code',
    client_id: 'claude',
    redirect_uri: redirect,
    resource: base + '/mcp',
    state: 'test-state',
    code_challenge: challenge,
    code_challenge_method: 'S256',
  };
  const start = async (options = {}) => call('/authorize?' + new URLSearchParams({ ...params, ...options }));
  return { app, call, login, start, owner, mcp, rows };
}
it('requires a signed Google ID token matching audience, nonce and verified owner', async () => {
  const keys = await generateKeyPair('RS256');
  const sign = (email: string, verified = true) =>
    new SignJWT({ email, email_verified: verified, nonce: 'once' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer('https://accounts.google.com')
      .setAudience(googleId)
      .setSubject('user')
      .setIssuedAt()
      .setExpirationTime('5min')
      .sign(keys.privateKey);
  const check = googleIdentity(googleId, address, async () => keys.publicKey);
  expect(await check(await sign(address), 'once')).toBe(true);
  expect(await check(await sign('other@example.com'), 'once')).toBe(false);
  expect(await check(await sign(address, false), 'once')).toBe(false);
  expect(await check(await sign(address), 'other')).toBe(false);
  expect(await googleIdentity('wrong', address, async () => keys.publicKey)(await sign(address), 'once')).toBe(
    false,
  );
});
it('keeps the dashboard session separate, requires same-origin writes and signs out', async () => {
  const { app, call, login, owner } = fixture();
  expect((await call('/api/facts')).status).toBe(401);
  const session = await login(await call('/'));
  expect(session.status).toBe(303);
  const cookie = session.headers.get('set-cookie')!.split(';')[0]!;
  expect((await call('/api/facts', undefined, cookie)).status).toBe(200);
  expect((await call('/api/action', {}, cookie, 'https://elsewhere.example')).status).toBe(403);
  expect((await call('/mcp', {}, cookie)).status).toBe(401);
  expect(
    (
      await app(
        new Request(base + '/api/action', {
          method: 'POST',
          headers: { cookie, origin: base, 'content-type': 'application/json' },
          body: '{}',
        }),
      )
    ).status,
  ).toBe(200);
  expect(owner).toHaveBeenCalledTimes(2);
  await call('/logout', {}, cookie);
  expect((await call('/api/facts', undefined, cookie)).status).toBe(401);
});
it('issues a single-use, PKCE-bound code and rotating refresh, never a dashboard credential', async () => {
  const { app, call, login, start, mcp } = fixture();
  const auth = await login(await start());
  const url = new URL(auth.headers.get('location')!);
  expect(url.searchParams.get('iss')).toBe(base);
  expect(url.searchParams.get('state')).toBe('test-state');
  const grant = {
    client_id: 'claude',
    redirect_uri: redirect,
    grant_type: 'authorization_code',
    resource: base + '/mcp',
    code: url.searchParams.get('code')!,
    code_verifier: verifier,
  };
  const result = await call('/token', grant);
  expect(result.status).toBe(200);
  const pair = (await result.json()) as { access_token: string; refresh_token: string };
  expect((await call('/token', grant)).status).toBe(400);
  const req = (path: string) =>
    app(new Request(base + path, { headers: { authorization: 'Bearer ' + pair.access_token } }));
  expect(await (await req('/mcp')).text()).toBe('claude-web');
  expect((await req('/api/facts')).status).toBe(401);
  const rotate = { client_id: 'claude', grant_type: 'refresh_token', refresh_token: pair.refresh_token };
  const rotated=await call('/token', rotate);
  expect(rotated.status).toBe(200);
  const refreshed=await rotated.json() as {access_token:string};
  await app(new Request(base+'/mcp',{headers:{authorization:'Bearer '+refreshed.access_token}}));
  const binding=mcp.mock.calls[0]![2];
  expect(binding).toMatch(/^[\w-]{43}$/);
  expect(binding).not.toBe(pair.access_token);
  expect(mcp.mock.calls[1]![2]).toBe(binding);
  expect((await call('/token', rotate)).status).toBe(400);
  const fresh = await login(await start());
  const code = new URL(fresh.headers.get('location')!).searchParams.get('code')!;
  expect((await call('/token', { ...grant, code, code_verifier: 'z'.repeat(48) })).status).toBe(400);
});
it('advertises discovery and rejects other callbacks, resources and missing browser binding', async () => {
  const { call, start } = fixture();
  expect((await call('/mcp')).headers.get('www-authenticate')).toContain(
    '/.well-known/oauth-protected-resource/mcp',
  );
  expect(
    (
      (await (await call('/.well-known/oauth-authorization-server')).json()) as {
        code_challenge_methods_supported: string[];
      }
    ).code_challenge_methods_supported,
  ).toEqual(['S256']);
  for (const args of [
    { redirect_uri: redirect + '.bad' },
    { resource: base + '/api' },
    { code_challenge_method: 'plain' },
  ])
    expect((await start(args)).status).toBe(400);
  expect((await call('/login', { credential: 'no-cookie' })).status).toBe(403);
});
it('supports the ChatGPT callback through public registration, preserving the app identity', async () => {
  const { app, call, login, start } = fixture();
  const uri = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const reg = await app(
    new Request(base + '/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: 'none' }),
    }),
  );
  expect(reg.status).toBe(201);
  const { client_id } = (await reg.json()) as { client_id: string };
  const signed = await login(await start({ client_id, redirect_uri: uri }));
  const code = new URL(signed.headers.get('location')!).searchParams.get('code')!;
  const pair = (await (
    await call('/token', {
      client_id,
      grant_type: 'authorization_code',
      code,
      redirect_uri: uri,
      code_verifier: verifier,
      resource: base + '/mcp',
    })
  ).json()) as { access_token: string };
  expect(
    await (
      await app(new Request(base + '/mcp', { headers: { authorization: 'Bearer ' + pair.access_token } }))
    ).text(),
  ).toBe('chatgpt-web');
});
it('rejects expired sessions even before TTL cleanup and consumes sign-in state once', async () => {
  const { call, login, rows } = fixture();
  const page = await call('/');
  const second = page.clone();
  const signed = await login(page);
  expect((await login(second)).status).toBe(403);
  const cookie = signed.headers.get('set-cookie')!.split(';')[0]!;
  for (const row of rows.values()) row.exp = 0;
  expect((await call('/api/facts', undefined, cookie)).status).toBe(401);
});
it('limits hosted reports to the private repo workflow for the right data', async () => {
  const { allowReport } = await import('../src/web/reports.ts');
  const repos = { backup: { name: 'example/memory-backups', id: '1002' }, security: { name: 'example/memory', id: '1001' } };
  const claims = {
    repository_id: '1002',
    repository_visibility: 'private',
    ref: 'refs/heads/main',
    workflow_ref: 'example/memory-backups/.github/workflows/report.yml@refs/heads/main',
  };
  expect(allowReport('backup', claims, repos)).toBe(true);
  expect(allowReport('security', claims, repos)).toBe(false);
  expect(allowReport('backup', { ...claims, repository_visibility: 'public' }, repos)).toBe(false);
  expect(allowReport('backup', { ...claims, ref: 'refs/heads/not-main' }, repos)).toBe(false);
  // Nothing configured, or a name without its id, trusts nobody.
  expect(allowReport('backup', claims, {})).toBe(false);
  expect(allowReport('backup', claims, { backup: { name: 'example/memory-backups' } })).toBe(false);
  expect(allowReport('backup', { ...claims, repository_id: undefined }, { backup: { name: 'example/memory-backups' } })).toBe(false);
  expect(allowReport('backup', claims)).toBe(false);
});

describe('other apps signing in', () => {
  const register = (app: (r: Request) => Promise<Response>, uri: string) =>
    app(new Request(base + '/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: 'none' }) }));

  async function signInWith(fx: ReturnType<typeof fixture>, uri: string) {
    const reg = await register(fx.app, uri);
    expect(reg.status).toBe(201);
    const { client_id } = (await reg.json()) as { client_id: string };
    const page = await fx.start({ client_id, redirect_uri: uri });
    const text = await page.clone().text();
    const signed = await fx.login(page);
    const location = new URL(signed.headers.get('location')!);
    const pair = (await (await fx.call('/token', { client_id, grant_type: 'authorization_code', code: location.searchParams.get('code')!, redirect_uri: uri, code_verifier: verifier, resource: base + '/mcp' })).json()) as { access_token: string };
    const label = await (await fx.app(new Request(base + '/mcp', { headers: { authorization: 'Bearer ' + pair.access_token } }))).text();
    return { page, text, location, label };
  }

  it('lets an app on your own computer sign in through a loopback address, and says so on the consent page', async () => {
    for (const uri of ['http://127.0.0.1:33418/', 'http://localhost:7777/oauth/callback', 'http://localhost:8088/callback']) {
      const fx = fixture();
      const { page, text, location, label } = await signInWith(fx, uri);
      expect(text).toContain('Let an app on your computer in?');
      expect(text).toContain('Allow this only if you just started connecting an app on this computer yourself.');
      expect(page.headers.get('content-security-policy')).toContain(`form-action 'self' ${new URL(uri).origin};`);
      expect(location.origin + location.pathname).toBe(uri);
      expect(label).toBe('desktop-app-web');
    }
  });

  it('accepts Claude on claude.com as Claude', async () => {
    const { label } = await signInWith(fixture(), 'https://claude.com/api/mcp/auth_callback');
    expect(label).toBe('claude-web');
  });

  it('lets a web app the owner listed sign in under its own name, and no other', async () => {
    const apps = parseOauthApps(JSON.stringify({ 'cursor-web': 'https://www.cursor.com/agents/mcp/oauth/callback' }));
    const { text, label } = await signInWith(fixture(apps), 'https://www.cursor.com/agents/mcp/oauth/callback');
    expect(text).toContain('Let Cursor web in?');
    expect(label).toBe('cursor-web-web');
    expect((await register(fixture().app, 'https://www.cursor.com/agents/mcp/oauth/callback')).status).toBe(400);
  });

  it('refuses any other return address', async () => {
    const { app } = fixture();
    for (const uri of [
      'https://evil.example/callback',
      'http://evil.example:8080/callback',
      'http://localhost.evil.example:8080/',
      'http://127.0.0.1:8080@evil.example/',
      'http://127.0.0.1/no-port',
      'https://claude.ai/api/mcp/auth_callback?x=1',
      'javascript:alert(1)',
    ]) expect((await register(app, uri)).status, uri).toBe(400);
  });

  it('keeps only well-formed https entries from the owner config', () => {
    const apps = parseOauthApps(JSON.stringify({
      ok: 'https://app.example/cb', claude: 'https://x.example/cb', 'Bad Label': 'https://x.example/cb',
      plain: 'http://app.example/cb', withfrag: 'https://app.example/cb#x', 'desktop-app': 'https://x.example/cb', n: 3,
    }));
    expect([...apps]).toEqual([['ok', 'https://app.example/cb']]);
    expect(parseOauthApps('not json').size).toBe(0);
    expect(parseOauthApps(undefined).size).toBe(0);
  });
});
