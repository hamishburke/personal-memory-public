import { authenticate, type TokenTable } from '../core/auth.ts';
import type { FactService } from '../core/fact-service.ts';
import type { Fact } from '../core/types.ts';
import {
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  clearSessionCookieHeader,
  readCookie,
  sessionCookieHeader,
  signSession,
  verifySession,
} from '../core/review-session.ts';
import { html, readBody } from './util.ts';

/**
 * The owner review surface: a small web page for approving and rejecting
 * proposed facts from a phone.
 *
 * This is deliberately NOT an MCP tool. Agents propose; only the owner
 * approves, and the owner proves it with a token from the `owner` scope. An
 * MCP or ingest token is not in that scope and cannot get in here.
 *
 * The approver identity is the constant `user`. It is never read from the
 * request: a form field, a query string or a header cannot change who
 * approved a fact.
 */

const APPROVER = 'user';

/** The most a review request may carry. A form post is a few hundred bytes. */
const MAX_FORM_BYTES = 8 * 1024;

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  // No external anything: the page must not be able to tell a third party it
  // was opened. Inline styles are the only concession, and they are static.
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

const STYLE = `
:root { color-scheme: light dark; --bg:#ffffff; --fg:#15181d; --muted:#5d6773; --line:#e1e5ea; --card:#f7f8fa; --ok:#0b7a3d; --no:#a11b1b; }
@media (prefers-color-scheme: dark) { :root { --bg:#101317; --fg:#e9ecef; --muted:#99a3b0; --line:#2b3138; --card:#191d23; --ok:#5ddb8e; --no:#ff8a8a; } }
* { box-sizing: border-box; }
body { margin: 0; padding: 18px 14px 56px; background: var(--bg); color: var(--fg); font: 16px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, sans-serif; -webkit-text-size-adjust: 100%; }
main { max-width: 680px; margin: 0 auto; }
h1 { font-size: 23px; margin: 0 0 2px; letter-spacing: -0.01em; }
.sub { font-size: 13px; color: var(--muted); margin: 0 0 18px; }
.banner { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin: 0 0 16px; font-size: 15px; }
.error { border-color: var(--no); color: var(--no); }
.proposal { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 14px; margin: 0 0 12px; }
.statement { font-size: 17px; line-height: 1.4; margin: 0 0 8px; overflow-wrap: anywhere; }
.meta { font-size: 13px; color: var(--muted); margin: 0 0 6px; }
.evidence { font-size: 13px; color: var(--muted); margin: 0 0 12px; overflow-wrap: anywhere; }
.actions { display: flex; gap: 10px; }
.actions form { flex: 1 1 0; margin: 0; }
button { width: 100%; min-height: 48px; font-size: 16px; font-weight: 600; border-radius: 10px; border: 1px solid var(--line); padding: 12px 14px; cursor: pointer; background: var(--bg); color: var(--fg); }
button.primary { background: var(--ok); border-color: transparent; color: #ffffff; }
button.secondary { color: var(--no); }
input[type=password] { width: 100%; min-height: 48px; font-size: 17px; padding: 12px; border: 1px solid var(--line); border-radius: 10px; background: var(--bg); color: var(--fg); }
label { display: block; font-size: 14px; color: var(--muted); margin: 0 0 6px; }
.empty { color: var(--muted); text-align: center; padding: 40px 0; }
footer { margin-top: 30px; font-size: 12px; color: var(--muted); }
footer form { margin: 10px 0 0; }
footer button { max-width: 200px; }
`;

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]!);
}

