import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildServer } from '../src/mcp/server.ts';
import { hybridSearch } from '../src/aws/hybrid-search.ts';
import { localDeps } from '../src/local/deps.ts';

// Synthetic fixtures only. Never load deployment config or the owner's local store.
const root = await mkdtemp(join(tmpdir(), 'memory-bench-'));
const deps = localDeps(root);
const clients: Client[] = [];
async function connect(label: string, hybrid = false) {
  const server = buildServer({ ...deps, rank: hybrid ? hybridSearch : undefined, timeZone: 'UTC', allowRawHealth: false }, label);
  const client = new Client({ name: label, version: '1' });
  clients.push(client);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  await client.connect(b);
  return async (name: string, args: Record<string, unknown>) => {
    const response = await client.callTool({ name, arguments: args });
    if (response.isError) throw Error('Benchmark tool failed: ' + name);
    return JSON.parse((response.content as {text:string}[])[0]!.text);
  };
}

try {
  const propose = await connect('writer');
  const read = await connect('reader');
  const aws = await connect('aws-reader', true);
  const rows = [
    ['rail','Include station names in rail itineraries.'],
    ['bike','Prefers bicycle journeys.'],
    ['food','Prefers lentils for dinner.'],
    ['house','Uses a standing desk at home.'],
    ['gym','Avoids early gym sessions.'],
    ['train','Takes the tram on weekdays.'],
    ['old','Requests window seats on flights.'],
    ['later','Uses a folding scooter.'],
    ['pending','Prefers paper maps.'],
    ['removed','Uses a purple backpack.'],
  ] as const;
  const names = new Map<string,string>();
  for (const [key, statement] of rows) {
    const { id } = await propose('propose_fact', {
      statement, category: 'preferences', evidence: 'Synthetic benchmark fixture',
      valid_from: key === 'later' ? '2031-01-01' : '2025-01-01',
      ...(key === 'old' ? { expires_at: '2026-01-01' } : {}),
    });
    names.set(id, key);
    if (key !== 'pending') await deps.facts.approve(id);
    if (key === 'removed') await deps.facts.retract(id);
  }
  const cases = [
    ['literal','station names','rail'], ['literal','bicycle','bike'], ['literal','lentils','food'],
    ['literal','tram','train'], ['inflection','station name','rail'], ['inflection','journey','bike'],
    ['synonym','meal','food'], ['synonym','house','house'], ['synonym','workout','gym'],
    ['paraphrase','cycling','bike'], ['paraphrase','public transport on workdays','train'],
    ['paraphrase','boarding location for trains','rail'],
    ['excluded','window seats',''], ['excluded','folding scooter',''], ['excluded','paper maps',''],
    ['excluded','purple backpack',''], ['unknown','surfboard',''], ['unknown','violin lessons',''],
  ] as const;
  const results = [];
  for (const [group, query, expected] of cases) {
    const hits = await read('search_memory', { query, as_of: '2026-06-01' });
    const actual = hits.map((h:{id:string}) => names.get(h.id) ?? 'unexpected').sort().join(',');
    const semantic = await aws('search_memory', { query, as_of: '2026-06-01' });
    const hybrid = semantic.map((h:{id:string}) => names.get(h.id) ?? 'unexpected').sort().join(',');
    results.push({group, query, expected, actual, hybrid, exact: actual === expected, awsExact: hybrid === expected});
  }
  console.table(results);
  if (results.some(r => !r.expected && (!r.exact || !r.awsExact))) throw Error('Unexpected result on negative control');
  if (results.filter(r => r.exact).length < 15) throw Error('Retrieval fell below the published baseline');
  if (results.some(r => !r.awsExact)) throw Error('AWS retrieval regression');
  const times = [];
  for (let i = 0; i < 105; i++) {
    const start = performance.now();
    await read('search_memory', { query: 'station names', as_of: '2026-06-01' });
    if (i >= 5) times.push(performance.now() - start);
  }
  times.sort((a,b) => a-b);
  console.log(JSON.stringify({exact: results.filter(r=>r.exact).length, awsExact: results.filter(r=>r.awsExact).length, cases:cases.length,
    p50ms:times[49]!.toFixed(2), p95ms:times[94]!.toFixed(2), node:process.version}));
} finally {
  await Promise.all(clients.map(client => client.close()));
  await rm(root, {recursive:true, force:true});
}
