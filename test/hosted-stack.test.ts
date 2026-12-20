import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { expect, it } from 'vitest';
import { PersonalMemoryStack } from '../infra/stack.ts';
import { DEFAULTS } from '../src/local/config.ts';

it('exposes only the gateway; hosted UI is private and cannot read raw objects or delete anything', () => {
  const stack = new PersonalMemoryStack(
    new cdk.App(),
    'HostedTest',
    { ...DEFAULTS, webOwner: 'owner@example.com' },
    { env: { account: '111111111111', region: 'ap-southeast-6' } },
  );
  const t = Template.fromStack(stack);
  t.resourceCountIs('AWS::ApiGatewayV2::Api', 2); // the bearer API and the Google gateway: owners review on the dashboard
  const functions = t.findResources('AWS::Lambda::Function');
  const find = (prefix: string) => Object.keys(functions).find((k) => k.startsWith(prefix))!;
  const ui = find('HostedDashboard'),
    gate = find('GoogleProxy');
  expect(ui).toBeTruthy();
  expect(gate).toBeTruthy();
  const integrations = JSON.stringify(t.findResources('AWS::ApiGatewayV2::Integration'));
  expect(integrations).toContain(gate);
  expect(integrations).not.toContain(ui);
  const policy = (id: string) =>
    JSON.stringify(
      Object.values(t.findResources('AWS::IAM::Policy')).filter((p) =>
        JSON.stringify(p.Properties.Roles).includes(functions[id]!.Properties.Role['Fn::GetAtt'][0]),
      ),
    );
  const mcp=find('McpFunction');
  expect(policy(mcp)).toContain('review-request:*');
  expect(policy(mcp)).toContain('review-grant:*');
  const role = functions[mcp]!.Properties.Role['Fn::GetAtt'][0];
  const sessionRules=Object.values(t.findResources('AWS::IAM::Policy')).filter(p=>JSON.stringify(p.Properties.Roles).includes(role))
    .flatMap(p=>p.Properties.PolicyDocument.Statement).filter(rule=>JSON.stringify(rule.Resource).includes('WebSessions'));
  expect(sessionRules).toHaveLength(2);
  for (const rule of sessionRules) {
    const key=rule.Condition['ForAllValues:StringLike']['dynamodb:LeadingKeys'];
    expect([rule.Action].flat()).toEqual([JSON.stringify(key).includes('review-grant:') ? 'dynamodb:GetItem' : 'dynamodb:PutItem']);
  }
  expect(policy(gate)).toContain('lambda:InvokeFunction');
  expect(policy(gate)).not.toMatch(/s3:|athena:|PM_MCP_TOKENS/);
  expect(policy(ui)).toContain('athena:StartQueryExecution');
  expect(policy(ui)).not.toMatch(/s3:Delete|\/raw\/|lambda:InvokeFunction/);
  expect(JSON.stringify(functions[ui]!.Properties.Environment)).not.toContain('_TOKENS');
  expect(JSON.stringify(functions[gate]!.Properties.Environment)).not.toContain('_TOKENS');
}, 120000);

it('the freshness email links to the dashboard overview, and there is no token review page', () => {
  const t = Template.fromStack(
    new PersonalMemoryStack(new cdk.App(), 'HostedLink', { ...DEFAULTS, webOwner: 'owner@example.com' }, { env: { account: '111111111111', region: 'ap-southeast-6' } }),
  );
  const apis = Object.keys(t.findResources('AWS::ApiGatewayV2::Api'));
  const web = apis.find((k) => k.startsWith('WebApi'))!;
  expect(apis.some((k) => k.startsWith('ReviewApi'))).toBe(false);
  const [freshness] = Object.values(t.findResources('AWS::Lambda::Function', { Properties: { Environment: { Variables: { PM_ALERT_TOPIC: Match.anyValue() } } } }));
  const link = JSON.stringify(freshness!.Properties.Environment.Variables.PM_REVIEW_URL);
  expect(link).toBe(JSON.stringify({ 'Fn::Join': ['', [{ 'Fn::GetAtt': [web, 'ApiEndpoint'] }, '/#overview']] }));
  expect(JSON.stringify(t.findOutputs('ReviewUrl').ReviewUrl!.Value)).toBe(link);
  for (const f of Object.values(t.findResources('AWS::Lambda::Function'))) expect(f.Properties.Environment?.Variables?.PM_OWNER_TOKENS).toBeUndefined();
}, 120000);
