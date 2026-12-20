import { createHash, randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { appLogo } from '../core/logos.ts';
import { BRAND_STYLE, MARK } from '../http/brand.ts';
import { html, json, readBody } from '../http/util.ts';

const SIGN_IN_STYLE = `${BRAND_STYLE}
header p:not(.brand):not(#message) { max-width: 32em; margin: 18px 0 0; color: var(--slab-muted); }
h1 { display: flex; align-items: center; gap: 20px; }
.logo { display: flex; align-items: center; justify-content: center; flex: none; width: 72px; height: 72px; overflow: hidden; border-radius: 50%; background: #fff; }
.logo svg { flex: none; width: 56%; height: 56%; }
.logo.chatgpt svg { width: 112%; height: 112%; }
#consent { margin-top: 26px; }
#google { margin-top: 18px; }
#message:empty { display: none; }
main { max-width: 62rem; padding: 12px clamp(20px, 5vw, 48px) 40px; }
h2 { margin: 18px 0 4px; font-size: 22px; letter-spacing: -0.015em; }
ul { margin: 0; padding: 0; list-style: none; }
li { padding: 11px 0; border-bottom: 1px solid var(--line); }
li:last-child { border: 0; }
.no, small { color: var(--muted); }
.two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr)); gap: 0 48px; }
small { display: block; margin-top: 20px; font-size: 15px; overflow-wrap: anywhere; }
`;
const consentButton = (nonce: string, label: string) =>
  `<button type="button" id="consent" data-nonce="${nonce}">${label}</button><div id="google"></div><p id="message" role="status"></p>`;

const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
export function googleIdentity(id: string, owner: string, keys: JWTVerifyGetKey = jwks) {
  return async (credential: string, nonce: string) => {
    try {
      const { payload: p } = await jwtVerify(credential, keys, {
        issuer: ['accounts.google.com', 'https://accounts.google.com'],
        audience: id,
        algorithms: ['RS256'],
        requiredClaims: ['sub', 'exp', 'iat', 'nonce'],
        maxTokenAge: '5 min',
      });
      return Boolean(
        owner &&
        id &&
        p.sub &&
        p.email_verified === true &&
        p.email === owner &&
        p.nonce === nonce &&
        p.aud === id &&
        (!p.azp || p.azp === id),
      );
    } catch {
      return false;
    }
  };
}

const clients = new Map([
  ['claude', 'https://claude.ai/api/mcp/auth_callback'],
  ['chatgpt', 'https://chatgpt.com/connector_platform_oauth_redirect'],
]);
const scope = 'memory';
const random = () => randomBytes(32).toString('base64url');
const hash = (s: string) => createHash('sha256').update(s).digest('base64url');
const now = () => Math.floor(Date.now() / 1000);
const cookie = (name: string, value: string, age: number) =>
  `__Host-pm-${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`;
function readCookie(req: Request, name: string) {
  return req.headers
    .get('cookie')
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(`__Host-pm-${name}=`))
    ?.split('=')[1];
}
export interface ReviewRequest {
  requester: string;
  binding: string;
  type: 'share' | 'batch';
  approve: string[];
  reject: string[];
  shared: string[];
  grant?: string;
}
export type RecordData = {
  review?: ReviewRequest;
  reviewLink?: string;
  binding?: string;
  exp: number;
  client?: string;
  redirect?: string;
  challenge?: string;
  nonce?: string;
  state?: string;
  resource?: string;
  label?: string;
  secretHash?: string;
  method?: string;
};
export interface Store {
  put(key: string, data: RecordData): Promise<void>;
  read(key: string, consume?: boolean): Promise<RecordData | undefined>;
  remove(key: string): Promise<void>;
}
interface Options {
  base: string;
  db: Store;
  googleId: string;
  verify: (id: string, nonce: string) => Promise<boolean>;
  owner: (req: Request) => Promise<Response>;
  mcp: (req: Request, label: string, binding: string) => Promise<Response>;
}
const invalid = (error = 'invalid_request') => json(400, { error });
const deny = () => json(403, { error: 'Access denied. Start a new sign-in using the owner account.' });
const redirect = (location: string, session: string) =>
  new Response(null, {
    status: 303,
    headers: { location, 'set-cookie': session, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' },
  });
const unique = (p: URLSearchParams) => [...p.keys()].every((k) => p.getAll(k).length === 1);

/** Only exact HTTPS callbacks belonging to the two web hosts. Never fetch client-supplied URLs. */
export function gateway({ base, db, googleId, verify, owner, mcp }: Options) {
  const resource = base + '/mcp';
  const realm = hash(base + '|' + googleId);
  const keyFor = (kind: string, raw: string) => kind + ':' + realm + ':' + hash(raw);
  const metadata = base + '/.well-known/oauth-protected-resource/mcp';
  async function issue(kind: string, data: RecordData) {
    const raw = random();
    await db.put(keyFor(kind, raw), data);
    return raw;
  }
  async function get(kind: string, raw?: string | null, consume = false) {
    if (!raw || !/^[\w-]{43}$/.test(raw)) return;
    const data = await db.read(keyFor(kind, raw), consume);
    return data && data.exp > now() ? data : undefined;
  }
  async function client(id: string) {
    const uri = clients.get(id);
    if (uri) return { redirect: uri, label: id, method: 'none', secretHash: undefined };
    return get('client', id);
  }
  async function signIn(flow: RecordData) {
    if (!/^\d+-[\w-]+\.apps\.googleusercontent\.com$/.test(googleId)) {
      return html(
        503,
        '<meta name="viewport" content="width=device-width"><h1>Personal Memory</h1><p>Google sign-in has not been configured yet. Access is locked.</p>',
      );
    }
    const nonce = random();
    const key = await issue('login', { ...flow, nonce });
    const app = flow.label === 'claude' ? 'Claude' : flow.label === 'chatgpt' ? 'ChatGPT' : '';
    const title = app ? `Let ${app} in?` : 'This one’s yours';
    const detail = app
      ? `<div class="two"><section><h2>It can</h2><ul><li>Read your facts</li><li>Read daily health summaries</li><li>Read notes, links and pages you saved</li><li>Suggest facts for you to approve</li><li>Save notes about a session</li></ul></section><section><h2>It can’t</h2><ul class="no"><li>Approve or remove a fact</li><li>Open your dashboard</li><li>Delete anything</li></ul></section></div><p>What ${app} reads goes to the company that runs it.</p>`
      : '';
    return html(
      200,
      `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${app ? title : 'Sign in'} · Personal Memory</title>
<style>${SIGN_IN_STYLE}</style>
<header><p class="brand">${MARK}Personal Memory</p><h1>${app ? `<span class="logo ${app.toLowerCase()}" aria-hidden="true">${appLogo(app)}</span>` : ''}${title}</h1>${app ? '' : '<p>This copy runs in your own AWS account and opens for one Google account: the one chosen when it was set up.</p>'}${app ? '' : consentButton(nonce, 'Continue with Google')}</header>
<main>${detail}${app ? consentButton(nonce, 'Allow and continue') : ''}${app ? `<small>Takes you back to ${flow.redirect}</small>` : '<small>Google confirms who you are. It doesn’t see what’s kept here.</small>'}<noscript>Enable JavaScript to sign in.</noscript></main>
<script nonce="${nonce}">
const button=document.getElementById('consent'), message=document.getElementById('message');
button.onclick=()=>{
 button.disabled=true; message.textContent='Loading Google sign-in…';
 const script=document.createElement('script'); script.src='https://accounts.google.com/gsi/client';
 script.onerror=()=>{message.textContent='Google sign-in unavailable. Reload to retry.'};
 script.onload=()=>{button.hidden=true;message.textContent='';
 google.accounts.id.initialize({client_id:'${googleId}',nonce:button.dataset.nonce,auto_select:false,callback:({credential})=>{
 const form=document.createElement('form');form.method='post';form.action='/login';
 const field=document.createElement('input');field.type='hidden';field.name='credential';field.value=credential;form.append(field);document.body.append(form);form.submit();}});
 google.accounts.id.renderButton(document.getElementById('google'),{type:'standard',theme:'outline',size:'large',shape:'pill'});};
 document.head.append(script);
};</script></html>`,
      {
        'set-cookie': cookie('login', key, 300),
        'referrer-policy': 'strict-origin',
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com/gsi/; connect-src https://accounts.google.com/gsi/; style-src 'unsafe-inline' https://accounts.google.com/gsi/style; img-src data: https://*.googleusercontent.com; form-action 'self' https://claude.ai https://chatgpt.com; frame-ancestors 'none'; base-uri 'none'`,
        'cross-origin-opener-policy': 'same-origin-allow-popups',
      },
    );
  }
  return async (req: Request): Promise<Response> => {
    try {
      const url = new URL(req.url),
        path = url.pathname,
        p = url.searchParams;
      const post = req.method === 'POST',
        same = req.headers.get('origin') === base;
      const type = req.headers.get('content-type')?.split(';')[0]?.trim();
      const body = async () => new TextDecoder().decode(await readBody(req, 32768));
      if (url.origin !== base || !unique(p)) return invalid();
      if (
        req.method === 'GET' &&
        (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')
      )
        return json(200, {
          resource,
          authorization_servers: [base],
          scopes_supported: [scope],
          bearer_methods_supported: ['header'],
        });
      if (req.method === 'GET' && path === '/.well-known/oauth-authorization-server')
        return json(200, {
          issuer: base,
          authorization_endpoint: base + '/authorize',
          token_endpoint: base + '/token',
          registration_endpoint: base + '/register',
          response_types_supported: ['code'],
          authorization_response_iss_parameter_supported: true,
          code_challenge_methods_supported: ['S256'],
          scopes_supported: [scope],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
        });
      if (path === '/mcp') {
        const access = await get('access', req.headers.get('authorization')?.match(/^Bearer ([\w-]+)$/i)?.[1]);
        if (!access?.label || access.resource !== resource)
          return json(
            401,
            { error: 'unauthorized' },
            { 'www-authenticate': `Bearer resource_metadata="${metadata}", scope="${scope}"` },
          );
        return mcp(req, access.label + '-web', access.binding ?? hash(realm + req.headers.get('authorization')));
      }
      if (path === '/register' && post && type === 'application/json') {
        const data = JSON.parse(await body());
        const uris = data.redirect_uris;
        const found = [...clients].find(([, uri]) => Array.isArray(uris) && uris.length === 1 && uris[0] === uri);
        if (!found) return invalid('invalid_redirect_uri');
        const method = data.token_endpoint_auth_method ?? 'client_secret_basic';
        if (!['none', 'client_secret_basic', 'client_secret_post'].includes(method))
          return invalid('invalid_client_metadata');
        const secret = method === 'none' ? '' : random();
        const client_id = await issue('client', {
          label: found[0],
          redirect: found[1],
          method,
          secretHash: hash(secret),
          exp: now() + 365 * 86400,
        });
        return json(201, {
          client_id,
          redirect_uris: uris,
          token_endpoint_auth_method: method,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          ...(secret ? { client_secret: secret, client_secret_expires_at: now() + 365 * 86400 } : {}),
        });
      }
      if (path === '/authorize' && req.method === 'GET') {
        const id = p.get('client_id') ?? '',
          c = await client(id),
          challenge = p.get('code_challenge') ?? '',
          state = p.get('state') ?? '';
        if (
          !c?.redirect ||
          !c.label ||
          c.redirect !== p.get('redirect_uri') ||
          p.get('response_type') !== 'code' ||
          !state ||
          state.length > 2048 ||
          p.get('code_challenge_method') !== 'S256' ||
          !/^[\w-]{43}$/.test(challenge) ||
          (p.has('resource') && p.get('resource') !== resource)
        )
          return invalid();
        if (p.get('scope') && p.get('scope') !== scope) return invalid('invalid_scope');
        return await signIn({
          client: id,
          redirect: c.redirect,
          label: c.label,
          state,
          resource,
          challenge,
          exp: now() + 300,
        });
      }
      if (path === '/login' && post) {
        if (!same || type !== 'application/x-www-form-urlencoded') return deny();
        const flow = await get('login', readCookie(req, 'login'), true);
        const credential = new URLSearchParams(await body()).get('credential');
        if (!credential || !flow?.nonce || !googleId || !(await verify(credential, flow.nonce))) return deny();
        if (flow.client && flow.redirect && flow.label && flow.state && flow.challenge) {
          const dest = new URL(flow.redirect);
          const code = await issue('code', {
            client: flow.client,
            redirect: flow.redirect,
            challenge: flow.challenge,
            label: flow.label,
            resource,
            exp: now() + 90,
          });
          dest.search = new URLSearchParams({ code, state: flow.state, iss: base }).toString();
          return redirect(dest.href, cookie('login', '', 0));
        }
        if (flow.client || flow.label || flow.resource) return deny();
        const session = await issue('owner', { resource: base, exp: now() + 43200 });
        return redirect(flow.reviewLink ? '/?review=' + flow.reviewLink : '/', cookie('owner', session, 43200));
      }
      if (path === '/token' && post && type === 'application/x-www-form-urlencoded') {
        const f = new URLSearchParams(await body());
        if (!unique(f) || (f.has('resource') && f.get('resource') !== resource)) return invalid('invalid_target');
        if (f.get('scope') && f.get('scope') !== scope) return invalid('invalid_scope');
        const basic = req.headers.get('authorization')?.match(/^Basic (.+)$/i);
        const parts = basic ? Buffer.from(basic[1]!, 'base64').toString().split(':') : [];
        const id = parts[0] || f.get('client_id') || '',
          c = await client(id);
        if (!c || (f.has('client_id') && f.get('client_id') !== id)) return invalid('invalid_client');
        if (
          c.method !== 'none' &&
          (Boolean(basic) !== (c.method === 'client_secret_basic') ||
            hash(parts[1] || f.get('client_secret') || '') !== c.secretHash)
        )
          return invalid('invalid_client');
        const first = f.get('grant_type') === 'authorization_code';
        if (!first && f.get('grant_type') !== 'refresh_token') return invalid('unsupported_grant_type');
        const grant = await get(first ? 'code' : 'refresh', f.get(first ? 'code' : 'refresh_token'), true);
        if (!grant || grant.client !== id || grant.resource !== resource || grant.label !== c.label)
          return invalid('invalid_grant');
        const verifier = f.get('code_verifier') ?? '';
        if (
          first &&
          (grant.redirect !== f.get('redirect_uri') ||
            !/^[\w.~-]{43,128}$/.test(verifier) ||
            hash(verifier) !== grant.challenge)
        )
          return invalid('invalid_grant');
        const data = { client: id, label: c.label, resource, binding: grant.binding ?? random() };
        const access_token = await issue('access', { ...data, exp: now() + 3600 });
        const refresh_token = await issue('refresh', { ...data, exp: now() + 30 * 86400 });
        return json(200, { access_token, refresh_token, expires_in: 3600, scope, token_type: 'Bearer' });
      }
      const sid = readCookie(req, 'owner');
      if (path === '/logout' && post && same) {
        if (sid) await db.remove(keyFor('owner', sid));
        return redirect('/', cookie('owner', '', 0));
      }
      if (
        !['GET', 'POST'].includes(req.method) ||
        !(path === '/' || path.startsWith('/assets/') || path.startsWith('/api/'))
      )
        return json(404, { error: 'not found' });
      const session = await get('owner', sid);
      if (session?.resource !== base)
        return path === '/' && !post ? await signIn({ exp: now() + 300,
          ...(/^[\w-]{43}$/.test(p.get('review') ?? '') ? {reviewLink:p.get('review')!} : {}),
        }) : json(401, { error: 'Sign in again.' });
      if (post && (!same || type !== 'application/json')) return deny();
      if (path === '/api/review') {
        const id = p.get('id') ?? '';
        if (!/^[\w-]{43}$/.test(id)) return deny();
        const op = post ? JSON.parse(await body()).op : 'preview';
        const requestKey = 'review-request:' + id;
        const grantKey = 'review-grant:' + id;
        const record = await db.read(requestKey);
        const review = record?.review;
        const expired = () => json(410, {error:'Review expired, revoked or already used. Request a new link.'});
        if (!review || record.resource !== base || record.exp <= now()) return expired();
        const {type,requester,approve,reject,shared,grant} = review;
        if (shared.length && type === 'batch') {
          if (!grant) return deny();
          const permission = await db.read('review-grant:' + grant);
          if (!permission || permission.exp <= now() || permission.resource !== base ||
              permission.review?.type !== 'share' || permission.review.binding !== review.binding ||
              permission.review.requester !== requester || !shared.every(i => permission.review!.shared.includes(i))) return expired();
        }
        if (op === 'share' && type === 'share') {
          await db.put(grantKey, {exp:record.exp,resource:base,review});
          // A second tab may have revoked while this request was in flight.
          if (!await db.read(requestKey)) {
            await db.remove(grantKey);
            return expired();
          }
        } else if (op === 'revoke' && type === 'share') {
          await db.remove(requestKey);
          await db.remove(grantKey);
          return json(200,{revoked:true});
        } else if (op === 'confirm' && type === 'batch') {
          // Single-use release of the immutable decision manifest. Only the owner
          // dashboard submits individual decisions through its normal action route.
          if (!await db.read(requestKey,true)) return expired();
        } else if (op !== 'preview') return deny();
        const granted = type === 'share' && Boolean(await db.read(grantKey));
        return json(200,{type,requester,approve,reject,shared,exp:record.exp,granted},{'cache-control':'private, no-store'});
      }
      // The private dashboard serves / only. Keep the opaque review ID in
      // the browser location, not in the private static asset request.
      const res = await owner(path==='/' && !post && p.has('review') ? new Request(base+'/') : req);
      res.headers.set('cache-control', 'private, no-store');
      res.headers.set(
        'content-security-policy',
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
      res.headers.set('referrer-policy', 'no-referrer');
      res.headers.set('x-content-type-options', 'nosniff');
      return res;
    } catch {
      return json(400, { error: 'Request could not be completed. Start again.' });
    }
  };
}
