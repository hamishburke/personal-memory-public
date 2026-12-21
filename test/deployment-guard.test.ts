import { expect, it } from 'vitest';
import { DEFAULTS } from '../src/local/config.ts';
import { guardConfig, guardTarget, SOURCE } from '../infra/deployment-guard.ts';
import { mockClient } from 'aws-sdk-client-mock';
import { STSClient, GetCallerIdentityCommand } from '@aws-sdk/client-sts';
import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { inspectTarget } from '../infra/deployment-guard.ts';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const target = { name: 'Example', region: 'example-region', account: '000000000000' };
const stack = { StackId: 'arn:aws:cloudformation:example-region:000000000000:stack/Example/example' };
const existing = (source: string) => ({ ...stack, Outputs: [{ OutputKey: 'DeploymentSource', OutputValue: source }] });

it('blocks a missing config and access-free defaults before any AWS call', () => {
  expect(() => guardConfig(DEFAULTS, false)).toThrow(/deploy.config/);
  expect(() => guardConfig(DEFAULTS, true)).toThrow(/access/);
  expect(() => guardConfig({ ...DEFAULTS, webOwner: 'owner@example.com' }, true)).not.toThrow();
});

it('allows a new stack or a matching public installation only', () => {
  expect(() => guardTarget(target, undefined)).not.toThrow();
  expect(() => guardTarget(target, existing(SOURCE))).not.toThrow();
  expect(() => guardTarget(target, stack)).toThrow(/unmarked/);
  expect(() => guardTarget(target, existing('personal-instance'), stack.StackId)).toThrow(/another/);
  expect(() => guardTarget(target, stack, 'Example')).toThrow(/unmarked/);
  expect(() => guardTarget(target, stack, stack.StackId)).not.toThrow();
  expect(() => guardTarget({ ...target, name: 'Other' }, existing(SOURCE))).toThrow(/identity/);
});


it('accepts only an explicit missing-stack error and fails closed on failed reads or the wrong account', async ({onTestFinished}) => {
  const sts = mockClient(STSClient);
  const cfn = mockClient(CloudFormationClient);
  onTestFinished(() => { sts.restore(); cfn.restore(); });
  sts.on(GetCallerIdentityCommand).resolves({Account: target.account, Arn: 'fixture:user/admin'});
  cfn.on(DescribeStacksCommand).rejects({name:'ValidationError',message:'Stack with id Example does not exist'});
  await expect(inspectTarget(target)).resolves.toBeUndefined();
  cfn.on(DescribeStacksCommand).rejects({name:'AccessDenied',message:'Access denied'});
  await expect(inspectTarget(target)).rejects.toThrow(/denied/);
  cfn.on(DescribeStacksCommand).resolves({Stacks:[]});
  await expect(inspectTarget(target)).rejects.toThrow(/identity/);
  sts.on(GetCallerIdentityCommand).resolves({Account: target.account, Arn: 'fixture:root'});
  await expect(inspectTarget(target)).rejects.toThrow(/non-root/);
  sts.on(GetCallerIdentityCommand).resolves({Account: '111111111111', Arn: 'fixture:user/admin'});
  await expect(inspectTarget(target)).rejects.toThrow(/account/);
  expect(cfn.calls()).toHaveLength(3);
});

it('blocks the actual CDK entry point on a fresh checkout', () => {
  expect(() => execFileSync(process.execPath, ['--import','tsx','infra/app.ts'], {
    env: { ...process.env, PM_CONFIG: '/nonexistent/deploy.config.json', CDK_CONTEXT_JSON: '{}' }, stdio: 'pipe',
  })).toThrow(/Missing deploy.config.json/);
});

it.runIf(!!process.env.REQUIRE_BUNDLE)('makes the offline assembly undeployable', () => {
  const app = JSON.parse(readFileSync('cdk.out/manifest.json','utf8'));
  const stacks = Object.values<{type:string;properties:{templateFile:string}}>(app.artifacts)
    .filter(a => a.type === 'aws:cloudformation:stack');
  expect(stacks.length).toBeGreaterThan(0);
  for (const stack of stacks) {
    const template = JSON.parse(readFileSync('cdk.out/' + stack.properties.templateFile,'utf8'));
    expect(template.Rules.OfflinePreviewOnly.Assertions[0].Assert).toEqual({'Fn::Equals':['offline','deploy']});
  }
});
