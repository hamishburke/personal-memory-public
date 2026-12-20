import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

process.chdir(resolve(import.meta.dirname, '..'));
const manifest = JSON.parse(await readFile('distribution/server.json','utf8'));
const pkg = manifest.packages[0];
const out = await mkdtemp(resolve(tmpdir(), 'pm-distribution-'));
const client = new Client({name:'package-check',version:'1'});
try {
  const folder = resolve(out,'package');
  await mkdir(folder);
  await build({ entryPoints:['distribution/entry.ts'], outfile:resolve(folder,'server.mjs'),
    platform:'node', target:'node22', bundle:true, format:'esm', legalComments:'eof',
    banner:{js:"#!/usr/bin/env node\nimport {createRequire as pmRequire} from 'node:module'; const require=pmRequire(import.meta.url);"} });
  await writeFile(resolve(folder,'package.json'),JSON.stringify({
    name:pkg.identifier,version:pkg.version,mcpName:manifest.name,description:manifest.description,
    license:'AGPL-3.0-only',homepage:manifest.websiteUrl,repository:{type:'git',url:manifest.repository.url+'.git'},
    engines:{node:'>=22'},bin:{'personal-memory-mcp':'server.mjs'},files:['server.mjs'],
  },null,2));
  await copyFile('LICENSE',resolve(folder,'LICENSE'));
  await copyFile('distribution/README.md',resolve(folder,'README.md'));
  await mkdir('dist',{recursive:true});
  const [tar] = JSON.parse(execFileSync('npm',['pack',folder,'--json','--pack-destination','dist','--ignore-scripts'], {encoding:'utf8'}));
  if (tar.files.map(f=>f.path).sort().join() !== 'LICENSE,README.md,package.json,server.mjs') throw Error('Unexpected package contents');
  await mkdir(resolve(out,'check'));
  execFileSync('tar',['-xzf',resolve('dist',tar.filename),'-C',resolve(out,'check')]);
  const transport = new StdioClientTransport({ command:process.execPath, args:[resolve(out,'check/package/server.mjs')],
    env:{PM_DATA_DIR:resolve(out,'sample')} });
  await client.connect(transport);
  const tools = (await client.listTools()).tools.map(t=>t.name);
  if (!tools.includes('propose_fact') || tools.some(name=>/approve|retract|assert/.test(name))) throw Error('Unexpected tool surface');
  const result = await client.callTool({name:'get_context',arguments:{}});
  if (result.isError) throw Error('Context read failed');
  console.log('Verified dist/' + tar.filename + ' with ' + tools.length + ' local tools.');
} finally {
  await client.close();
  await rm(out,{recursive:true,force:true});
}
