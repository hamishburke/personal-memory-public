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
  const files = { mcp: 'a'.repeat(64), ingest: 'b'.repeat(64), review: 'c'.repeat(64), freshness: 'd'.repeat(64) };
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
    expect(shipped).toHaveLength(4);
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
    expect(statements.flatMap((s) => [s.Action].flat()).sort()).toEqual(['s3:PutObject', 'ssm:DeleteParameter', 'ssm:GetParameter', 'ssm:PutParameter']);
    const resources = JSON.stringify(statements.map((s) => s.Resource));
    expect(resources).toContain('personal-memory/');
    expect(resources).not.toMatch(/"Data[0-9A-F]{8}"|Facts|DataKey/);
  });

  it('only the installer can read the tokens', () => {
    for (const p of Object.values(t.findResources('AWS::IAM::Policy'))) {
      if (!JSON.stringify(p.Properties.Roles).includes('Installer')) expect(JSON.stringify(p)).not.toContain('ssm:');
    }
  });

  it('asks only for a time zone and an email, and outputs no token', () => {
    expect(Object.keys(t.toJSON().Parameters).sort()).toEqual(['AlertEmail', 'TimeZone']);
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
      new Function('require', 'module', 'exports', inline)((id: string) => (id.endsWith('client-s3') ? s3 : id.endsWith('client-ssm') ? ssm : real(id)), mod, mod.exports);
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
});
