import { build } from 'esbuild';
import { copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
  // The owner's dashboard. Build it without this checkout's own settings, which name private repositories.
  execFileSync(process.execPath,['node_modules/vite/bin/vite.js','build','--config','dashboard/vite.config.ts','--outDir',resolve(folder,'dashboard')],
    {stdio:'ignore',env:{...process.env,PM_CONFIG:resolve(out,'none.json')}});
  const dependencies = new Set(Object.keys(bundle.metafile.inputs)
    .map(path => path.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0]).filter(Boolean));
  for (const dir of ['svelte','@fontsource/schibsted-grotesk','ulid']) dependencies.add('node_modules/' + dir);
  if (!dependencies.size || manifest.version !== pkg.version) throw Error('Check bundled dependencies and version');
  const notices = [];
  for (const dir of [...dependencies].sort()) {
    const info = JSON.parse(await readFile(resolve(dir,'package.json'),'utf8'));
    const license = await readFile(resolve(dir,'LICENSE'),'utf8').catch(() => readFile(resolve(dir,'LICENSE.md'),'utf8'));
    notices.push(info.name + '@' + info.version + '\n' + license);
  }
  await writeFile(resolve(folder,'THIRD-PARTY-NOTICES.txt'),notices.join('\n\n'));
  await writeFile(resolve(folder,'package.json'),JSON.stringify({
    name:pkg.identifier,version:pkg.version,mcpName:manifest.name,description:manifest.description,
    license:'AGPL-3.0-only',homepage:manifest.websiteUrl,repository:{type:'git',url:manifest.repository.url+'.git'},
    engines:{node:'>=22'},bin:{'personal-memory-mcp':'server.mjs'},files:['server.mjs','dashboard','THIRD-PARTY-NOTICES.txt'],
    keywords:['mcp','mcp-server','personal-memory','local-first','model-context-protocol'],
  },null,2));
  await copyFile('LICENSE',resolve(folder,'LICENSE'));
  await copyFile('distribution/README.md',resolve(folder,'README.md'));
  await mkdir('dist',{recursive:true});
  const [tar] = JSON.parse(execFileSync('npm',['pack',folder,'--json','--pack-destination','dist','--ignore-scripts'], {encoding:'utf8'}));
  if (tar.files.map(f=>f.path).filter(path => !/^dashboard\/(index\.html|assets\/[\w-]+(\.[\w-]+)*\.(js|css|png|svg|woff2?))$/.test(path)).sort().join() !== 'LICENSE,README.md,THIRD-PARTY-NOTICES.txt,package.json,server.mjs') throw Error('Unexpected package contents');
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
  // The dashboard opens from the folder's own file, and the app is told about the file but never the key.
  const opener = await readFile(resolve(env.PM_DATA_DIR,'Open Personal Memory.html'),'utf8');
  const key = opener.match(/name="key" value="([^"]+)"/)?.[1], address = opener.match(/action="([^"]+)\/open"/)?.[1];
  if (!key || !address || JSON.stringify([client.getInstructions(),result,await client.listTools()]).includes(key)) throw Error('Check the opener and its key');
  if ((await fetch(address + '/api/facts')).status !== 401) throw Error('Dashboard must need the key');
  const session = (await fetch(address + '/open',{method:'POST',body:new URLSearchParams({key})})).headers.get('set-cookie')?.split(';')[0];
  const home = await (await fetch(address,{headers:{cookie:session}})).text();
  const script = home.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  if (!script || !(await fetch(address + script)).ok) throw Error('Dashboard files missing');

  // The desktop bundle is the same package in a zip, with a manifest that asks for the folder.
  await writeFile(resolve(folder,'manifest.json'),JSON.stringify({
    manifest_version:'0.3',name:'personal-memory',display_name:manifest.title,version:manifest.version,
    description:'One memory your AI apps share. They suggest facts, and you approve them in a dashboard on your computer.',
    author:{name:'hamishburke',url:'https://github.com/hamishburke'},license:'AGPL-3.0-only',homepage:manifest.websiteUrl,
    repository:{type:'git',url:manifest.repository.url},
    server:{type:'node',entry_point:'server.mjs',mcp_config:{command:'node',args:['${__dirname}/server.mjs'],env:{PM_DATA_DIR:'${user_config.store}',PM_CALLER:'desktop'}}},
    compatibility:{runtimes:{node:'>=22.0.0'}},
    user_config:{store:{type:'directory',title:'Private memory folder',required:true,
      description:'Choose a new, empty folder. Open “Open Personal Memory” inside it to approve suggestions. Records are kept for good, and connected apps can read shared notes and health readings.'}},
  },null,2));
  const bundlePath = resolve('dist','personal-memory-' + manifest.version + '.mcpb');
  await rm(bundlePath,{force:true});
  execFileSync('zip',['-X','-q','-r',bundlePath,'.'],{cwd:folder});
  console.log('Verified dist/' + tar.filename + ' and dist/personal-memory-' + manifest.version + '.mcpb with ' + tools.length + ' local tools.');
} finally {
  await client.close();
  await rm(out,{recursive:true,force:true});
}
