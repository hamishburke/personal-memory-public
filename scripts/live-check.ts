/**
 * Checks the deployed stack end to end with real requests.
 *
 *   npm run live-check             read-only: auth, transport, tools, latency
 *   npm run live-check -- --write  also writes clearly labelled records:
 *                                  a pm_deploy_check health sample, a test
 *                                  fact (then rejected) and a tiny transcript.
 *
 * Reads tokens from ~/.config/personal-memory/tokens.json and URLs from the
 * stack outputs. Raw data is append-only, so --write records stay forever.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { pushTranscript } from '../hooks/push-transcript.mjs';
import { DynamoFactIndex } from '../src/aws/dynamo-fact-index.ts';
import { S3BlobStore } from '../src/aws/s3-blob.ts';
import { FactService } from '../src/core/fact-service.ts';
import { FactLog } from '../src/storage/fact-log.ts';
import { loadConfig } from '../src/local/config.ts';

const write = process.argv.includes('--write');
const cfg = loadConfig();
const tokens = JSON.parse(readFileSync(join(homedir(), '.config/personal-memory/tokens.json'), 'utf8')) as Record<string, string>;
// Which saved keys to check with. The defaults match the README; a store set up
// without Claude Code names its own, e.g. PM_LIVE_MCP_KEY=codex PM_LIVE_INGEST_KEY=android.
const mcpLabel = process.env.PM_LIVE_MCP_KEY || 'claude-code';
const ingestLabel = process.env.PM_LIVE_INGEST_KEY || 'claude-code-hook';
const mcpToken = tokens[`mcp:${mcpLabel}`];
const ingestToken = tokens[`ingest:${ingestLabel}`];
if (!mcpToken || !ingestToken) {
  const missing = [!mcpToken && `mcp:${mcpLabel}`, !ingestToken && `ingest:${ingestLabel}`].filter(Boolean).join(' and ');
  console.error(`No saved key named ${missing}. Set PM_LIVE_MCP_KEY and PM_LIVE_INGEST_KEY to the labels you used with "pm tokens new".`);
  process.exit(1);
}

const res = await new CloudFormationClient({ region: cfg.region }).send(new DescribeStacksCommand({ StackName: cfg.stackName }));
const out = Object.fromEntries((res.Stacks?.[0]?.Outputs ?? []).map((o) => [o.OutputKey, o.OutputValue])) as Record<string, string>;
const api = out.ApiUrl!;

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}
async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t = performance.now();
  const v = await fn();
  return [v, Math.round(performance.now() - t)];
}
const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
const initBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'live-check', version: '1' } } });

// ---- transport and auth -----------------------------------------------------
check('POST /mcp without a token is 401', (await fetch(`${api}/mcp`, { method: 'POST', headers, body: initBody })).status === 401);
check('ingest token is refused on /mcp', (await fetch(`${api}/mcp`, { method: 'POST', headers: { ...headers, authorization: `Bearer ${ingestToken}` }, body: initBody })).status === 401);
check('MCP token is refused on ingest', (await fetch(`${api}/ingest/apple-health`, { method: 'POST', headers: { authorization: `Bearer ${mcpToken}` }, body: '{}' })).status === 401);
const [getRes, getMs] = await timed(() => fetch(`${api}/mcp`, { headers: { authorization: `Bearer ${mcpToken}`, accept: 'text/event-stream' } }));
check('GET /mcp is 405, returned promptly', getRes.status === 405 && getMs < 10_000, `${getMs} ms`);
const [initRes, initMs] = await timed(() => fetch(`${api}/mcp`, { method: 'POST', headers: { ...headers, authorization: `Bearer ${mcpToken}` }, body: initBody }));
check('initialize returns one JSON body, no session id', initRes.status === 200 && /^application\/json/.test(initRes.headers.get('content-type') ?? '') && !initRes.headers.get('mcp-session-id'), `${initMs} ms`);

// ---- MCP client --------------------------------------------------------------
const client = new Client({ name: 'live-check', version: '1' });
const [, connectMs] = await timed(() => client.connect(new StreamableHTTPClientTransport(new URL(`${api}/mcp`), { requestInit: { headers: { authorization: `Bearer ${mcpToken}` } } })));
check('SDK client connects', true, `${connectMs} ms`);
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const [r, ms] = await timed(() => client.callTool({ name, arguments: args }));
  const text = (r.content as { text: string }[])[0]!.text;
  return { isError: r.isError === true, text, ms };
};
const [tools, listMs] = await timed(() => client.listTools());
check('tools/list returns 9 tools', tools.tools.length === 9, `${listMs} ms`);
for (const name of ['get_context', 'list_proposals', 'list_health_metrics', 'search_captures']) {
  const r = await call(name);
  check(`${name} (DynamoDB / S3 read)`, !r.isError, `${r.ms} ms`);
}

// Exercise ranked reads without logging any returned statements or IDs.
const retrieval = await call('search_memory', { query: 'cycling', limit: 1 });
const search = tools.tools.find(tool => tool.name === 'search_memory');
check('AWS fact retrieval', !!search?.inputSchema.properties?.keyword_only &&
  !retrieval.isError && Array.isArray(JSON.parse(retrieval.text)), `${retrieval.ms} ms`);

// A dry run stores nothing.
const [capture, captureMs] = await timed(() => fetch(`${api}/ingest/capture?dryRun=1`, { method: 'POST', headers: { authorization: `Bearer ${ingestToken}` }, body: JSON.stringify({ text: 'https://example.com/live-check' }) }));
const understood = (await capture.json()) as { dryRun?: boolean; rawKey?: string; capture?: { url?: string } };
check('capture dry run understands a link and stores nothing', capture.status === 200 && understood.dryRun === true && understood.rawKey === '' && understood.capture?.url === 'https://example.com/live-check', `${captureMs} ms`);

if (write) {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  // Health Auto Export date format, in UTC.
  const haeDate = `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())} +0000`;
  const payload = { data: { metrics: [{ name: 'pm_deploy_check', units: 'count', data: [{ date: haeDate, qty: 1, source: 'live-check' }] }], workouts: [] } };
  const [ing, ingMs] = await timed(() => fetch(`${api}/ingest/apple-health`, { method: 'POST', headers: { authorization: `Bearer ${tokens['ingest:iphone'] ?? ingestToken}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) }));
  const ingBody = (await ing.json()) as { metrics?: number; rawKey?: string; seriesKeys?: string[] };
  check('health ingest writes raw (KMS) and Parquet', ing.status === 200 && ingBody.metrics === 1 && ingBody.seriesKeys?.length === 1, `${ingMs} ms, ${ingBody.rawKey}`);
  const today = now.toISOString().slice(0, 10);
  const yesterday = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
  const day = await call('query_health', { metric: 'pm_deploy_check', from: yesterday, to: new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10) });
  const days = JSON.parse(day.text).days as { count: number }[];
  check('query_health reads the sample back', !day.isError && days.reduce((a, d) => a + d.count, 0) >= 1, `${day.ms} ms`);
  const raw = await call('query_health', { metric: 'pm_deploy_check', from: today, to: today, granularity: 'raw' });
  check('raw samples are refused in the cloud by default', raw.isError);

  const proposed = await call('propose_fact', { category: 'agent-history', statement: `Deploy check ${now.toISOString()}: safe to ignore.`, evidence: 'Written by scripts/live-check.ts', tags: ['deploy-check'] });
  const id = JSON.parse(proposed.text).id as string;
  check('propose_fact writes fact log (S3) and index (DynamoDB)', !proposed.isError && Boolean(id), `${proposed.ms} ms`);
  const blobs = new S3BlobStore(new S3Client({ region: cfg.region }), out.BucketName!);
  const facts = new FactService(new FactLog(blobs), new DynamoFactIndex(new DynamoDBClient({ region: cfg.region }), out.FactsTableName!));
  const [rejected] = await facts.reject(id, 'user', 'deploy check');
  check('owner rejects it with AWS credentials', rejected?.status === 'rejected');

  const file = join(tmpdir(), `pm-live-check-${Date.now()}.jsonl`);
  writeFileSync(file, `${JSON.stringify({ type: 'deploy-check', at: now.toISOString() })}\n`);
  const [pushed, pushMs] = await timed(() => pushTranscript({ url: api, token: ingestToken, harness: 'deploy-check', sessionId: `live-${Date.now()}`, file }));
  const stored = await blobs.get(pushed.key);
  check('transcript presigned PUT lands in S3', stored !== null && stored.length === pushed.bytes, `${pushMs} ms, ${pushed.key}`);
}

await client.close();
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
