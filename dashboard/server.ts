import { healthDays } from '../src/core/health-days.js';
import { SeriesStore } from '../src/storage/series.js';
import { S3BlobStore } from '../src/aws/s3-blob.js';
import http from 'node:http';
import { fromResponse } from '../src/aws/lambda-adapter.js';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { S3Client, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { LambdaClient, ListFunctionsCommand, GetFunctionConfigurationCommand } from '@aws-sdk/client-lambda';
import { CloudWatchClient, GetMetricStatisticsCommand } from '@aws-sdk/client-cloudwatch';
import {
  AthenaClient,
  StartQueryExecutionCommand,
  GetQueryExecutionCommand,
  GetQueryResultsCommand,
} from '@aws-sdk/client-athena';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { loadConfig } from '../src/local/config.js';
import { cappedResult, metricValue, withDeadline } from './collectors.js';

const exec = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
declare const PM_PACKAGED: boolean;
const packaged = typeof PM_PACKAGED !== 'undefined' && PM_PACKAGED;
const repoRoot = packaged ? here : join(here, '..');

// --- config (env-overridable so this can be deployed later with auth) --------
const config = loadConfig();
const HOST = process.env.PM_DASHBOARD_HOST ?? '127.0.0.1';
const PORT = Number(process.env.PM_DASHBOARD_PORT ?? 8791);
const TOKEN = process.env.PM_DASHBOARD_TOKEN ?? '';
const REGION = process.env.PM_REGION ?? config.region;
const STACK = process.env.PM_STACK ?? config.stackName;
const WORKGROUP = process.env.PM_WORKGROUP ?? 'personal-memory';
const GLUE_DB = process.env.PM_GLUE_DB ?? 'personal_memory';

const s3 = new S3Client({ region: REGION });
const lambda = new LambdaClient({ region: REGION });
const cw = new CloudWatchClient({ region: REGION });
const athena = new AthenaClient({ region: REGION });
const cfn = new CloudFormationClient({ region: REGION });

// --- stack outputs, cached 60s ---------------------------------------------
let _out: Record<string, string> | null = null;
let _outAt = 0;
async function stackOutputs(force = false): Promise<Record<string, string>> {
  if (!force && _out && Date.now() - _outAt < 60_000) return _out;
  const r = await cfn.send(new DescribeStacksCommand({ StackName: STACK }));
  const st = r.Stacks?.[0];
  const o: Record<string, string> = {};
  for (const x of st?.Outputs ?? []) if (x.OutputKey) o[x.OutputKey] = x.OutputValue ?? '';
  _out = o;
  _outAt = Date.now();
  return o;
}

// --- pm CLI (owner path: correct state machine, no reimplementation) --------
async function pm(args: string[], timeout = 20_000, input?: string): Promise<string> {
  const run = exec(packaged ? process.execPath : 'npm',
    packaged ? [join(here, 'cli.mjs'), ...args] : ['run', '--silent', 'pm', '--', ...args], {
    cwd: repoRoot,
    maxBuffer: 32 * 1024 * 1024,
    timeout,
  });
  // Keep private edits out of process arguments and command errors.
  if (input !== undefined) run.child.stdin?.end(input);
  return (await run).stdout;
}
// Coalesce the overview and list reads only while a request is in flight.
let listing: Promise<any[]> | undefined;
function factsList(timeout = 7500) {
  if (listing) return listing;
  const pending = readFacts(timeout).finally(() => { if (listing === pending) listing = undefined; });
  listing = pending;
  return pending;
}
async function readFacts(timeout: number): Promise<any[]> {
  const out = await pm(['facts', 'list', '--status', 'active,proposed,rejected,retracted,superseded', '--json', '--aws'], timeout);
  return JSON.parse(out);
}

// --- collectors ------------------------------------------------------------
async function lambdas() {
  const fns = [];
  let marker: string | undefined;
  do {
    const r = await lambda.send(new ListFunctionsCommand({ Marker: marker, MaxItems: 100 }));
    fns.push(...(r.Functions ?? []).filter(f => f.FunctionName?.includes(STACK)));
    marker = r.NextMarker;
  } while (marker);
  return Promise.all(fns.map(async (f) => {
    const state = f.State ?? await lambda.send(new GetFunctionConfigurationCommand({FunctionName: f.FunctionName}),
      {abortSignal: AbortSignal.timeout(2500)}).then(r => r.State).catch(() => undefined);
    return {
      name: f.FunctionName,
      runtime: f.Runtime,
      state,
      memory: f.MemorySize,
      timeout: f.Timeout,
      codeSize: f.CodeSize,
      lastModified: f.LastModified,
    };
  }));
}

async function lambdaMetrics(names: string[], hours = 24) {
  const end = new Date();
  const start = new Date(end.getTime() - hours * 3600_000);
  const out: Record<string, { invocations: number | null; errors: number | null; avgDuration: number | null }> = {};
  await Promise.all(
    names.map(async (name) => {
      const get = async (metric: string, stat: 'Sum' | 'Average'): Promise<number | null> => {
        const r = await cw.send(
          new GetMetricStatisticsCommand({
            Namespace: 'AWS/Lambda',
            MetricName: metric,
            Dimensions: [{ Name: 'FunctionName', Value: name }],
            StartTime: start,
            EndTime: end,
            Period: hours * 3600,
            Statistics: [stat],
          }),
        );
        return metricValue(r as { Datapoints?: Record<string, number>[] }, stat);
      };
      const result = await withDeadline(() => Promise.all([
        get('Invocations', 'Sum'),
        get('Errors', 'Sum'),
        get('Duration', 'Average'),
      ]), 5_000, `metrics:${name}`);
      const [inv, err, dur] = result.ok ? result.value : [null, null, null];
      out[name] = { invocations: inv, errors: err, avgDuration: dur === null ? null : Math.round(dur) };
    }),
  );
  return out;
}

async function bucketSummary(bucket?: string) {
  if (!bucket) return null;
  const prefixes: Record<string, { count: number; bytes: number }> = Object.create(null);
  const newest: { key: string; size: number; modified: string }[] = [];
  let token: string | undefined;
  let total = 0;
  let bytes = 0;
  let partial = false;
  do {
    const r = await s3.send(
      new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token, MaxKeys: 1000 }),
    );
    for (const o of r.Contents ?? []) {
      const key = o.Key ?? '';
      const size = o.Size ?? 0;
      const top = (key.includes('/') && key.split('/')[0]) || '(root)';
      const p = (prefixes[top] ??= { count: 0, bytes: 0 });
      p.count++;
      p.bytes += size;
      total++;
      bytes += size;
      if (o.LastModified)
        newest.push({ key, size, modified: o.LastModified.toISOString() });
    }
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
    if (total >= 50_000 && token) { partial = true; break; } // safety cap
  } while (token);
  newest.sort((a, b) => b.modified.localeCompare(a.modified));
  return cappedResult({ total, bytes, prefixes, newest: newest.slice(0, 30) }, partial);
}

