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
import { basisWord, category, from } from '../core/words.ts';
import { BRAND_STYLE, MARK } from './brand.ts';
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

/** Allow for URL-encoded Unicode in the statement and structured value. */
const MAX_FORM_BYTES = 16 * 1024;

const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  // No external anything: the page must not be able to tell a third party it
  // was opened. Inline styles are the only concession, and they are static.
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

const STYLE = `${BRAND_STYLE}
.page { max-width: 760px; margin: 0 auto; }
main { display: grid; gap: 8px; margin-top: 24px; }
.banner { margin: 20px 0 0; padding: 12px 18px; border-radius: 14px; background: #1b5a46; color: #fff; font-weight: 600; }
.error { background: var(--pink); color: #10261d; }
.proposal { padding: 18px; border-radius: 18px; background: var(--pink); color: #10261d; }
.statement { margin: 0 0 6px; font-size: 21px; line-height: 1.3; font-weight: 600; letter-spacing: -0.012em; overflow-wrap: anywhere; }
.meta, .evidence { margin: 0 0 6px; font-size: 15px; color: var(--pink-muted); overflow-wrap: anywhere; }
.proposal summary { cursor: pointer; font-weight: 600; padding: 12px 0; }
.proposal details:not([open]) .close-edit, .proposal details[open] .open-edit { display: none; }
.proposal label { color: inherit; margin: 8px 0; }
.proposal textarea { display: block; box-sizing: border-box; width: 100%; margin: 6px 0 12px; padding: 12px; border: 0; border-radius: 12px; font: inherit; }
.proposal details[open] + .actions { display: none; }
.actions { display: flex; gap: 8px; margin-top: 14px; }
.actions form { flex: 1 1 0; margin: 0; }
.proposal button { width: 100%; background: #10261d; color: #fff; }
.proposal button.secondary { border-color: var(--pink-muted); background: transparent; color: #10261d; }
.proposal :focus-visible { outline-color: #10261d; }
label { display: block; margin: 24px 0 8px; color: var(--slab-muted); }
input[type=password] { width: 100%; max-width: 440px; min-height: 52px; padding: 0 22px; border: 0; border-radius: 999px; background: #fff; color: #10261d; font: inherit; }
footer { padding: 24px clamp(20px, 5vw, 48px); font-size: 15px; color: var(--muted); }
footer a { color: inherit; }
footer form { margin: 0; }
footer button { border-color: var(--muted); background: transparent; color: var(--fg); }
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
<title>${escapeHtml(title)} · Personal Memory</title>
<style>${STYLE}</style>
</head>
<body>
<div class="page">
${body}
</div>
</body>
</html>`;
}

function loginPage(error: string | null, status: number): Response {
  const banner = error ? `<p class="banner error">${escapeHtml(error)}</p>` : '';
  const body = `
<header>
<p class="brand">${MARK}Personal Memory</p>
<h1>This one’s yours</h1>
${banner}
<form method="post" action="/login">
  <label for="token">Owner token</label>
  <input id="token" name="token" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required>
  <p><button type="submit">Sign in</button></p>
</form>
</header>
<footer>The page keeps no copy of the token. The browser holds a signed session cookie, and nothing is sent anywhere else.</footer>`;
  return html(status, shell('Review', body), SECURITY_HEADERS);
}

function proposalCard(f: Fact): string {
  const meta = [from(f.assertedBy), category(f.category), f.validFrom ? `from ${f.validFrom}` : '',
    f.expiresAt ? `expires ${f.expiresAt}` : '',
    f.kind ?? '', f.sensitivity ?? '',
    f.kind === 'agent_instruction' ? 'Kept as a record only: approving it gives no app permission to act' : '',
    f.attribute ? `${f.subject} / ${f.attribute}: ${f.value}` : '',
    `Basis: ${basisWord(f.provenance.basis).toLowerCase()}`, f.provenance.origin ?? '',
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
  <details>
    <summary><span class="open-edit">Edit</span><span class="close-edit">Close editor</span></summary>
    <form method="post" action="/fact">
      <input type="hidden" name="id" value="${id}"><input type="hidden" name="action" value="edit">
      <label>Statement<textarea name="statement" rows="4" maxlength="1000" required>${escapeHtml(f.statement)}</textarea></label>
      ${f.attribute ? `<label>${escapeHtml(f.subject ?? '')} / ${escapeHtml(f.attribute)}<textarea name="value" rows="2" maxlength="300" required>${escapeHtml(f.value ?? '')}</textarea></label>` : ''}
      <button type="submit">Save and approve</button>
    </form>
  </details>
  <div class="actions">
    <form method="post" action="/fact"><input type="hidden" name="id" value="${id}"><input type="hidden" name="action" value="reject"><button class="secondary" type="submit">Reject</button></form>
    <form method="post" action="/fact"><input type="hidden" name="id" value="${id}"><input type="hidden" name="action" value="approve"><button class="primary" type="submit">Approve</button></form>
  </div>
</article>`;
}

function reviewPage(pending: Fact[], done: string | null): Response {
  const banner =
    done === 'approved' ? '<p class="banner">Approved.</p>' : done === 'rejected' ? '<p class="banner">Rejected.</p>' : '';
  const count = pending.length;
  const body = `
<header>
<p class="brand">${MARK}Personal Memory</p>
<h1>${count ? `${count} ${count === 1 ? 'fact' : 'facts'} waiting for you` : 'Nothing waiting for you'}</h1>
${banner}
${count ? `<main>\n${pending.map(proposalCard).join('\n')}\n</main>` : ''}
</header>
<footer>
  <form method="post" action="/logout"><button type="submit">Sign out</button></form>
</footer>`;
  return html(200, shell('Review', body), SECURITY_HEADERS);
}

function errorPage(message: string, status: number = 400): Response {
  const body = `<header><p class="brand">${MARK}Personal Memory</p><h1>That didn’t work</h1><p class="banner error">${escapeHtml(message)}</p></header><footer><p><a href="/">Back to the list</a></p></footer>`;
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
        if (action !== 'approve' && action !== 'reject' && action !== 'edit') return errorPage('Unknown action.');
        const reason = (form.get('reason') ?? '').trim() || undefined;
        try {
          if (action === 'edit') {
            await deps.facts.editAndApprove(id, {
              statement: form.get('statement') ?? '', value: form.get('value') ?? undefined,
            });
          } else if (action === 'approve') await deps.facts.approve(id, APPROVER, reason);
          else await deps.facts.reject(id, APPROVER, reason);
        } catch (err) {
          return errorPage(err instanceof Error ? err.message : 'That fact could not be changed.');
        }
        return redirect(`/?done=${action === 'reject' ? 'rejected' : 'approved'}`);
      }

      if (req.method === 'POST' && path === '/logout') {
        return redirect('/', { 'set-cookie': clearSessionCookieHeader() });
      }

      return html(404, shell('Not found', `<header><p class="brand">${MARK}Personal Memory</p><h1>There’s no page here</h1></header>`), SECURITY_HEADERS);
    } catch (err) {
      if (err instanceof Error && err.name === 'BodyTooLargeError') {
        return errorPage('That request was too large.');
      }
      throw err;
    }
  };
}
