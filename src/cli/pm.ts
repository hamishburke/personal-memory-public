import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { json } from 'node:stream/consumers';
import { parseArgs } from 'node:util';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { sha256Hex } from '../core/auth.ts';
import { FactService } from '../core/fact-service.ts';
import { CATEGORIES, type Category, type Confidence, type Fact, type FactStatus, type Scope } from '../core/types.ts';
import { DynamoFactIndex } from '../aws/dynamo-fact-index.ts';
import { S3BlobStore } from '../aws/s3-blob.ts';
import { rebuildCaptures } from '../ingest/capture.ts';
import { rebuildHealthSeries } from '../ingest/health.ts';
import type { BlobStore } from '../storage/blob.ts';
import { CaptureStore } from '../storage/captures.ts';
import { FactLog } from '../storage/fact-log.ts';
import { RawStore } from '../storage/raw.ts';
import { SeriesStore } from '../storage/series.ts';
import { CONFIG_PATH, LOCAL_DATA_DIR, TOKENS_PATH, loadConfig, forgetSavedTokens, rotateSavedToken, saveConfig, saveToken } from '../local/config.ts';
import { localDeps } from '../local/deps.ts';
import { movePlan } from './move.ts';
import { checkFreshness, formatReport, selectChecks } from '../monitor/freshness.ts';

const HELP = `pm: owner tools for personal memory. Local folder by default; add --aws for the deployed stack.

  pm tokens new <label> --scope mcp|ingest|owner  Create a token (printed once; only its hash is kept)
                    [--save]                 Write it to ~/.config/personal-memory/tokens.json instead of printing it
  pm tokens rotate <label> --scope s [--save]  Add a new token beside the old one, so nothing stops working yet
  pm tokens revoke <label> --scope s [--old]   Remove every token with that label; --old keeps the newest
  pm tokens list
  pm outputs                                 Deployed URLs (needs a deployed stack)

  pm facts list [--status s] [--category c] [--json]  Default status: active
  pm facts pending [--json]                   Proposals waiting for you
  pm facts add <category> <statement> [--valid-from YYYY-MM-DD] [--expires YYYY-MM-DD]
                    [--confidence low|medium|high] [--fact-scope permanent|temporary|seasonal]
                    [--supersedes id] [--tags a,b]
  pm facts edit-and-approve <id>             Read JSON {statement, value?} from stdin
  pm facts approve|reject|retract <id> [--reason text]
  pm facts approve|reject --all [--category c] [--dry-run]   Every pending proposal, one by one
  pm facts rebuild                           Rebuild the fact index from the log
  pm facts export [--out file.jsonl]         The whole fact log as JSONL

  pm series rebuild                          Re-derive series and shared items from raw. Exits 1 on any failed object

  pm move-plan                               Settings for moving this store to the ready-made install file (changes nothing)

  pm freshness                               When each source last sent data; exits 1 if any is stale

Categories: ${CATEGORIES.join(', ')}`;

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    aws: { type: 'boolean' },
    scope: { type: 'string' },
    save: { type: 'boolean' },
    old: { type: 'boolean' },
    status: { type: 'string' },
    category: { type: 'string' },
    'valid-from': { type: 'string' },
    expires: { type: 'string' },
    confidence: { type: 'string' },
    'fact-scope': { type: 'string' },
    supersedes: { type: 'string' },
    tags: { type: 'string' },
    reason: { type: 'string' },
    out: { type: 'string' },
    all: { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});

async function stackOutputs(): Promise<Record<string, string>> {
  const cfg = loadConfig();
  const cfn = new CloudFormationClient({ region: cfg.region });
  const res = await cfn.send(new DescribeStacksCommand({ StackName: cfg.stackName }));
  const out: Record<string, string> = {};
  for (const o of res.Stacks?.[0]?.Outputs ?? []) if (o.OutputKey && o.OutputValue) out[o.OutputKey] = o.OutputValue;
  return out;
}

async function stores(): Promise<{ blobs: BlobStore; facts: FactService; raw: RawStore; series: SeriesStore; captures: CaptureStore }> {
  if (!flags.aws) return localDeps(LOCAL_DATA_DIR);
  const cfg = loadConfig();
  const out = await stackOutputs();
  if (!out.BucketName || !out.FactsTableName) throw new Error('Stack outputs BucketName/FactsTableName not found');
  const blobs = new S3BlobStore(new S3Client({ region: cfg.region }), out.BucketName);
  const facts = new FactService(new FactLog(blobs), new DynamoFactIndex(new DynamoDBClient({ region: cfg.region }), out.FactsTableName));
  return { blobs, facts, raw: new RawStore(blobs), series: new SeriesStore(blobs), captures: new CaptureStore(blobs) };
}

