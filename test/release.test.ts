import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { PersonalMemoryStack } from '../infra/stack.ts';
import { sha256Hex } from '../src/core/auth.ts';
import { DEFAULTS } from '../src/local/config.ts';

type Statement = { Action: string | string[]; Resource: unknown; Effect: string };
let t: Template;
let json: string;
beforeAll(() => {
  const { context } = JSON.parse(readFileSync(new URL('../cdk.json', import.meta.url), 'utf8'));
  const files = { mcp: 'a'.repeat(64), ingest: 'b'.repeat(64), review: 'c'.repeat(64), freshness: 'd'.repeat(64), dashboard: 'e'.repeat(64), google: 'f'.repeat(64) };
  const stack = new PersonalMemoryStack(new cdk.App({ context }), 'Release', DEFAULTS, { synthesizer: new cdk.BootstraplessSynthesizer() }, { version: '1.2.3', baseUrl: 'https://example.com/v1.2.3', files });
  t = Template.fromStack(stack);
  json = JSON.stringify(t.toJSON());
});
const functions = () => Object.entries(t.findResources('AWS::Lambda::Function'));
const policyOf = (id: string): Statement[] =>
  Object.values(t.findResources('AWS::IAM::Policy'))
    .filter((p) => JSON.stringify(p.Properties.Roles).includes(id))
    .flatMap((p) => p.Properties.PolicyDocument.Statement as Statement[]);

