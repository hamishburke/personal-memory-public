import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { defineStacks } from '../lib/app';
// @ts-expect-error Plain JavaScript, so the function needs no build step.
import { createHandler, readEmail } from '../interest/index.mjs';

const NOW = Date.parse('2026-01-02T03:04:05Z');
function setup(fail?: (name: string) => Error | undefined) {
  const sent: { name: string; input: any }[] = [];
  const db = { send: async (command: any) => {
    const name = command.constructor.name;
    sent.push({ name, input: command.input });
    const error = fail?.(name);
    if (error) throw error;
  } };
  const handler = createHandler({ db, table: 'list', now: () => NOW });
  const post = async (body: unknown, method = 'POST') => {
    const result = await handler({ requestContext: { http: { method } }, body: typeof body === 'string' ? body : JSON.stringify(body) });
    return { status: result.statusCode, body: result.body };
  };
  return { sent, post };
}
const taken = () => new ConditionalCheckFailedException({ message: 'no', $metadata: {} });

test('stores only the address, the time and an expiry', async () => {
  const { sent, post } = setup();
  assert.equal((await post({ email: ' Someone@Example.com ', name: 'ignored' })).status, 200);
  assert.deepEqual(sent.map(s => s.name), ['UpdateItemCommand', 'PutItemCommand']);
  assert.deepEqual(sent[1]!.input.Item, {
    id: { S: 'email#someone@example.com' }, asked: { S: '2026-01-02T03:04:05.000Z' }, expires: { N: String(NOW / 1000 + 730 * 86400) },
  });
});

test('refuses what is not an address, and other methods, without storing anything', async () => {
  const { sent, post } = setup();
  for (const email of [undefined, 1, '', 'nope', 'a@b', 'a b@example.com', '"x"@example.com', 'a,b@example.com', 'a@' + 'x'.repeat(260) + '.com']) {
    assert.equal(readEmail(email), null);
    assert.equal((await post({ email })).status, 400);
  }
  for (const body of ['{', 'null', '[]']) assert.equal((await post(body)).status, 400);
  assert.equal((await post('x'.repeat(1001))).status, 413);
  assert.equal((await post({ email: 'a@example.com' }, 'GET')).status, 405);
  assert.equal(sent.length, 0);
});

test('a filled hidden field looks like success and stores nothing', async () => {
  const { sent, post } = setup();
  assert.equal((await post({ email: 'bot@example.com', website: 'https://example.com' })).status, 200);
  assert.equal(sent.length, 0);
});

test('someone already listed gets the same answer as someone new', async () => {
  const fresh = await setup().post({ email: 'a@example.com' });
  assert.deepEqual(await setup(name => name === 'PutItemCommand' ? taken() : undefined).post({ email: 'a@example.com' }), fresh);
});

test('removes an address on request', async () => {
  const { sent, post } = setup();
  assert.equal((await post({ email: 'a@example.com', remove: true })).status, 200);
  assert.equal(sent[1]!.name, 'DeleteItemCommand');
  assert.deepEqual(sent[1]!.input.Key, { id: { S: 'email#a@example.com' } });
});

test('stops at the daily limit, and failures never log the address', async t => {
  const limited = setup(name => name === 'UpdateItemCommand' ? taken() : undefined);
  assert.equal((await limited.post({ email: 'a@example.com' })).status, 429);
  assert.equal(limited.sent.length, 1);
  const log = t.mock.method(console, 'error', () => {});
  const result = await setup(name => name === 'PutItemCommand' ? Error('a@example.com') : undefined).post({ email: 'a@example.com' });
  assert.equal(result.status, 500);
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(log.mock.calls[0]!.arguments) + result.body, /example\.com/);
});

test('the function can write but not read, and only this website can call it', () => {
  const site = Template.fromStack(defineStacks(new App(), '123456789012', null).stack);
  site.hasResource('AWS::DynamoDB::Table', { DeletionPolicy: 'Retain', Properties: { TimeToLiveSpecification: { AttributeName: 'expires', Enabled: true } } });
  site.hasResourceProperties('AWS::Lambda::Url', { AuthType: 'AWS_IAM' });
  const actions = Object.values(site.findResources('AWS::IAM::Policy')).flatMap(p => p.Properties.PolicyDocument.Statement)
    .flatMap((s: any) => s.Action).filter((a: string) => a.startsWith('dynamodb:'));
  assert.deepEqual(actions.sort(), ['dynamodb:DeleteItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem']);
  const callers = Object.values(site.findResources('AWS::Lambda::Permission')).map(p => p.Properties);
  assert.deepEqual(callers.map(p => p.Action).sort(), ['lambda:InvokeFunction', 'lambda:InvokeFunctionUrl']);
  for (const caller of callers) {
    assert.equal(caller.Principal, 'cloudfront.amazonaws.com');
    assert.ok(caller.SourceArn);
  }
  site.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({ CacheBehaviors: Match.arrayWith([Match.objectLike({ PathPattern: '/interest', ViewerProtocolPolicy: 'https-only' })]) }),
  });
});