async function athenaQuery(sql: string) {
  const started = await athena.send(
    new StartQueryExecutionCommand({
      QueryString: sql,
      WorkGroup: WORKGROUP,
      QueryExecutionContext: { Database: GLUE_DB },
    }),
  );
  const id = started.QueryExecutionId!;
  let state = 'QUEUED';
  let info: any = {};
  const deadline = Date.now() + 45_000;
  while (Date.now() < deadline) {
    const r = await athena.send(new GetQueryExecutionCommand({ QueryExecutionId: id }));
    info = r.QueryExecution ?? {};
    state = info.Status?.State ?? 'UNKNOWN';
    if (state === 'SUCCEEDED' || state === 'FAILED' || state === 'CANCELLED') break;
    await new Promise((res) => setTimeout(res, 700));
  }
  if (state !== 'SUCCEEDED') {
    return {
      ok: false,
      state,
      error: info.Status?.StateChangeReason ?? 'query did not finish',
      scannedBytes: info.Statistics?.DataScannedInBytes ?? 0,
    };
  }
  const columns: string[] = [];
  const rows: string[][] = [];
  let next: string | undefined;
  do {
    const r = await athena.send(
      new GetQueryResultsCommand({ QueryExecutionId: id, NextToken: next, MaxResults: 500 }),
    );
    const meta = r.ResultSet?.ResultSetMetadata?.ColumnInfo ?? [];
    if (!columns.length) for (const c of meta) columns.push(c.Label ?? c.Name ?? '');
    for (const row of r.ResultSet?.Rows ?? []) {
      rows.push((row.Data ?? []).map((d) => d.VarCharValue ?? ''));
    }
    next = r.NextToken;
    if (rows.length > 5000) break;
  } while (next);
  // Athena includes the header as the first row
  if (rows.length && columns.length && rows[0].length === columns.length) {
    // drop duplicate header if it matches
    const first = rows[0];
    if (first.every((v, i) => v === columns[i])) rows.shift();
  }
  return {
    ok: true,
    state,
    columns,
    rows: rows.slice(0, 5000),
    scannedBytes: info.Statistics?.DataScannedInBytes ?? 0,
    engineMs: info.Statistics?.EngineExecutionTimeInMillis ?? 0,
  };
}

