import { build } from 'esbuild';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { tmpdir } from 'node:os';

process.chdir(resolve(import.meta.dirname, '..'));
const manifest = JSON.parse(await readFile('distribution/server.json','utf8'));
const pkg = manifest.packages[0];
const out = await mkdtemp(resolve(tmpdir(), 'pm-distribution-'));
const client = new Client({name:'package-check',version:'1'});
try {
  const folder = resolve(out,'package');
  await mkdir(folder);
  const bundle = await build({ metafile:true, define:{PM_PACKAGED:"true"}, entryPoints:['distribution/entry.ts'], outfile:resolve(folder,'server.mjs'),
    platform:'node', target:'node22', bundle:true, format:'esm', legalComments:'eof',
    banner:{js:"#!/usr/bin/env node\nimport {createRequire as pmRequire} from 'node:module'; const require=pmRequire(import.meta.url);"} });
  const dependencies = new Set(Object.keys(bundle.metafile.inputs)
    .map(path => path.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]).filter(Boolean));
  if (!dependencies.size || manifest.version !== pkg.version) throw Error('Check bundled dependencies and version');
  const notices = [];
  for (const dir of [...dependencies].sort()) {
    const info = JSON.parse(await readFile(resolve(dir,'package.json'),'utf8'));
    const license = await readFile(resolve(dir,'LICENSE'),'utf8');
    notices.push(info.name + '@' + info.version + '\n' + license);
  }
  await writeFile(resolve(folder,'THIRD-PARTY-NOTICES.txt'),notices.join('\n\n'));
  await writeFile(resolve(folder,'package.json'),JSON.stringify({
    name:pkg.identifier,version:pkg.version,mcpName:manifest.name,description:manifest.description,
    license:'AGPL-3.0-only',homepage:manifest.websiteUrl,repository:{type:'git',url:manifest.repository.url+'.git'},
    engines:{node:'>=22'},bin:{'personal-memory-mcp':'server.mjs'},files:['server.mjs','THIRD-PARTY-NOTICES.txt'],
    keywords:['mcp','mcp-server','personal-memory','local-first','model-context-protocol'],
  },null,2));
  await copyFile('LICENSE',resolve(folder,'LICENSE'));
  await copyFile('distribution/README.md',resolve(folder,'README.md'));
  await mkdir('dist',{recursive:true});
  const [tar] = JSON.parse(execFileSync('npm',['pack',folder,'--json','--pack-destination','dist','--ignore-scripts'], {encoding:'utf8'}));
  if (tar.files.map(f=>f.path).sort().join() !== 'LICENSE,README.md,THIRD-PARTY-NOTICES.txt,package.json,server.mjs') throw Error('Unexpected package contents');
  await mkdir(resolve(out,'check'));
  execFileSync('tar',['-xzf',resolve('dist',tar.filename),'-C',resolve(out,'check')]);
  const entry = resolve(out,'check/package/server.mjs');
  const env = { PM_DATA_DIR: resolve(out,'sample') };
  await mkdir(env.PM_DATA_DIR);
  const output = execFileSync(process.execPath,[entry,'demo'],{encoding:'utf8',env});
  if (!output.includes('original fact ID') || !output.includes('retracts')) throw Error('Incomplete demo');
  if ((await readdir(env.PM_DATA_DIR)).length) throw Error('Demo touched configured store');
  const piped = spawnSync(process.execPath,[entry,'review'],{encoding:'utf8',env,input:'a\nyes\n'});
  if (piped.status !== 2 || !piped.stderr.includes('interactive terminal')) throw Error('Piped review must fail closed');
  const transport = new StdioClientTransport({ command:process.execPath, args:[entry], env });
  await client.connect(transport);
  const tools = (await client.listTools()).tools.map(t=>t.name);
  if (!tools.includes('propose_fact') || tools.some(name=>/approve|retract|assert|reject|review/.test(name))) throw Error('Unexpected tool surface');
  const result = await client.callTool({name:'get_context',arguments:{}});
  if (result.isError) throw Error('Context read failed');
  console.log('Verified dist/' + tar.filename + ' with ' + tools.length + ' local tools.');
} finally {
  await client.close();
  await rm(out,{recursive:true,force:true});
}
