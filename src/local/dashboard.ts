import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import type { FactService } from '../core/fact-service.ts';
import { healthDays } from '../core/health-days.ts';
import type { Fact } from '../core/types.ts';
import type { BlobStore } from '../storage/blob.ts';
import { SERIES_ROOT, type SeriesStore } from '../storage/series.ts';

/**
 * The owner's dashboard for a store in a folder. It runs beside the MCP server
 * but shares nothing with it except the folder: no tool can open it, link to it
 * or sign in to it.
 *
 * The way in is a file in that folder, which the owner double-clicks. The key is
 * only in that file. Software that can read the owner's files can read the key,
 * and could change the facts directly too, so the folder is the boundary.
 */
export const OPENER = 'Open Personal Memory.html';
const SESSION_SECONDS = 12 * 3600;
const MAX_BODY = 16 * 1024;
const STATUSES: Fact['status'][] = ['active', 'proposed', 'rejected', 'retracted', 'superseded'];
const TYPES: Record<string, string> = {
  js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2', png: 'image/png',
};
const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export interface LocalDashboardOptions {
  root: string;
  /** The built dashboard: index.html and assets/. */
  ui: string;
  deps: { facts: FactService; series: SeriesStore; blobs: BlobStore };
  timeZone: string;
  /** Name shown for the app this server runs in. */
  caller: string;
  /** This server's own file, for connecting another app to the same folder. */
  serverPath?: string;
  retryMs?: number;
}