function tokenSummary(): { label: string; scope: string }[] {
  if (hosted) return JSON.parse(process.env.PM_LABELS ?? '[]');
  // labels + scopes only; never the hashes
  try {
    const raw = readFileSync(join(repoRoot, 'deploy.config.json'), 'utf8');
    const d = JSON.parse(raw);
    const out: { label: string; scope: string }[] = [];
    for (const scope of ['mcpTokens', 'ingestTokens', 'ownerTokens'] as const) {
      const arr = d[scope];
      if (Array.isArray(arr))
        for (const t of arr) {
          const s = String(t);
          const label = s.includes(':') ? s.slice(0, s.indexOf(':')) : s;
          out.push({ label, scope: scope.replace('Tokens', '') });
        }
    }
    return out;
  } catch {
    return [];
  }
}

// --- schema for the query builder (cached 10 min) --------------------------
let _schema: any = null;
let _schemaAt = 0;
async function getSchema(force = false) {
  if (!force && _schema && Date.now() - _schemaAt < 600_000) return _schema;
  const metricsQ = await athenaQuery(
    'SELECT metric, source, count(*) AS n, min(day) AS mn, max(day) AS mx ' +
      'FROM health_metrics GROUP BY metric, source',
  );
  const workoutsQ = await athenaQuery(
    'SELECT name, source, count(*) AS n FROM health_workouts GROUP BY name, source ORDER BY n DESC',
  );
  if (!metricsQ.ok || !workoutsQ.ok) throw new Error(metricsQ.error || workoutsQ.error || 'Schema unavailable');
  const metrics = new Set<string>();
  const sources = new Set<string>();
  let minDay: string | null = null;
  let maxDay: string | null = null;
  for (const row of metricsQ.rows ?? []) {
    if (!row[0] || row[0].startsWith('pm_')) continue;
    metrics.add(row[0]);
    if (row[1]) sources.add(row[1]);
    if (row[3] && (!minDay || row[3] < minDay)) minDay = row[3];
    if (row[4] && (!maxDay || row[4] > maxDay)) maxDay = row[4];
  }
  const workouts = new Set<string>();
  for (const [name, source] of workoutsQ.rows ?? []) {
    if (name) workouts.add(name);
    if (source) sources.add(source);
  }
  _schema = {
    metrics: [...metrics].sort(),
    sources: [...sources].sort(),
    workouts: [...workouts].sort(),
    days: minDay && maxDay ? { min: minDay, max: maxDay } : null,
  };
  _schemaAt = Date.now();
  return _schema;
}