function show(facts: Fact[]): void {
  if (!facts.length) return console.log('(none)');
  for (const f of facts) {
    const bits = [
      f.status,
      f.category,
      f.assertedBy,
      f.validFrom && `from ${f.validFrom}`,
      f.expiresAt && `until ${f.expiresAt}`,
      f.confidence && f.confidence !== 'medium' && `confidence ${f.confidence}`,
      f.scope && f.scope !== 'permanent' && `scope ${f.scope}`,
      f.supersedes && `supersedes ${f.supersedes}`,
    ].filter(Boolean);
    const conflicts = f.conflicts?.length
      ? `\n    conflicts with: ${f.conflicts.map((c) => `${c.factId} (${c.statement})`).join('; ')}`
      : '';
    console.log(
      `${f.id}  ${f.statement}\n    ${bits.join(' · ')}${conflicts}${f.provenance.evidence ? `\n    evidence: ${f.provenance.evidence}` : ''}`,
    );
  }
}

function category(input: string | undefined): Category {
  if (!input || !(CATEGORIES as readonly string[]).includes(input)) throw new Error(`Category must be one of: ${CATEGORIES.join(', ')}`);
  return input as Category;
}

async function main(): Promise<void> {
  const [group, cmd, ...rest] = positionals;
  if (flags.help || !group) return console.log(HELP);

  if (group === 'tokens') {
    const cfg = loadConfig();
    if (cmd === 'list') {
      for (const [scope, list] of [['mcp', cfg.mcpTokens], ['ingest', cfg.ingestTokens], ['owner', cfg.ownerTokens]] as const) {
        for (const e of list) console.log(`${scope}\t${e.slice(0, e.lastIndexOf(':'))}`);
      }
      return;
    }
    if (cmd === 'new' || cmd === 'rotate' || cmd === 'revoke') {
      const label = rest[0];
      if (!label || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(label)) throw new Error('Label: lowercase letters, digits, . _ - (e.g. claude-code, iphone)');
      if (flags.scope !== 'mcp' && flags.scope !== 'ingest' && flags.scope !== 'owner') throw new Error('--scope mcp|ingest|owner');
      const scope = flags.scope;
      const field = `${scope}Tokens` as const;
      const mine = cfg[field].filter((e) => e.slice(0, e.lastIndexOf(':')) === label);
      if (cmd !== 'new' && !mine.length) throw new Error(`No ${scope} token is labelled "${label}". See pm tokens list. Nothing changed.`);
      if (cmd === 'revoke') {
        const keep = flags.old ? mine.at(-1) : undefined;
        if (flags.old && mine.length < 2) throw new Error(`"${label}" has only one ${scope} token, so there is no old one. Nothing changed.`);
        cfg[field] = cfg[field].filter((e) => !mine.includes(e) || e === keep);
        saveConfig(cfg);
        const key = `${scope}:${label}`;
        forgetSavedTokens(keep ? [`${key}:previous`] : [key, `${key}:previous`]);
        console.log(`Removed ${mine.length - (keep ? 1 : 0)} ${scope} token(s) for "${label}".`);
        return console.log('The cloud stack still accepts them until you redeploy (npm run deploy).');
      }
      if (cmd === 'rotate' && mine.length > 1) throw new Error(`"${label}" is already part-way through a rotation. Finish it with pm tokens revoke ${label} --scope ${scope} --old. Nothing changed.`);
      const token = `pm_${flags.scope}_${randomBytes(32).toString('base64url')}`;
      const list = flags.scope === 'mcp' ? cfg.mcpTokens : flags.scope === 'ingest' ? cfg.ingestTokens : cfg.ownerTokens;
      if (flags.save) (cmd === 'rotate' ? rotateSavedToken : saveToken)(`${flags.scope}:${label}`, token);
      list.push(`${label}:${sha256Hex(token)}`);
      saveConfig(cfg);
      if (flags.save) console.log(`Token for "${label}" (${flags.scope}) saved to ${TOKENS_PATH}.`);
      else console.log(`Token for "${label}" (${flags.scope}). Shown once; store it in your password manager:\n\n  ${token}\n`);
      console.log(`Hash saved to ${CONFIG_PATH}. Redeploy (npm run deploy) for the cloud stack to accept it.`);
      if (cmd === 'rotate') console.log(`The old token still works. Once the device uses the new one: pm tokens revoke ${label} --scope ${scope} --old, then redeploy.`);
      return;
    }
  }

  if (group === 'outputs') {
    const out = await stackOutputs();
    return console.log(JSON.stringify(out, null, 2));
  }

  if (group === 'facts') {
    const { facts, blobs } = await stores();
    switch (cmd) {
      case 'list': {
        const statuses = (flags.status ?? 'active').split(',') as FactStatus[];
        const listed = await facts.list({ refreshWarnings: statuses?.includes('proposed'), statuses, categories: flags.category ? [category(flags.category)] : undefined });
        if (flags.json) return console.log(JSON.stringify(listed, null, 2));
        return show(listed);
      }
      case 'pending': {
        const pending = await facts.list({ statuses: ['proposed'], refreshWarnings: true });
        if (flags.json) return console.log(JSON.stringify(pending, null, 2));
        return show(pending);
      }
      case 'add': {
        const statement = rest.slice(1).join(' ');
        const fact = await facts.assert({
          category: category(rest[0]),
          statement,
          validFrom: flags['valid-from'],
          expiresAt: flags.expires,
          confidence: flags.confidence as Confidence | undefined,
          scope: flags['fact-scope'] as Scope | undefined,
          supersedes: flags.supersedes,
          tags: flags.tags?.split(','),
          source: 'cli',
        });
        return show([fact]);
      }
      case 'edit-and-approve': {
        const id = rest[0];
        if (!id || flags.all || flags['dry-run']) throw new Error('pm facts edit-and-approve <id>');
        const edit = await json(process.stdin) as { statement?: unknown; value?: unknown } | null;
        if (typeof edit?.statement !== 'string' || (edit.value !== undefined && typeof edit.value !== 'string')) {
          throw new Error('Expected a statement and optional structured value.');
        }
        await facts.editAndApprove(id, { statement: edit.statement, value: edit.value });
        return console.log(`Approved ${id}`);
      }
      case 'approve':
      case 'reject':
      case 'retract': {
        if (flags.all) {
          if (cmd === 'retract') throw new Error('pm facts retract --all is not supported: retract one fact at a time');
          const pending = await facts.list({ statuses: ['proposed'], categories: flags.category ? [category(flags.category)] : undefined });
          if (!pending.length) return console.log('(nothing pending)');
          if (flags['dry-run']) {
            for (const f of pending) console.log(`${f.id}  ${f.statement}`);
            return console.log(`Would ${cmd} ${pending.length} proposal(s).`);
          }
          let n = 0;
          for (const f of pending) {
            try {
              await facts[cmd](f.id, 'user', flags.reason);
              console.log(`${cmd}d ${f.id}  ${f.statement}`);
              n++;
            } catch (err) {
              console.error(`skipped ${f.id}: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
          return console.log(`${n} proposal(s) ${cmd}d.`);
        }
        const id = rest[0];
        if (!id) throw new Error(`pm facts ${cmd} <id> | --all`);
        return show(await facts[cmd](id, 'user', flags.reason));
      }
      case 'rebuild': {
        const res = await facts.rebuild();
        console.log(`Replayed ${res.events} events into ${res.facts} facts.`);
        for (const s of res.skipped) console.log(`  skipped ${s.eventId}: ${s.error}`);
        return;
      }
      case 'export': {
        const out = flags.out ? createWriteStream(flags.out) : process.stdout;
        let n = 0;
        for await (const e of new FactLog(blobs).events()) {
          out.write(`${JSON.stringify(e)}\n`);
          n++;
        }
        if (flags.out) {
          await new Promise<void>((r) => (out as ReturnType<typeof createWriteStream>).end(r));
          console.error(`Wrote ${n} events to ${flags.out}`);
        }
        return;
      }
    }
  }

  if (group === 'series' && cmd === 'rebuild') {
    const s = await stores();
    const res = await rebuildHealthSeries({ raw: s.raw, series: s.series, blobs: s.blobs });
    console.log(`Re-derived ${res.rows} rows from ${res.files} raw payloads; removed ${res.removed.length} stale series files.`);
    const shared = await rebuildCaptures(s);
    console.log(`Re-derived ${shared.files} shared items; removed ${shared.removed.length} stale ones.`);
    const failures = [...res.failed, ...shared.failed];
    for (const f of failures) console.log(`  failed ${f}`);
    if (failures.length) process.exitCode = 1;
    return;
  }

  if (group === 'move-plan') {
    const cfg = loadConfig();
    const { parameters, warnings } = movePlan(cfg);
    console.log(`Nothing has been changed. For the stack ${cfg.stackName} in ${cfg.region}, follow "Move an existing store" in docs/install-file.md with these values:\n`);
    for (const [name, value] of Object.entries(parameters)) console.log(`${name}: ${value || '(leave empty)'}`);
    for (const w of warnings) console.log(`\nBefore you decide: ${w}`);
    return;
  }

  if (group === 'freshness') {
    const s = await stores();
    const report = await checkFreshness(
      { blobs: s.blobs, series: s.series, facts: s.facts },
      {
        timeZone: loadConfig().timeZone,
        checks: selectChecks(loadConfig().freshnessChecks),
        reviewUrl: flags.aws ? (await stackOutputs()).ReviewUrl : undefined,
      },
    );
    if (flags.json) return console.log(JSON.stringify({ ...report, checked: Date.now(), report: formatReport(report).body }));
    console.log(formatReport(report).body);
    if (report.stale.length) process.exitCode = 1;
    return;
  }

  console.log(HELP);
  process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
