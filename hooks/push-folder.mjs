#!/usr/bin/env node
// Sends a folder of notes to the store: an Obsidian vault, a journal exported
// as Markdown, any folder of text files. Each new or changed note is posted to
// /ingest/capture, where connected apps find it with search_captures.
//
//   node hooks/push-folder.mjs --dir ~/Notes/Vault --source obsidian
//   node hooks/push-folder.mjs --dir ~/Journal --source journal --skip Private --dry-run
//
// Options:
//   --dir <path>      the folder (required)
//   --source <name>   saved with each note, so apps can tell sources apart (default: the folder's name)
//   --skip <folder>   a folder inside it to leave out; repeat for more. Folders starting with "." are always left out.
//   --ext <list>      file endings to send, comma-separated (default: .md,.markdown,.txt)
//   --dry-run         show what would be sent, check the first few with ?dryRun=1, store nothing
//
// Config comes from PM_URL and PM_INGEST_TOKEN, or ~/.config/personal-memory/folder.json:
//   {"url": "https://…execute-api…amazonaws.com", "token": "pm_ingest_…"}
// Use an ingest key of its own (pm tokens new obsidian --scope ingest --save).
//
// It remembers what it sent in ~/.config/personal-memory/folders/, so a second
// run sends only notes that are new or changed. A changed note is sent again in
// full; the earlier copy stays, because nothing in the store is deleted. A note
// deleted from the folder stays in the store too. Run it on a schedule (cron,
// launchd, Task Scheduler) to keep the store up to date. No dependencies beyond Node 22.

import { createHash } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, extname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const CONFIG_DIR = join(homedir(), '.config', 'personal-memory');
/** The capture route takes 1 MB; leave room for the JSON around the text. */
export const MAX_NOTE_BYTES = 1024 * 1024 - 8 * 1024;
/** The capture route allows about two requests a second. */
const DEFAULT_DELAY_MS = 600;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Every file under `dir` with one of `exts`, skipping dot-folders and `skip`. Paths are relative, with "/". */
export async function listNotes(dir, { exts = ['.md', '.markdown', '.txt'], skip = [] } = {}) {
  const root = resolve(dir);
  const skipped = skip.map((s) => s.replace(/[\\/]+$/, '').split(/[\\/]/).join('/'));
  const out = [];
  async function walk(abs) {
    for (const entry of await readdir(abs, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = join(abs, entry.name);
      const rel = relative(root, full).split(sep).join('/');
      if (skipped.some((s) => rel === s || rel.startsWith(`${s}/`))) continue;
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile() && exts.includes(extname(entry.name).toLowerCase())) out.push(rel);
    }
  }
  await walk(root);
  return out.sort();
}

async function readState(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new Error(`Couldn't read ${path}. Nothing was sent.`);
  }
}

async function writeState(path, state) {
  await mkdir(join(path, '..'), { recursive: true, mode: 0o700 });
  const tmp = `${path}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  await rename(tmp, path);
  await chmod(path, 0o600);
}

async function post(base, token, body, dryRun) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${base}/ingest/capture${dryRun ? '?dryRun=1' : ''}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    // Throttled: wait and try again, a few times.
    if (res.status === 429 && attempt < 5) {
      await sleep(1000 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 300)}`);
    return res.json();
  }
}

/**
 * @param {{ url: string, token: string, dir: string, source?: string, skip?: string[], exts?: string[],
 *           dryRun?: boolean, stateDir?: string, delayMs?: number, log?: (line: string) => void }} opts
 * @returns {Promise<{ sent: string[], unchanged: number, tooBig: string[], failed: string[], checked: number }>}
 */
export async function pushFolder(opts) {
  const log = opts.log ?? ((line) => console.log(line));
  const root = resolve(opts.dir);
  const source = opts.source || basename(root);
  const base = opts.url.replace(/\/+$/, '');
  const statePath = join(opts.stateDir ?? join(CONFIG_DIR, 'folders'), `${sha256(root).slice(0, 16)}.json`);
  const state = await readState(statePath);
  const notes = await listNotes(root, { exts: opts.exts, skip: opts.skip });
  const result = { sent: [], unchanged: 0, tooBig: [], failed: [], checked: 0 };
  const delay = opts.delayMs ?? DEFAULT_DELAY_MS;
  let sinceSave = 0;
  for (const rel of notes) {
    const bytes = await readFile(join(root, rel));
    const hash = sha256(bytes);
    if (state[rel] === hash) {
      result.unchanged++;
      continue;
    }
    if (bytes.byteLength > MAX_NOTE_BYTES) {
      result.tooBig.push(rel);
      continue;
    }
    const text = bytes.toString('utf8');
    if (!text.trim()) continue; // empty notes have nothing to keep
    const title = rel.replace(/\.[^./]+$/, '');
    if (opts.dryRun) {
      // Check the first few with the server, which stores nothing for a dry run.
      if (result.checked < 3) {
        const reply = await post(base, opts.token, { title, text, source }, true);
        log(`would send ${rel} (${reply.capture?.characters ?? text.length} characters)`);
        result.checked++;
      } else {
        log(`would send ${rel}`);
      }
      result.sent.push(rel);
      continue;
    }
    try {
      await post(base, opts.token, { title, text, source }, false);
      state[rel] = hash;
      result.sent.push(rel);
      log(`sent ${rel}`);
      if (++sinceSave >= 20) {
        await writeState(statePath, state);
        sinceSave = 0;
      }
    } catch (err) {
      result.failed.push(rel);
      log(`failed ${rel}: ${err.message}`);
    }
    if (delay) await sleep(delay);
  }
  if (!opts.dryRun) await writeState(statePath, state);
  return result;
}

function parseArgs(argv) {
  const out = { skip: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') out.dryRun = true;
    else if (a === '--skip') out.skip.push(argv[++i]);
    else if (a === '--dir') out.dir = argv[++i];
    else if (a === '--source') out.source = argv[++i];
    else if (a === '--ext') out.exts = argv[++i].split(',').map((e) => (e.startsWith('.') ? e : `.${e}`).toLowerCase());
    else throw new Error(`Unknown option ${a}`);
  }
  return out;
}

async function config() {
  if (process.env.PM_URL && process.env.PM_INGEST_TOKEN) return { url: process.env.PM_URL, token: process.env.PM_INGEST_TOKEN };
  const path = join(CONFIG_DIR, 'folder.json');
  try {
    const c = JSON.parse(await readFile(path, 'utf8'));
    if (c.url && c.token) return c;
  } catch {}
  throw new Error(`Set PM_URL and PM_INGEST_TOKEN, or put {"url", "token"} in ${path} (chmod 600).`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!args.dir) throw new Error('Name the folder with --dir.');
    const { url, token } = await config();
    const r = await pushFolder({ ...args, url, token, dir: args.dir.replace(/^~(?=$|[\\/])/, homedir()) });
    console.log(`${args.dryRun ? 'Would send' : 'Sent'} ${r.sent.length}, unchanged ${r.unchanged}, too big ${r.tooBig.length}, failed ${r.failed.length}.`);
    for (const f of r.tooBig) console.log(`  too big for one capture (over 1 MB): ${f}`);
    if (r.failed.length) process.exitCode = 1;
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