// --- security: npm audit + Dependabot alerts and PRs ------------------------
let _sec: any = null;
let _secAt = 0;
async function getSecurity(force = false) {
  if (!force && _sec && Date.now() - _secAt < 120_000) return _sec;

  // npm audit (always available; exits non-zero when vulns exist, stdout still JSON)
  let audit: any = {};
  try {
    const { stdout } = await exec('npm', ['audit', '--json'], { cwd: repoRoot, timeout: 9000, maxBuffer: 32 * 1024 * 1024 });
    audit = JSON.parse(stdout || '{}');
  } catch (e: any) {
    try {
      audit = JSON.parse(e.stdout || '{}');
    } catch {
      audit = {};
    }
  }
  const npmVulns = Object.entries(audit.vulnerabilities || {}).map(([name, v]: [string, any]) => ({
    name,
    severity: v.severity,
    range: v.range,
    via: (v.via || []).map((x: any) => (typeof x === 'string' ? x : x.title || x.name)),
    fixAvailable:
      v.fixAvailable === true
        ? 'yes'
        : v.fixAvailable
          ? `${v.fixAvailable.name}@${v.fixAvailable.version}`
          : 'no',
    url:
      (v.via || []).map((x: any) => (typeof x === 'object' ? x.url : null)).filter(Boolean)[0] || null,
  }));

  // Dependabot alerts
  let alerts: any[] = [];
  let dbEnabled = true;
  let dbError: string | null = null;
  try {
    if (!config.githubRepo) throw Error('No GitHub repo configured');
    const { stdout } = await exec(
      'gh',
      ['api', `repos/${config.githubRepo}/dependabot/alerts?state=open&per_page=100`, '--paginate', '--slurp'],
      { timeout: 7500, maxBuffer: 64 * 1024 * 1024 },
    );
    alerts = JSON.parse(stdout || '[]').flat().map((a: any) => ({
      number: a.number,
      severity: a.security_advisory?.severity,
      pkg: a.dependency?.package?.name,
      ecosystem: a.dependency?.package?.ecosystem,
      summary: a.security_advisory?.summary,
      url: a.html_url,
      fixedIn: a.security_vulnerability?.first_patched_version?.identifier || null,
      hasFix: !!a.security_vulnerability?.first_patched_version,
    }));
  } catch (e: any) {
    dbEnabled = false;
    dbError = config.githubRepo
      ? 'Check GitHub CLI access and repository permissions.'
      : 'Set githubRepo in deploy.config.json to see alerts.';
  }

  // Dependabot PRs, then link each alert to a PR that names its package
  let prs: any[] = [];
  let prsAvailable = true;
  try {
    if (!config.githubRepo) throw Error('No GitHub repo configured');
    const { stdout } = await exec(
      'gh',
      ['pr', 'list', '-R', config.githubRepo, '--state', 'open', '--search', 'author:app/dependabot', '--json', 'number,title,url'],
      { timeout: 7500, maxBuffer: 16 * 1024 * 1024 },
    );
    prs = JSON.parse(stdout || '[]');
  } catch {
    prsAvailable = false;
  }
  for (const a of alerts) {
    const pkg = (a.pkg || '').toLowerCase();
    const pr = pkg ? prs.find((p) => (p.title || '').toLowerCase().includes(pkg)) : null;
    a.pr = pr?.url || null;
    a.prNumber = pr?.number || null;
  }

  const count = dbEnabled ? alerts.length : npmVulns.length;
  _sec = {
    generatedAt: new Date().toISOString(),
    count,
    dependabot: { enabled: dbEnabled, error: dbError, alerts },
    prs, prsAvailable,
    npm: { vulnerabilities: npmVulns, summary: audit.metadata?.vulnerabilities ?? null },
  };
  _secAt = Date.now();
  return _sec;
}

// --- http plumbing ---------------------------------------------------------
function json(res: http.ServerResponse, code: number, body: unknown) {
  const s = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(s);
}

