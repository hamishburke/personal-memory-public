#!/usr/bin/env node
// Harness write-back: uploads an agent session transcript to the raw layer.
//
// As a Claude Code SessionEnd hook (reads the hook's JSON from stdin):
//   node /path/to/hooks/push-transcript.mjs --hook claude-code
// For any other harness, point it at a file:
//   node hooks/push-transcript.mjs --harness opencode --session-id abc --file session.json [--cwd /path]
// Retry anything that failed earlier, or list it:
//   node hooks/push-transcript.mjs --retry
//   node hooks/push-transcript.mjs --status
//
// Config comes from PM_URL and PM_INGEST_TOKEN, or ~/.config/personal-memory/hook.json:
//   {"url": "...", "token": "...", "skip": ["~/work"], "only": []}
// `skip` lists folders whose sessions are never uploaded. If `only` is non-empty,
// only sessions under those folders are uploaded. Both match the session's cwd
// and everything below it. No dependencies beyond Node 22.
//
// Every session is queued in pending.json before its upload starts and removed
// once stored, so a failure, or the hook being killed at its timeout, is retried
// on the next session end (or with --retry).
//
// In hook mode it never fails the session: errors go to stderr and it exits 0.

import { chmod, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const CONFIG_DIR = join(homedir(), '.config', 'personal-memory');
/** Claude Code's SessionEnd hook is given 30 s; leave room to save the queue. */
const HOOK_BUDGET_MS = 25_000;
/** Give up on an entry after this many failed tries (it stays listed by --status until then). */
const MAX_ATTEMPTS = 30;

/**
 * @param {{ url: string, token: string, harness: string, sessionId: string, file: string,
 *           cwd?: string, reason?: string, timeoutMs?: number }} opts
 * @returns {Promise<{ key: string, bytes: number }>}
 */
export async function pushTranscript(opts) {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const body = gzipSync(await readFile(opts.file));
  const base = opts.url.replace(/\/+$/, '');
  const start = await fetch(`${base}/ingest/transcripts`, {
    method: 'POST',
    headers: { authorization: `Bearer ${opts.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      harness: opts.harness,
      sessionId: opts.sessionId,
      cwd: opts.cwd,
      reason: opts.reason,
      endedAt: new Date().toISOString(),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!start.ok) throw new Error(`upload request failed: ${start.status} ${await start.text()}`);
  /** @type {{ key: string, upload: { url: string, headers: Record<string, string> } }} */
  const { key, upload } = await start.json();
  const put = await fetch(upload.url, {
    method: 'PUT',
    headers: upload.headers,
    body,
    signal: AbortSignal.timeout(timeoutMs * 3),
  });
  if (!put.ok) throw new Error(`upload failed: ${put.status} ${await put.text()}`);
  return { key, bytes: body.length };
}

/** @returns {Promise<{ url: string, token: string, skip: string[], only: string[] }>} */
export async function loadHookConfig() {
  const path = join(CONFIG_DIR, 'hook.json');
  /** @type {Record<string, unknown>} */
  let cfg = {};
  try {
    cfg = JSON.parse(await readFile(path, 'utf8'));
  } catch (err) {
    if (!(process.env.PM_URL && process.env.PM_INGEST_TOKEN)) throw err;
  }
  const url = process.env.PM_URL || cfg.url;
  const token = process.env.PM_INGEST_TOKEN || cfg.token;
  if (typeof url !== 'string' || typeof token !== 'string' || !url || !token) throw new Error(`${path} needs "url" and "token"`);
  const list = (/** @type {unknown} */ v, /** @type {string} */ name) => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new Error(`${path}: "${name}" must be a list of folders`);
    return v;
  };
  return { url, token, skip: list(cfg.skip, 'skip'), only: list(cfg.only, 'only') };
}

/** @param {string} p */
function expand(p) {
  const home = homedir();
  return resolve(p === '~' ? home : p.startsWith('~/') ? join(home, p.slice(2)) : p);
}

/** @param {string} dir @param {string} folder */
function within(dir, folder) {
  const f = expand(folder);
  return dir === f || dir.startsWith(f.endsWith(sep) ? f : f + sep);
}

/**
 * Whether a session in `cwd` may be uploaded. A session with no cwd is uploaded
 * only when `only` is empty.
 * @param {string | undefined} cwd @param {{ skip?: string[], only?: string[] }} cfg
 * @returns {{ upload: boolean, why?: string }}
 */
export function uploadDecision(cwd, cfg) {
  const skip = cfg.skip ?? [];
  const only = cfg.only ?? [];
  if (!cwd) return only.length ? { upload: false, why: 'no cwd and "only" is set' } : { upload: true };
  const dir = expand(cwd);
  const skipped = skip.find((f) => within(dir, f));
  if (skipped) return { upload: false, why: `under skipped folder ${skipped}` };
  if (only.length && !only.some((f) => within(dir, f))) return { upload: false, why: 'not under any "only" folder' };
  return { upload: true };
}

/**
 * @typedef {{ harness: string, sessionId: string, file: string, cwd?: string, reason?: string,
 *             queuedAt: string, attempts: number, lastError?: string }} Pending
 */

/** @param {string} path @returns {Promise<Pending[]>} */
async function readQueue(path) {
  try {
    const v = JSON.parse(await readFile(path, 'utf8'));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/**
 * Re-reads the queue and applies this run's changes, so two sessions ending at
 * once don't drop each other's entries. Written atomically, mode 600.
 * @param {string} path @param {(q: Pending[]) => Pending[]} change
 */
async function updateQueue(path, change) {
  const next = change(await readQueue(path));
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(next, null, 1)}\n`, { mode: 0o600 });
  await chmod(tmp, 0o600);
  await rename(tmp, path);
}

const same = (/** @type {Pending} */ a, /** @type {Pending} */ b) => a.harness === b.harness && a.sessionId === b.sessionId;

/**
 * Queues `session` (if given and allowed), then uploads queued sessions,
 * newest first, until the budget runs out. Returns what happened to each.
 * @param {{ url: string, token: string, skip?: string[], only?: string[] }} cfg
 * @param {{ session?: Omit<Pending, 'queuedAt' | 'attempts'>, queuePath?: string,
 *           budgetMs?: number, now?: () => number }} [opts]
 */
export async function runUploads(cfg, opts = {}) {
  const queuePath = opts.queuePath ?? join(CONFIG_DIR, 'pending.json');
  const now = opts.now ?? Date.now;
  const deadline = now() + (opts.budgetMs ?? HOOK_BUDGET_MS);
  /** @type {{ sessionId: string, outcome: 'stored' | 'skipped' | 'failed' | 'dropped', detail?: string }[]} */
  const results = [];

  if (opts.session) {
    const decision = uploadDecision(opts.session.cwd, cfg);
    if (!decision.upload) {
      results.push({ sessionId: opts.session.sessionId, outcome: 'skipped', detail: decision.why });
    } else {
      /** @type {Pending} */
      const entry = { ...opts.session, queuedAt: new Date(now()).toISOString(), attempts: 0 };
      await updateQueue(queuePath, (q) => [...q.filter((p) => !same(p, entry)), entry]);
    }
  }

  const queue = (await readQueue(queuePath)).reverse(); // newest first: the session that just ended
  /** @type {Pending[]} */ const done = [];
  /** @type {Map<string, Pending>} */ const failed = new Map();
  for (const p of queue) {
    const left = deadline - now();
    if (left < 2_000) break;
    const allowed = uploadDecision(p.cwd, cfg);
    const exists = await stat(p.file).then(() => true, () => false);
    if (!allowed.upload || !exists || p.attempts >= MAX_ATTEMPTS) {
      done.push(p);
      const detail = !allowed.upload ? allowed.why : !exists ? 'transcript file no longer exists' : `gave up after ${p.attempts} tries`;
      results.push({ sessionId: p.sessionId, outcome: allowed.upload ? 'dropped' : 'skipped', detail });
      continue;
    }
    try {
      const res = await pushTranscript({ ...cfg, ...p, timeoutMs: Math.max(1_000, Math.floor(left / 4)) });
      done.push(p);
      results.push({ sessionId: p.sessionId, outcome: 'stored', detail: res.key });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failed.set(`${p.harness}\0${p.sessionId}`, { ...p, attempts: p.attempts + 1, lastError: message.slice(0, 200) });
      results.push({ sessionId: p.sessionId, outcome: 'failed', detail: message });
    }
  }
  await updateQueue(queuePath, (q) =>
    q.filter((p) => !done.some((d) => same(d, p))).map((p) => failed.get(`${p.harness}\0${p.sessionId}`) ?? p),
  );
  return { results, pending: (await readQueue(queuePath)).length };
}

/** @param {string[]} argv */
function parseArgs(argv) {
  /** @type {Record<string, string>} */
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a?.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) out[a.slice(2)] = '';
    else {
      out[a.slice(2)] = next;
      i++;
    }
  }
  return out;
}

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

/** @param {Awaited<ReturnType<typeof runUploads>>} run */
function report(run) {
  for (const r of run.results) process.stderr.write(`personal-memory: ${r.sessionId} ${r.outcome}${r.detail ? ` (${r.detail})` : ''}\n`);
  if (run.pending) process.stderr.write(`personal-memory: ${run.pending} transcript(s) waiting to upload; run push-transcript.mjs --retry\n`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if ('status' in args) {
    const q = await readQueue(join(CONFIG_DIR, 'pending.json'));
    process.stdout.write(`${JSON.stringify(q.map(({ sessionId, harness, cwd, queuedAt, attempts, lastError }) => ({ sessionId, harness, cwd, queuedAt, attempts, lastError })), null, 1)}\n`);
    return;
  }
  const cfg = await loadHookConfig();
  if (args.hook === 'claude-code') {
    // SessionEnd input: { session_id, transcript_path, cwd, hook_event_name, reason }
    const input = JSON.parse(await readStdin());
    if (!input.transcript_path || !input.session_id) throw new Error('hook input has no transcript_path/session_id');
    report(await runUploads(cfg, {
      session: { harness: 'claude-code', sessionId: String(input.session_id), file: input.transcript_path, cwd: input.cwd, reason: input.reason },
    }));
    return;
  }
  if ('retry' in args) {
    const run = await runUploads(cfg, { budgetMs: 10 * 60_000 });
    report(run);
    if (run.results.some((r) => r.outcome === 'failed')) process.exitCode = 1;
    return;
  }
  if (!args.harness || !args['session-id'] || !args.file) {
    throw new Error('usage: push-transcript.mjs --hook claude-code | --harness <name> --session-id <id> --file <path> | --retry | --status');
  }
  const decision = uploadDecision(args.cwd || undefined, cfg);
  if (!decision.upload) {
    process.stderr.write(`personal-memory: not uploaded (${decision.why})\n`);
    return;
  }
  const res = await pushTranscript({ ...cfg, harness: args.harness, sessionId: args['session-id'], file: args.file, cwd: args.cwd || undefined });
  process.stdout.write(`${JSON.stringify(res)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const hookMode = process.argv.includes('--hook');
  main().catch((err) => {
    process.stderr.write(`personal-memory: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(hookMode ? 0 : 1);
  });
}