const escape = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const page = (title: string, body: string, head = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>${head}
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#143b31;color:#fff;font:18px/1.5 'Helvetica Neue',Arial,sans-serif}main{max-width:30em;padding:32px}h1{margin:0 0 12px;font-size:38px;line-height:1.1;letter-spacing:-.03em}p{color:#c3d8ce}button{padding:12px 22px;border:0;border-radius:999px;background:#fff;color:#10261d;font:inherit;font-weight:600;cursor:pointer}</style></head><body><main>${body}</main></body></html>`;

/** Different folders get different ports, and a folder keeps its own, so the file keeps working. */
export const portFor = (root: string) => 20000 + createHash('sha256').update(root).digest().readUInt32BE(0) % 12000;

/** Lets the opener see that the app is running. Other websites can't ask, because they don't know this. */
const upFor = (key: string) => createHmac('sha256', key).update('up').digest('hex').slice(0, 32);

function openerPage(port: number, key: string) {
  const at = `http://127.0.0.1:${port}`;
  return page('Open Personal Memory', `<h1 id="title">Opening your memory</h1>
<p id="detail">This file opens your dashboard, where you approve facts. Keep it private: anyone who has it can open your dashboard on this computer.</p>
<form id="open" method="post" action="${at}/open"><input type="hidden" name="key" value="${key}"><button>Open the dashboard</button></form>
<script>
const say = (id, text) => { document.getElementById(id).textContent = text; };
function look() {
  const image = new Image();
  image.onload = () => document.getElementById('open').submit();
  image.onerror = () => {
    say('title', 'Start your AI app first');
    say('detail', 'Personal Memory runs inside the app you added it to, such as Claude Desktop. Open that app, and this page will carry on by itself.');
    document.querySelector('button').textContent = 'Try anyway';
    setTimeout(look, 2000);
  };
  image.src = '${at}/up.gif?for=${upFor(key)}&' + Date.now();
}
look();
</script>`);
}

/** Reuse the folder's key, so an open dashboard survives the app restarting. */
async function writeOpener(root: string, port: number) {
  const path = join(root, OPENER);
  const read = async () => (await readFile(path, 'utf8').catch(() => '')).match(/name="key" value="([\w-]{43})"/)?.[1];
  let key = await read();
  if (!key) {
    key = randomBytes(32).toString('base64url');
    try {
      await writeFile(path, openerPage(port, key), { mode: 0o600, flag: 'wx' });
      return key;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      // Another app is starting with the same folder. Use its key once it has finished writing.
      await new Promise(done => setTimeout(done, 100));
      key = await read() ?? key;
    }
  }
  const wanted = openerPage(port, key);
  if (await readFile(path, 'utf8') !== wanted) await writeFile(path, wanted, { mode: 0o600 });
  await chmod(path, 0o600);
  return key;
}

function same(a: string, b: string) {
  const hash = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}

async function readBody(req: IncomingMessage) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new Refused(413, 'Too long.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

class Refused extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function startLocalDashboard(opts: LocalDashboardOptions): Promise<{ port: number; close: () => Promise<void> }> {
  await mkdir(opts.root, { recursive: true, mode: 0o700 });
  const { facts, series, blobs } = opts.deps;
  const root = await realpath(opts.root);
  const port = portFor(root);
  const key = await writeOpener(root, port);
  const origin = `http://127.0.0.1:${port}`, cookie = `pm_${port}`;
  const sign = (expires: number) => `${expires}.${createHmac('sha256', key).update(`session:${expires}`).digest('base64url')}`;
  const signedIn = (req: IncomingMessage) => {
    const value = (req.headers.cookie ?? '').split(';').map(c => c.trim()).find(c => c.startsWith(cookie + '='))?.slice(cookie.length + 1) ?? '';
    const expires = Number(value.split('.')[0]);
    return expires > Date.now() && same(value, sign(expires));
  };

  function send(res: ServerResponse, status: number, type: string, body: string | Buffer, headers: Record<string, string> = {}) {
    res.writeHead(status, {
      'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'x-frame-options': 'DENY', 'content-security-policy': CSP, ...headers,
    }).end(body);
  }
  const html = (res: ServerResponse, status: number, body: string, headers = {}) => send(res, status, 'text/html; charset=utf-8', body, headers);
  const json = (res: ServerResponse, status: number, body: unknown) => send(res, status, 'application/json', JSON.stringify(body));

  async function act(body: Record<string, unknown>) {
    const { action, id, reason, statement, value } = body;
    if (typeof id !== 'string' || !id) throw new Refused(400, 'Choose a fact first.');
    const why = typeof reason === 'string' && reason ? reason : undefined;
    // The approver is always the owner. Nothing in the request can change who it was.
    if (action === 'approve') await facts.approve(id, 'user', why);
    else if (action === 'reject') await facts.reject(id, 'user', why);
    else if (action === 'retract') await facts.retract(id, 'user', why);
    else if (action === 'edit') {
      if (typeof statement !== 'string' || !statement.trim() || statement.length > 1000) throw new Refused(400, 'Use 1 to 1,000 characters.');
      if (value !== undefined && (typeof value !== 'string' || !value.trim() || value.length > 300)) throw new Refused(400, 'Use 1 to 300 characters for the value.');
      await facts.editAndApprove(id, { statement, value });
    } else throw new Refused(400, 'Unknown action.');
  }

  async function api(req: IncomingMessage, res: ServerResponse, name: string) {
    if (!signedIn(req)) return json(res, 401, { error: `Open “${OPENER.replace('.html', '')}” in your memory folder again.` });
    if (req.method === 'POST') {
      // A page on another site can't send either of these.
      if (req.headers.origin !== origin || !req.headers['content-type']?.startsWith('application/json')) throw new Refused(403, 'Use the dashboard.');
      if (name !== 'action') throw new Refused(404, 'Not found.');
      const body = JSON.parse(await readBody(req)) as Record<string, unknown>;
      await act(body ?? {});
      return json(res, 200, { ok: true });
    }
    if (req.method !== 'GET') throw new Refused(405, 'Not allowed.');
    const list = () => facts.list({ statuses: STATUSES, refreshWarnings: true });
    if (name === 'facts') return json(res, 200, await list());
    if (name === 'health') return json(res, 200, await healthDays(series, { now: Date.now(), zone: opts.timeZone, days: 14 }));
    if (name === 'summary') {
      const rows = await list();
      let health = false;
      for await (const _ of blobs.list(SERIES_ROOT)) { health = true; break; }
      const count = (pick: (f: Fact) => string | null) => rows.reduce<Record<string, number>>((n, f) => { const k = pick(f); if (k) n[k] = (n[k] ?? 0) + 1; return n; }, {});
      return json(res, 200, {
        region: '', stack: '', outputs: {}, lambdas: [], bucket: null, now: new Date().toISOString(), tokens: [{ label: opts.caller, scope: 'mcp' }],
        facts: { total: rows.length, byStatus: count(f => f.status), byCategory: count(f => f.status === 'active' ? f.category : null) },
        local: { folder: root, serverPath: opts.serverPath, health },
      });
    }
    throw new Refused(404, 'Not found.');
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // Stops a website that points its own name at this computer.
    if (req.headers.host !== `127.0.0.1:${port}`) throw new Refused(421, 'Not found.');
    const url = new URL(req.url ?? '/', origin), path = url.pathname;
    if (path === '/up.gif' && same(url.searchParams.get('for') ?? '', upFor(key))) return send(res, 200, 'image/gif', PIXEL, { 'cross-origin-resource-policy': 'cross-origin' });
    if (path === '/open' && req.method === 'POST') {
      if (!same(new URLSearchParams(await readBody(req)).get('key') ?? '', key)) throw new Refused(403, 'That file is out of date. Open the one in your memory folder.');
      // Not a redirect: the browser would leave the strict cookie off one that started in a file.
      return html(res, 200, page('Personal Memory', '<h1>Opening your memory</h1><p><a href="/" style="color:#fff">Carry on</a></p>', '<meta http-equiv="refresh" content="0;url=/">'), {
        'set-cookie': `${cookie}=${sign(Date.now() + SESSION_SECONDS * 1000)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}`,
      });
    }
    if (path.startsWith('/api/')) return api(req, res, path.slice(5));
    if (req.method !== 'GET') throw new Refused(405, 'Not allowed.');
    if (path === '/') {
      if (!signedIn(req)) return html(res, 401, page('Personal Memory', `<h1>Open it from your folder</h1><p>Go to the folder you chose for Personal Memory and double-click “${OPENER.replace('.html', '')}”.</p>`));
      const index = await readFile(join(opts.ui, 'index.html'), 'utf8');
      return html(res, 200, index.replace('<head>', `<head><meta name="pm-time-zone" content="${escape(opts.timeZone)}"><meta name="pm-local" content="1">`));
    }
    const asset = path.match(/^\/assets\/([\w-]+(?:\.[\w-]+)*\.(\w+))$/);
    if (!asset || !TYPES[asset[2]!]) throw new Refused(404, 'Not found.');
    const body = await readFile(join(opts.ui, 'assets', asset[1]!)).catch(() => { throw new Refused(404, 'Not found.'); });
    send(res, 200, TYPES[asset[2]!]!, body, { 'cache-control': 'public, max-age=31536000, immutable' });
  }

  const server: Server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) return res.end();
      const refused = error instanceof Refused ? error : new Refused(error instanceof SyntaxError ? 400 : 500, 'That didn’t work. Refresh and try again.');
      if (req.url?.startsWith('/api/')) json(res, refused.status, { error: refused.message });
      else html(res, refused.status, page('Personal Memory', `<h1>That didn’t open</h1><p>${escape(refused.message)}</p>`));
    });
  });
  // The app decides when this process ends. An open dashboard must not keep it running.
  server.unref();
  server.on('connection', socket => socket.unref());
  let retry: NodeJS.Timeout | undefined, closed = false;
  const listen = () => new Promise<void>(done => {
    const busy = () => {
      // Another app has this folder open and serves the same dashboard. Take over if it closes.
      server.off('listening', up);
      if (!closed) (retry = setTimeout(() => void listen(), opts.retryMs ?? 3000)).unref();
      done();
    };
    const up = () => { server.off('error', busy); done(); };
    server.once('error', busy).once('listening', up).listen(port, '127.0.0.1');
  });
  await listen();
  return { port, close: () => { closed = true; clearTimeout(retry); server.closeAllConnections(); return new Promise(done => server.close(() => done())); } };
}