function authed(req: http.IncomingMessage): boolean {
  if (HOST === '127.0.0.1' || HOST === 'localhost') return true; // loopback = trusted
  if (!TOKEN) return false;
  const h = req.headers['authorization'] ?? '';
  if (h === `Bearer ${TOKEN}`) return true;
  const cookie = req.headers['cookie'] ?? '';
  return cookie.split(';').some((c: string) => c.trim() === `pm_dash=${TOKEN}`);
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const s = Buffer.concat(chunks).toString('utf8');
  return s ? JSON.parse(s) : {};
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:${PORT}`);
  try {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const page = await readFile(join(here, 'dist', 'index.html'), 'utf8');
      // One published build serves every time zone, so the page is told at run time.
      const zone = config.timeZone.replace(/[^\w/+-]/g, '');
      const html = page.replace('<head>', `<head><meta name="pm-time-zone" content="${zone}">`);
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }
    if (!url.pathname.startsWith('/api/')) {
      // Serve the built bundle. Resolve and then confirm the result is still inside
      // dist/ — a path like /../../etc/passwd otherwise escapes it (join() normalises).
      const distDir = resolve(here, 'dist');
      const assetPath = resolve(distDir, decodeURIComponent(url.pathname).replace(/^\/+/, ''));
      if (assetPath !== distDir && !assetPath.startsWith(distDir + sep)) {
        json(res, 404, { error: 'not found' });
        return;
      }
      try {
        const body = await readFile(assetPath);
        const ext = assetPath.split('.').pop() ?? '';
        const types: Record<string, string> = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', woff: 'font/woff', woff2: 'font/woff2', png: 'image/png' };
        res.writeHead(200, { 'content-type': types[ext] ?? 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable' });
        res.end(body);
      } catch { json(res, 404, { error: 'not found' }); }
      return;
    }
    if (!authed(req)) {
      json(res, 401, { error: 'Dashboard access expired or invalid. Restart the dashboard and refresh; if access is configured, check PM_DASHBOARD_TOKEN.' });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/summary') {
      const [outcome, fnOutcome, factsOutcome] = await Promise.all([
        withDeadline(() => stackOutputs(true), 5_000, 'outputs'),
        withDeadline(() => lambdas(), 5_000, 'lambdas'),
        withDeadline(() => factsList(7_500), 8_000, 'facts'),
      ]);
      const out = outcome.ok ? outcome.value : {};
      const fns = fnOutcome.ok ? fnOutcome.value : [];
      const facts = factsOutcome.ok ? factsOutcome.value : [];
      const metricOutcome = await withDeadline(() => lambdaMetrics(fns.map((f) => f.name!)), 6_000, 'metrics');
      const metrics: Awaited<ReturnType<typeof lambdaMetrics>> = metricOutcome.ok ? metricOutcome.value : {};
      const byStatus: Record<string, number> = {};
      const byCat: Record<string, number> = {};
      for (const f of facts) {
        byStatus[f.status] = (byStatus[f.status] ?? 0) + 1;
        if (f.status === 'active') byCat[f.category] = (byCat[f.category] ?? 0) + 1;
      }
      json(res, 200, {
        region: REGION,
        stack: STACK,
        outputs: out,
        tokens: tokenSummary(),
        lambdas: fns.map((f) => ({ ...f, ...(metrics[f.name!] ?? { invocations: null, errors: null, avgDuration: null }) })),
        availability: { outputs: outcome.ok, lambdas: fnOutcome.ok, metrics: fnOutcome.ok && metricOutcome.ok && Object.values(metrics).every(m => m.invocations !== null || m.errors !== null || m.avgDuration !== null), facts: factsOutcome.ok },
        facts: factsOutcome.ok ? { total: facts.length, byStatus, byCategory: byCat } : null,
        bucket: null,
        now: new Date().toISOString(),
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      const out = await stackOutputs();
      if (!out.BucketName) return json(res, 503, { error: 'Health records unavailable.' });
      json(res, 200, await healthDays(new SeriesStore(new S3BlobStore(s3, out.BucketName)), { now: Date.now(), zone: config.timeZone, days: 14 }));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/lambdas') {
      const fns = await lambdas();
      const metrics = await lambdaMetrics(fns.map((f) => f.name!));
      json(res, 200, fns.map((f) => ({ ...f, ...(metrics[f.name!] ?? { invocations: null, errors: null, avgDuration: null }) })));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/bucket') {
      const out = await stackOutputs();
      const b = await bucketSummary(out.BucketName);
      json(res, 200, b);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/facts') {
      const facts = await factsList();
      json(res, 200, facts);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/action') {
      const body = await readBody(req);
      const action = String(body.action ?? '');
      const id = String(body.id ?? '');
      if (!['approve', 'edit', 'reject', 'retract'].includes(action) || !id || id.startsWith('-')) {
        json(res, 400, { error: 'action must be approve|edit|reject|retract and id required' });
        return;
      }
      const args = ['facts', action === 'edit' ? 'edit-and-approve' : action, id];
      const input = action === 'edit' ? JSON.stringify({ statement: body.statement, value: body.value }) : undefined;
      if (body.reason) args.push(`--reason=${String(body.reason)}`);
      args.push('--aws');
      const out = await pm(args, 20_000, input);
      listing = undefined;
      json(res, 200, { ok: true, action, id, output: out.trim().split('\n').slice(-3).join('\n') });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/freshness') {
      const check = JSON.parse(await pm(['freshness', '--aws', '--json'], 25_000));
      const ok = check.stale.length === 0;
      json(res, 200, { ok, exitCode: ok ? 0 : 1, results: check.results, checked: check.checked, report: check.report });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/backup') {
      const repo = config.backupRepo;
      if (hosted) return json(res, 503, {error:'Use GitHub Releases to verify the latest snapshot.'});
      if (!repo) return json(res, 503, {error:'Set backupRepo in deploy.config.json to see backups.'});
      const gh = async (...args: string[]) => (await exec('gh', [...args, '-R', repo], {
        timeout: 8000, env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' }
      })).stdout.trim();
      const [release, gate, workflow] = await Promise.all([
        gh('release','view','--json','tagName,publishedAt,assets'), gh('variable','get','BACKUP_ENABLED'),
        exec('gh',['api',`repos/${repo}/actions/workflows/weekly.yml`,'--jq','.state'],{ timeout:8000 })
      ]);
      const { tagName, publishedAt, assets } = JSON.parse(release);
      const file = assets.find((item: {name:string}) => item.name === 'snapshot.tar.gpg');
      if (!/^snapshot-\d+-\d+$/.test(tagName) || !file?.size || !Number.isFinite(Date.parse(publishedAt))) {
        return json(res, 502, { error: 'Expected an encrypted snapshot in the latest release.' });
      }
      json(res, 200, { enabled: gate === 'true' && workflow.stdout.trim() === 'active',
        published: Date.parse(publishedAt), size: file.size, tag: tagName });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/schema') {
      json(res, 200, await getSchema(url.searchParams.get('force') === '1'));
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/security') {
      if (packaged) json(res, 503, { error: 'Dependency audits require the source checkout.' });
      else json(res, 200, await getSecurity(url.searchParams.get('force') === '1'));
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/athena') {
      const body = await readBody(req);
      const sql = String(body.sql ?? '').trim();
      if (!sql) {
        json(res, 400, { error: 'sql required' });
        return;
      }
      if (!/^\s*(select|with|show|describe)\b/i.test(sql)) {
        json(res, 400, { error: 'read-only console: only SELECT/WITH/SHOW/DESCRIBE' });
        return;
      }
      const r = await athenaQuery(sql);
      json(res, 200, r);
      return;
    }

    json(res, 404, { error: 'not found' });
  } catch (e: any) {
    json(res, 500, { error: 'Dashboard request failed. Refresh to retry; check local credentials and service availability if it continues.' });
  }
});

// In AWS this server is private to the execution environment. Only the access
// Lambda can invoke this handler. No forwarded Host, cookies or AWS credentials.
const hosted = process.env.PM_HOSTED === '1';
const ready = new Promise<number>((resolve, reject) => {
  server.once('error',reject);
  server.listen(hosted ? 0 : PORT, hosted ? '127.0.0.1' : HOST, () => {
    const address = server.address();
    if (!address || typeof address === 'string') return reject(new Error('No HTTP listener'));
    if (!hosted) console.log(`personal-memory dashboard on http://${HOST}:${PORT}  (region ${REGION}, stack ${STACK})`);
    resolve(address.port);
  });
});
export async function handler(event: {path:string;method:string;body?:string}) {
  if (!hosted || !/^\/(?:$|assets\/[\w.-]+$|api\/[a-z]+(?:\?force=1)?$)/.test(event.path) || !['GET','POST'].includes(event.method)) return { statusCode:404 };
  const response = await fetch(`http://127.0.0.1:${await ready}${event.path}`, {
    method:event.method, body:event.body, redirect:'error', headers:{'content-type':'application/json'}, signal:AbortSignal.timeout(26000),
  });
  return fromResponse(response);
}