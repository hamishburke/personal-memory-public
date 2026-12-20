import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { GetObjectCommand, paginateListObjectsV2, S3Client } from '@aws-sdk/client-s3';
import { day, ingest, report, type Days } from './site-metrics.ts';
import { discovery } from './discovery.ts';

const args = process.argv.slice(2);
const exportsOnly = args.includes('--exports-only');
const length = Number(args.find(a => a !== '--exports-only') ?? 28);
if (!Number.isInteger(length) || length < 1 || length > 365) throw new Error('Choose 1–365 days per period');
const days: Days = new Map();
const now = Date.now();
for (let i = length * 2; i > 0; i--) {
  days.set(new Date(now - i * 86400000).toISOString().slice(0, 10), day());
}

const visibility = discovery([...days.keys()]);
if (exportsOnly && !visibility) throw Error('Add a daily export under .data/discovery/ first. See site-infra/README.md.');
if (!exportsOnly) {
  const account = execFileSync('aws', ['sts', 'get-caller-identity', '--query', 'Account', '--output', 'text'],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
  if (!/^\d{12}$/.test(account)) throw new Error('Expected an AWS account number');
  const Bucket = 'platform-cloudfront-logs-' + account;
  const client = new S3Client({ region: 'ap-southeast-2' });
  const keys: string[] = [];
  for await (const page of paginateListObjectsV2({ client }, { Bucket, Prefix: 'personal-memory-site/' })) {
    for (const { Key } of page.Contents ?? []) {
      const date = Key?.match(/\.(\d{4}-\d\d-\d\d)-\d\d\.[^.]+\.gz$/)?.[1];
      if (Key && date && days.has(date)) keys.push(Key);
    }
  }
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (keys.length) {
      const Key = keys.pop()!;
      const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }));
      if (!Body) throw new Error('Empty CloudFront log response');
      ingest(days, gunzipSync(await Body.transformToByteArray()).toString());
    }
  }));
  if (![...days.values()].some(d => d.requests)) throw new Error('No website logs found in this period');
}
await mkdir('.data', { recursive: true });
const output = exportsOnly ? '.data/site-visibility.html' : '.data/site-analytics.html';
await writeFile(output, report(days, visibility, exportsOnly), { mode: 0o600 });
console.log('Open ' + output);
