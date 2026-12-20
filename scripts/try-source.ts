/**
 * Tries a real file against an ingest route without touching any real store:
 *   npm run try-source -- /ingest/capture ./note.json [--twice]
 *
 * It runs the dev server on an empty temporary folder, which is deleted afterwards.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sha256Hex } from '../src/core/auth.ts';
import { loadConfig } from '../src/local/config.ts';
import { localDeps } from '../src/local/deps.ts';
import { startDevServer } from '../src/local/dev-server.ts';
import { collect } from '../src/storage/blob.ts';

const args = process.argv.slice(2);
const twice = args.includes('--twice');
const [route, file] = args.filter((a) => a !== '--twice');
if (!route?.startsWith('/ingest/') || !file) {
  console.error('Usage: npm run try-source -- /ingest/<source>[?query] <file> [--twice]');
  process.exit(1);
}

const body = readFileSync(file);
const root = mkdtempSync(join(tmpdir(), 'pm-try-'));
const token = 'try-source';
const server = await startDevServer({ root, mcpTokens: '', ingestTokens: `try:${sha256Hex(token)}`, timeZone: loadConfig().timeZone });
const stored = () => collect(localDeps(root).blobs.list(''));

async function send(dryRun: boolean): Promise<boolean> {
  const url = new URL(route!, server.url);
  if (dryRun) url.searchParams.set('dryRun', '1');
  const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body });
  const text = await res.text();
  let shown = text;
  try {
    shown = JSON.stringify(JSON.parse(text), null, 2);
  } catch {}
  console.log(`${dryRun ? 'Dry run' : 'Stored in the temporary folder'}: HTTP ${res.status}\n${shown}\n`);
  return res.ok;
}

let ok = false;
try {
  ok = await send(true);
  const leaked = await stored();
  if (leaked.length) {
    ok = false;
    console.error(`The dry run stored something, and it must not:\n  ${leaked.join('\n  ')}`);
  } else console.log('The dry run stored nothing.');
  if (ok && twice) {
    ok = (await send(false)) && (await send(false));
    console.log(`Files made by sending it twice:\n  ${(await stored()).join('\n  ')}`);
  }
} finally {
  await server.close();
  rmSync(root, { recursive: true, force: true });
}
process.exitCode = ok ? 0 : 1;