describe('ready-made template', () => {
  it('needs no CDK bootstrap and names no region or account', () => {
    expect(json).not.toContain('BootstrapVersion');
    expect(json).not.toContain('cdk-hnb659fds');
    expect(json).not.toMatch(/(us|eu|ap)-(north|south|east|west)[a-z]*-\d/);
  });

  it('takes every function from the checked release, and its tokens from the installer', () => {
    const shipped = functions().filter(([, f]) => f.Properties.Code.S3Key);
    expect(shipped).toHaveLength(6);
    for (const [, f] of shipped) expect(JSON.stringify(f.Properties.Code.S3Key)).toContain('Fn::GetAtt');
    const owner = shipped.filter(([, f]) => f.Properties.Environment.Variables.PM_OWNER_TOKENS);
    expect(owner).toHaveLength(1);
    expect(owner[0]![1].Properties.Environment.Variables.PM_OWNER_TOKENS['Fn::GetAtt'][1]).toBe('owner');
  });

  it('lets no other account in: every role is for an AWS service', () => {
    for (const role of Object.values(t.findResources('AWS::IAM::Role'))) {
      for (const st of role.Properties.AssumeRolePolicyDocument.Statement) expect(Object.keys(st.Principal)).toEqual(['Service']);
    }
  });

  it('the installer can write code and manage its own tokens, and cannot reach records', () => {
    const statements = policyOf('Installer');
    expect(statements.flatMap((s) => [s.Action].flat()).sort()).toEqual(['budgets:ModifyBudget', 's3:PutObject', 'ssm:DeleteParameter', 'ssm:GetParameter', 'ssm:PutParameter']);
    const resources = JSON.stringify(statements.map((s) => s.Resource));
    expect(resources).toContain('personal-memory/');
    expect(resources).not.toMatch(/"Data[0-9A-F]{8}"|Facts|DataKey/);
  });

  it('only the installer can read the tokens', () => {
    for (const p of Object.values(t.findResources('AWS::IAM::Policy'))) {
      if (!JSON.stringify(p.Properties.Roles).includes('Installer')) expect(JSON.stringify(p)).not.toContain('ssm:');
    }
  });

  it('needs only a time zone, and outputs no token', () => {
    const parameters = t.toJSON().Parameters as Record<string, { Default?: unknown }>;
    expect(Object.keys(parameters).filter((p) => parameters[p]!.Default === undefined)).toEqual(['TimeZone']);
    expect(JSON.stringify(t.toJSON().Outputs)).not.toMatch(/"(mcp|ingest|owner)"/);
  });

  it('keeps the data if the stack is deleted', () => {
    for (const type of ['AWS::S3::Bucket', 'AWS::KMS::Key', 'AWS::DynamoDB::GlobalTable']) {
      for (const r of Object.values(t.findResources(type))) expect(r.DeletionPolicy).toBe('Retain');
    }
  });

  it('encrypts facts with the same key as the bucket', () => {
    const [table] = Object.values(t.findResources('AWS::DynamoDB::GlobalTable'));
    const [key] = Object.keys(t.findResources('AWS::KMS::Key'));
    expect(table!.Properties.SSESpecification).toEqual({ SSEEnabled: true, SSEType: 'KMS' });
    expect(table!.Properties.Replicas[0].SSESpecification.KMSMasterKeyId['Fn::GetAtt'][0]).toBe(key);
  });

  it('the installer works as shipped: downloads, checks, stores and answers CloudFormation', async () => {
    const inline = functions().map(([, f]) => f.Properties.Code.ZipFile).find((z) => typeof z === 'string' && z.includes('ResponseURL')) as string;
    const answers: { type: string | undefined; body: { Status: string; Reason?: string; Data: Record<string, string> } }[] = [];
    const server = createServer((req, res) => {
      if (req.method === 'GET') return void res.end('the code');
      let body = '';
      req.on('data', (d) => (body += d)).on('end', () => {
        answers.push({ type: req.headers['content-type'], body: JSON.parse(body) });
        res.end();
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const stored: { Key: string }[] = [];
      class Command { constructor(public input: { Key: string }) {} }
      const s3 = { S3Client: class { async send(c: Command) { stored.push(c.input); } }, PutObjectCommand: Command };
      const ssm = { SSMClient: class {}, GetParameterCommand: Command, PutParameterCommand: Command, DeleteParameterCommand: Command };
      const real = createRequire(import.meta.url);
      const mod = { exports: {} as { handler: (e: object, c: object) => Promise<void> } };
      new Function('require', 'module', 'exports', inline)((id: string) => (id.endsWith('client-budgets') ? { BudgetsClient: class {} } : id.endsWith('client-s3') ? s3 : id.endsWith('client-ssm') ? ssm : real(id)), mod, mod.exports);
      const event = (hash: string) => ({
        RequestType: 'Create', ResponseURL: `${base}/answer`, StackId: 's', RequestId: 'r', LogicalResourceId: 'Release',
        ResourceProperties: { Kind: 'release', Version: '1', BaseUrl: base, Files: { mcp: hash } },
      });
      await mod.exports.handler(event(sha256Hex('the code')), { logStreamName: 'log' });
      await mod.exports.handler(event(sha256Hex('tampered')), { logStreamName: 'log' });
      expect(answers.map((a) => a.body.Status)).toEqual(['SUCCESS', 'FAILED']);
      expect(answers[0]!.body.Data.mcp).toBe(stored[0]!.Key);
      expect(answers[0]!.type || '').toBe(''); // CloudFormation's signed URL refuses any other type
      expect(answers[1]!.body.Reason).toContain('does not match');
      expect(stored).toHaveLength(1);
    } finally {
      server.close();
    }
  });

  it('leaves out everything for Google unless an owner address is given', () => {
    const { Resources, Outputs } = t.toJSON() as Record<string, Record<string, { Type: string; Condition?: string; DependsOn?: string[]; Properties?: unknown }>>;
    const optional = Object.keys(Resources!).filter((k) => Resources![k]!.Condition === 'HasGoogle');
    expect(Object.keys(Resources!).filter((k) => /Hosted|Google|^Web|Dashboard/.test(k) && !optional.includes(k))).toEqual([]);
    expect(optional.filter((k) => Resources![k]!.Type === 'AWS::ApiGatewayV2::Api')).toHaveLength(1);
    // Anything always present may mention an optional resource only inside Fn::If.
    const mentions = (v: unknown): string[] =>
      Array.isArray(v) ? v.flatMap(mentions)
      : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => (k === 'Fn::If' ? [] : k === 'Ref' ? [x as string] : k === 'Fn::GetAtt' ? [(x as string[])[0]!] : mentions(x)))
      : [];
    for (const [k, r] of Object.entries(Resources!)) {
      if (r.Condition === 'HasGoogle') continue;
      expect([k, ...mentions(r.Properties), ...[r.DependsOn ?? []].flat()].filter((m) => optional.includes(m))).toEqual([]);
    }
    for (const k of ['WebOrigin', 'HostedMcpUrl', 'WebSessionTable']) expect(Outputs![k]!.Condition).toBe('HasGoogle');
  });

  it('reviews on the dashboard with Google sign-in, and on the token page only without it', () => {
    const { Resources, Outputs } = t.toJSON() as Record<string, Record<string, { Type: string; Condition?: string; Properties?: { Environment?: { Variables?: Record<string, unknown> } }; Value?: unknown }>>;
    const review = Object.keys(Resources!).filter((k) => /^Review/.test(k));
    expect(review.filter((k) => Resources![k]!.Type === 'AWS::ApiGatewayV2::Api')).toEqual([expect.stringMatching(/^ReviewApi/)]);
    for (const k of review) expect(Resources![k]!.Condition).toBe('NoGoogle');
    const freshness = Object.values(Resources!).find((r) => r.Properties?.Environment?.Variables?.PM_ALERT_TOPIC)!;
    const link = freshness.Properties!.Environment!.Variables!.PM_REVIEW_URL as { 'Fn::If': [string, unknown, unknown] };
    expect(link['Fn::If'][0]).toBe('HasGoogle');
    expect(JSON.stringify(link['Fn::If'][1])).toMatch(/WebApi.*\/#overview/);
    expect(JSON.stringify(link['Fn::If'][2])).toContain('ReviewApi');
    expect(Outputs!.ReviewUrl!.Value).toEqual(link);
  });

  it('can take over a store made by npm run deploy: every resource keeps its id, and the data resources are identical', () => {
    const { context } = JSON.parse(readFileSync(new URL('../cdk.json', import.meta.url), 'utf8'));
    const deployed = Template.fromStack(
      new PersonalMemoryStack(new cdk.App({ context }), 'Release', { ...DEFAULTS, stackName: 'Release', webOwner: 'owner@example.com', alertEmail: 'owner@example.com' }, { env: { account: '111111111111', region: 'ap-southeast-6' } }),
    ).toJSON().Resources as Record<string, { Type: string; Properties: unknown; DeletionPolicy?: string }>;
    const released = t.toJSON().Resources as typeof deployed;
    const pseudo: Record<string, string> = { 'AWS::Region': 'ap-southeast-6', 'AWS::AccountId': '111111111111', 'AWS::Partition': 'aws', 'AWS::StackName': 'Release', 'AWS::URLSuffix': 'amazonaws.com', TimeZone: 'Pacific/Auckland' };
    const settle = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(settle);
      if (!v || typeof v !== 'object') return v;
      const o = v as Record<string, unknown>;
      if (typeof o.Ref === 'string' && pseudo[o.Ref]) return pseudo[o.Ref];
      if (o['Fn::Join']) {
        const parts = (settle((o['Fn::Join'] as [string, unknown[]])[1]) as unknown[]).reduce<unknown[]>((all, p) => {
          if (typeof p === 'string' && typeof all.at(-1) === 'string') all.push((all.pop() as string) + p);
          else all.push(p);
          return all;
        }, []);
        return parts.length === 1 ? parts[0] : { 'Fn::Join': ['', parts] };
      }
      return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, settle(x)]));
    };
    const missing = Object.keys(deployed).filter((k) => !released[k]);
    // The alert email is the one thing that has to be added again, which the guide covers.
    expect(missing.map((k) => deployed[k]!.Type).filter((type) => type !== 'AWS::CDK::Metadata')).toEqual(['AWS::SNS::Subscription']);
    const changed = new Set<string>();
    for (const [k, r] of Object.entries(deployed)) {
      if (!released[k]) continue;
      expect(released[k]!.Type).toBe(r.Type);
      expect(released[k]!.DeletionPolicy).toBe(r.DeletionPolicy);
      if (JSON.stringify(settle(r.Properties)) !== JSON.stringify(settle(released[k]!.Properties))) changed.add(r.Type);
    }
    // Only code, settings and where a grant is written may differ; none of these replaces a resource.
    expect([...changed].sort()).toEqual(['AWS::IAM::Policy', 'AWS::Lambda::Function']);

    // Each role may do exactly what it could before.
    const grants = (resources: typeof deployed) => {
      const byRole: Record<string, string[]> = {};
      for (const r of Object.values(resources)) {
        if (r.Type !== 'AWS::IAM::Policy') continue;
        const p = r.Properties as { Roles: { Ref: string }[]; PolicyDocument: { Statement: unknown[] } };
        for (const role of p.Roles) (byRole[role.Ref] ??= []).push(...p.PolicyDocument.Statement.map((st) => JSON.stringify(settle(st))));
      }
      for (const list of Object.values(byRole)) list.sort();
      return byRole;
    };
    // The token review page exists only without Google sign-in, so the store above has none.
    const withGoogle = Object.fromEntries(Object.entries(released).filter(([, r]) => (r as { Condition?: string }).Condition !== 'NoGoogle')) as typeof released;
    const { [Object.keys(released).find((k) => k.startsWith('InstallerServiceRole'))!]: installer, ...rest } = grants(withGoogle);
    expect(installer).toHaveLength(3);
    expect(rest).toEqual(grants(deployed));
  }, 120_000);
});
