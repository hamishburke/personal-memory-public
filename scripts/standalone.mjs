import { build } from 'esbuild';
import { build as vite } from 'vite';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';

const root = resolve(import.meta.dirname, '..');
process.chdir(root);
const arg = process.argv[2];
if (!arg?.startsWith('/')) throw Error('Pass an absolute new directory outside the repository');
const out = join(await realpath(dirname(arg)), basename(arg));
if (out === root || out.startsWith(root + sep)) throw Error('Choose a directory outside the repository');
await mkdir(out, { mode: 0o700 });
try {
  const node = await realpath(process.env.PM_NODE_BINARY || process.execPath);
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Build on Apple Silicon macOS');
  const libs = execFileSync('/usr/bin/otool', ['-L', node], { encoding: 'utf8' }).trim().split('\n').slice(1);
  if (!libs.length || libs.some(l => !/^\s*\/(usr\/lib|System\/Library)\//.test(l))) throw Error('Use PM_NODE_BINARY with the official self-contained Node 26 binary');
  const runtime = execFileSync(node, ['-p', 'process.arch+":"+process.version'], {encoding:'utf8'}).trim();
  if (!runtime.startsWith('arm64:v26.')) throw Error('Expected Node 26 for arm64');
  await mkdir(join(out, 'bin'));
  await copyFile(node, join(out,'bin/node'));
  await copyFile(resolve(dirname(node),'../LICENSE'), join(out,'bin/LICENSE'));
  await vite({configFile:'dashboard/vite.config.ts', publicDir:false, envFile:false, build:{outDir:join(out,'dist'), emptyOutDir:false}});
  await build({entryPoints:{server:'dashboard/server.ts',cli:'src/cli/pm.ts'}, outdir:out, outExtension:{'.js':'.mjs'},
    platform:'node', target:'node26', format:'esm', bundle:true, define:{PM_PACKAGED:'true'},
    banner:{js:"import { createRequire as pmRequire } from 'node:module'; const require = pmRequire(import.meta.url);"}});
  await writeFile(join(out,'standalone.command'),`#!/bin/sh
set -eu
cd "$(dirname "$0")"
export PM_DASHBOARD_HOST=127.0.0.1
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
exec ./bin/node ./server.mjs
`, {mode:0o755});
  await writeFile(join(out,'README.txt'),`Personal memory | Apple Silicon Mac\nDouble-click standalone.command, then open http://127.0.0.1:8791. Stop with Ctrl-C.\nLive views need a valid AWS session (use aws login). Backup status needs GitHub CLI (gh) signed in. Dependency audits require the source checkout.\nThis is a viewer, not a backup. No credentials or personal records are included.\n`);
  const files = {};
  for (const e of await readdir(out, {recursive:true,withFileTypes:true})) {
    if (!e.isFile()) continue;
    const path = join(e.parentPath,e.name);
    files[path.slice(out.length+1)] = createHash('sha256').update(await readFile(path)).digest('hex');
  }
  const {version} = JSON.parse(await readFile('package.json','utf8'));
  await writeFile(join(out,'manifest.json'),JSON.stringify({version,runtime,files},null,2)+'\n');
} catch (error) {
  await rm(out,{recursive:true,force:true});
  throw error;
}