function shell(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>`;
}

function loginPage(error: string | null, status: number): Response {
  const banner = error ? `<p class="banner error">${escapeHtml(error)}</p>` : '';
  const body = `
<h1>Review</h1>
<p class="sub">personal memory · owner access</p>
${banner}
<form method="post" action="/login">
  <label for="token">Owner token</label>
  <input id="token" name="token" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required>
  <p><button class="primary" type="submit">Sign in</button></p>
</form>
<footer>The page keeps no copy of the token. The browser holds a signed session cookie, and nothing is sent anywhere else.</footer>`;
  return html(status, shell('Review', body), SECURITY_HEADERS);
}

function proposalCard(f: Fact): string {
  const meta = [f.category, `by ${f.assertedBy}`, f.validFrom ? `from ${f.validFrom}` : '',
    f.expiresAt ? `expires ${f.expiresAt}` : '',
    f.kind ?? '', f.sensitivity ?? '',
    f.kind === 'agent_instruction' ? 'Archival only: approval does not grant authority' : '',
    f.attribute ? `${f.subject} / ${f.attribute}: ${f.value}` : '',
    `reported basis: ${f.provenance.basis ?? 'unknown'}`, f.provenance.origin ?? '',
    f.supersedes ? `${f.revision ?? 'replaces'}: ${f.supersedes}` : '',
    f.dependsOn?.length ? `depends on ${f.dependsOn.join(', ')}` : '',
    f.disputes?.length ? `Disputes ${f.disputes.join(', ')}. Approval withholds both accounts from current recall while disputed.` : '',
  ]
    .filter(Boolean)
    .map(escapeHtml)
    .join(' · ');
  const evidence = f.provenance.evidence ? `<p class="evidence">${escapeHtml(f.provenance.evidence)}</p>` : '';
  const id = escapeHtml(f.id);
  return `<article class="proposal">
  <p class="statement">${escapeHtml(f.statement)}</p>
  <p class="meta">${meta}</p>
  ${evidence}
  <div class="actions">
    <form method="post" action="/fact"><input type="hidden" name="id" value="${id}"><input type="hidden" name="action" value="approve"><button class="primary" type="submit">Approve</button></form>
    <form method="post" action="/fact"><input type="hidden" name="id" value="${id}"><input type="hidden" name="action" value="reject"><button class="secondary" type="submit">Reject</button></form>
  </div>
</article>`;
}

function reviewPage(pending: Fact[], done: string | null): Response {
  const banner =
    done === 'approved' ? '<p class="banner">Approved.</p>' : done === 'rejected' ? '<p class="banner">Rejected.</p>' : '';
  const count = pending.length;
  const body = `
<h1>Review</h1>
<p class="sub">${count} proposal${count === 1 ? '' : 's'} waiting</p>
${banner}
${count ? pending.map(proposalCard).join('\n') : '<p class="empty">Nothing to review.</p>'}
<footer>
  <form method="post" action="/logout"><button class="secondary" type="submit">Sign out</button></form>
</footer>`;
  return html(200, shell('Review', body), SECURITY_HEADERS);
}

function errorPage(message: string, status: number = 400): Response {
  const body = `<h1>Review</h1><p class="banner error">${escapeHtml(message)}</p><footer><p><a href="/">Back to the list</a></p></footer>`;
  return html(status, shell('Review', body), SECURITY_HEADERS);
}

function redirect(location: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 303, headers: { location, ...SECURITY_HEADERS, ...headers } });
}

/** The bearer token, if the request carries one. */
function bearerToken(req: Request): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(req.headers.get('authorization') ?? '');
  return m ? m[1]! : null;
}

/** The owner label behind this request, from the bearer token or the session cookie. */
function callerLabel(req: Request, ownerTokens: TokenTable): string | null {
  const bearer = authenticate(ownerTokens, req.headers.get('authorization'));
  if (bearer) return bearer;
  return verifySession(readCookie(req.headers.get('cookie'), SESSION_COOKIE), ownerTokens, Date.now());
}

// CSRF defense on the review surface is the `SameSite=Strict` attribute on the
// session cookie (set in `sessionCookieHeader` in `review-session.ts`): a real
// browser will not send the cookie on a cross-site POST, so a cross-site
// request arrives with no session and is rejected by `callerLabel` (401,
// login page). The `Origin` header is not gated: legitimate users reach this
// page from chat links, PWA mode and in-app browsers, all of which carry a
// non-API Origin or `null`, and refusing those was locking the owner out of
// the page the gate exists to protect.

async function formBody(req: Request): Promise<URLSearchParams> {
  const buf = await readBody(req, MAX_FORM_BYTES);
  return new URLSearchParams(new TextDecoder().decode(buf));
}

export function createReviewApp(deps: { facts: FactService }, ownerTokens: TokenTable) {
  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';

    try {
      if (req.method === 'GET' && path === '/') {
        if (!callerLabel(req, ownerTokens)) return loginPage(null, 200);
        const pending = await deps.facts.list({ statuses: ['proposed'] });
        const done = url.searchParams.get('done');
        return reviewPage(pending, done === 'approved' || done === 'rejected' ? done : null);
      }

      if (req.method === 'POST' && path === '/login') {
        const form = await formBody(req);
        const token = (form.get('token') ?? '').trim() || bearerToken(req) || '';
        const label = token ? authenticate(ownerTokens, `Bearer ${token}`) : null;
        if (!label) return loginPage('That token was not accepted.', 401);
        const expiresAtMs = Date.now() + SESSION_TTL_SECONDS * 1000;
        return redirect('/', { 'set-cookie': sessionCookieHeader(signSession(token, label, expiresAtMs)) });
      }

      if (req.method === 'POST' && path === '/fact') {
        if (!callerLabel(req, ownerTokens)) return loginPage('Sign in first.', 401);
        const form = await formBody(req);
        const id = (form.get('id') ?? '').trim();
        const action = (form.get('action') ?? '').trim();
        if (!/^[0-9A-Z]{26}$/.test(id)) return errorPage('That is not a fact id.');
        if (action !== 'approve' && action !== 'reject') return errorPage('Unknown action.');
        const reason = (form.get('reason') ?? '').trim() || undefined;
        try {
          if (action === 'approve') await deps.facts.approve(id, APPROVER, reason);
          else await deps.facts.reject(id, APPROVER, reason);
        } catch (err) {
          return errorPage(err instanceof Error ? err.message : 'That fact could not be changed.');
        }
        return redirect(`/?done=${action === 'approve' ? 'approved' : 'rejected'}`);
      }

      if (req.method === 'POST' && path === '/logout') {
        return redirect('/', { 'set-cookie': clearSessionCookieHeader() });
      }

      return html(404, shell('Not found', '<h1>Not found</h1>'), SECURITY_HEADERS);
    } catch (err) {
      if (err instanceof Error && err.name === 'BodyTooLargeError') {
        return errorPage('That request was too large.');
      }
      throw err;
    }
  };
}
