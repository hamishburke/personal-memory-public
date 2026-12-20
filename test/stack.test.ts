import { readFileSync } from 'node:fs';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { beforeAll, describe, expect, it } from 'vitest';
import { PersonalMemoryStack } from '../infra/stack.ts';
import { DEFAULTS } from '../src/local/config.ts';

let t: Template;
beforeAll(() => {
  // Same feature flags as the real app.
  const { context } = JSON.parse(readFileSync(new URL('../cdk.json', import.meta.url), 'utf8'));
  const app = new cdk.App({ context });
  const stack = new PersonalMemoryStack(
    app,
    'Test',
    {
      ...DEFAULTS,
      mcpTokens: [`claude-code:${'a'.repeat(64)}`],
      ingestTokens: [`iphone:${'b'.repeat(64)}`],
      ownerTokens: [`phone:${'c'.repeat(64)}`],
      alertEmail: 'owner@example.com',
    },
    { env: { account: '111111111111', region: 'ap-southeast-6' } },
  );
  t = Template.fromStack(stack);
}, 120_000);

describe('stack', () => {
  it('has no Lambda Function URL (not offered in ap-southeast-6), and two APIs', () => {
    t.resourceCountIs('AWS::Lambda::Url', 0);
    t.resourceCountIs('AWS::ApiGatewayV2::Api', 2);
  });

  it('data bucket: KMS, versioned, private, TLS-only, retained, raw to Glacier IR at 90 days', () => {
    t.hasResource('AWS::S3::Bucket', {
      DeletionPolicy: 'Retain',
      Properties: Match.objectLike({
        VersioningConfiguration: { Status: 'Enabled' },
        BucketEncryption: { ServerSideEncryptionConfiguration: [Match.objectLike({ BucketKeyEnabled: true, ServerSideEncryptionByDefault: Match.objectLike({ SSEAlgorithm: 'aws:kms' }) })] },
        PublicAccessBlockConfiguration: { BlockPublicAcls: true, BlockPublicPolicy: true, IgnorePublicAcls: true, RestrictPublicBuckets: true },
        LifecycleConfiguration: { Rules: Match.arrayWith([Match.objectLike({ Prefix: 'raw/', Transitions: [{ StorageClass: 'GLACIER_IR', TransitionInDays: 90 }] })]) },
      }),
    });
    t.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Effect: 'Deny', Condition: { Bool: { 'aws:SecureTransport': 'false' } } })]) },
    });
  });

  it('KMS key rotates and is retained; facts table is on-demand with that key', () => {
    t.hasResource('AWS::KMS::Key', { DeletionPolicy: 'Retain', Properties: Match.objectLike({ EnableKeyRotation: true }) });
    t.hasResource('AWS::DynamoDB::GlobalTable', {
      DeletionPolicy: 'Retain',
      Properties: Match.objectLike({ BillingMode: 'PAY_PER_REQUEST', SSESpecification: Match.objectLike({ SSEEnabled: true, SSEType: 'KMS' }) }),
    });
  });

  it('Lambdas run on ARM with tokens wired in', () => {
    const fns = t.findResources('AWS::Lambda::Function', { Properties: { Architectures: ['arm64'], Runtime: 'nodejs26.x' } });
    expect(Object.keys(fns)).toHaveLength(4); // MCP, ingest, freshness, review
    const envs = Object.values(fns).map((f) => f.Properties.Environment.Variables);
    expect(envs.some((e) => e.PM_MCP_TOKENS === `claude-code:${'a'.repeat(64)}` && e.PM_ALLOW_RAW_HEALTH === 'false')).toBe(true);
    expect(envs.some((e) => e.PM_INGEST_TOKENS === `iphone:${'b'.repeat(64)}` && !e.PM_MCP_TOKENS)).toBe(true);
  });

  it('routes exactly the endpoints we serve, with stage throttling', () => {
    const keys = Object.values(t.findResources('AWS::ApiGatewayV2::Route')).map((r) => r.Properties.RouteKey).sort();
    expect(keys).toEqual([
      'ANY /', 'ANY /{proxy+}',
      'DELETE /mcp', 'GET /mcp', 'POST /ingest/apple-health', 'POST /ingest/capture', 'POST /ingest/health-connect', 'POST /ingest/shortcuts',
      'POST /ingest/shortcuts/upload', 'POST /ingest/transcripts', 'POST /mcp',
    ]);
    const stage = Object.values(t.findResources('AWS::ApiGatewayV2::Stage', { Properties: { DefaultRouteSettings: { ThrottlingBurstLimit: 20, ThrottlingRateLimit: 10 } } }))[0]!;
    const ingest = keys.filter((k) => k.startsWith('POST /ingest/'));
    expect(stage.Properties.RouteSettings).toEqual(Object.fromEntries(ingest.map((k) => [k, { ThrottlingBurstLimit: 10, ThrottlingRateLimit: 2 }])));
    // CloudFormation must make those routes first, or the stage refuses their limits.
    const routes = t.findResources('AWS::ApiGatewayV2::Route');
    expect((stage.DependsOn as string[]).map((id) => routes[id]?.Properties.RouteKey).filter(Boolean).sort()).toEqual(ingest);
  });

  it('the review API has its own stage, on a tight throttle', () => {
    const stages = Object.values(t.findResources('AWS::ApiGatewayV2::Stage'));
    expect(stages).toHaveLength(2);
    const throttles = stages.map((s) => s.Properties.DefaultRouteSettings).filter(Boolean);
    expect(throttles).toEqual(
      expect.arrayContaining([
        { ThrottlingBurstLimit: 20, ThrottlingRateLimit: 10 },
        { ThrottlingBurstLimit: 3, ThrottlingRateLimit: 1 },
      ]),
    );
  });

  it('owner tokens live in their own env var, and in no agent token list', () => {
    const envs = Object.values(t.findResources('AWS::Lambda::Function'))
      .map((f) => f.Properties?.Environment?.Variables)
      .filter(Boolean);
    const owners = envs.filter((e) => e.PM_OWNER_TOKENS);
    expect(owners).toHaveLength(1);
    expect(owners[0]!.PM_OWNER_TOKENS).toBe(`phone:${'c'.repeat(64)}`);
    expect(owners[0]!.PM_MCP_TOKENS).toBeUndefined();
    expect(owners[0]!.PM_INGEST_TOKENS).toBeUndefined();
    for (const e of envs) {
      if (e.PM_MCP_TOKENS) expect(e.PM_OWNER_TOKENS).toBeUndefined();
      if (e.PM_INGEST_TOKENS) expect(e.PM_OWNER_TOKENS).toBeUndefined();
    }
  });

  it('the review Lambda reads and writes the fact log only: no series, no raw, no alerts, no delete', () => {
    const fns = Object.values(t.findResources('AWS::Lambda::Function', { Properties: { Environment: { Variables: { PM_OWNER_TOKENS: Match.anyValue() } } } }));
    expect(fns).toHaveLength(1);
    const roleName = (fns[0]!.Properties.Role as { 'Fn::GetAtt': [string, string] })['Fn::GetAtt'][0]!;
    const policy = Object.values(t.findResources('AWS::IAM::Policy')).find((p) => JSON.stringify(p).includes(roleName))!;
    expect(policy).toBeDefined();
    const statements = policy.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[];
    const actions = statements.flatMap((st) => [st.Action].flat());
    const resources = JSON.stringify(statements.map((st) => st.Resource));

    // It may read the fact log, write to it, and use the facts table.
    expect(resources).toContain('/facts/*');
    expect(actions.some((a) => a.startsWith('s3:PutObject'))).toBe(true);
    expect(actions.some((a) => a.startsWith('dynamodb:'))).toBe(true);

    // It must not reach anything else.
    expect(resources).not.toContain('/series');
    expect(resources).not.toContain('/raw');
    expect(resources).not.toContain('/notes');
    expect(actions.some((a) => a.startsWith('sns:'))).toBe(false);
    expect(actions.some((a) => a.startsWith('s3:Delete'))).toBe(false);
    expect(actions.some((a) => a.startsWith('athena:'))).toBe(false);
  });

  it('S3 triggers the ingest Lambda only for Shortcuts uploads, which it may read', () => {
    t.hasResourceProperties('Custom::S3BucketNotifications', {
      NotificationConfiguration: {
        LambdaFunctionConfigurations: [
          Match.objectLike({
            Events: ['s3:ObjectCreated:*'],
            Filter: { Key: { FilterRules: Match.arrayWith([{ Name: 'suffix', Value: '.upload.json' }, { Name: 'prefix', Value: 'raw/apple-health-shortcuts/' }]) } },
          }),
        ],
      },
    });
    const policies = Object.values(t.findResources('AWS::IAM::Policy'));
    const ingest = JSON.stringify(policies.find((p) => JSON.stringify(p).includes('raw/transcripts/*'))!);
    expect(ingest).toMatch(/s3:GetObject/);
  });

  it('no Lambda can delete anything from the data bucket', () => {
    const s = JSON.stringify(t.findResources('AWS::IAM::Policy'));
    expect(s).not.toMatch(/s3:Delete/);
    expect(s).not.toContain('"s3:*"');
  });

  it('ingest can only put under raw/apple-health(-shortcuts), raw/transcripts and series', () => {
    const policies = Object.values(t.findResources('AWS::IAM::Policy'));
    const ingest = policies.find((p) => JSON.stringify(p).includes('raw/transcripts/*'))!;
    const s = JSON.stringify(ingest);
    expect(s).toContain('raw/apple-health-shortcuts/*');
    expect(s).toContain('raw/health-connect/*');
    expect(s).not.toContain('facts/log');
    expect(s).not.toContain('dynamodb:');
    expect(s).not.toContain('s3:DeleteObject');
    // It reads only Shortcuts raw bodies (to interpret uploads), never transcripts, other raw data or facts.
    const statements = (ingest as { Properties: { PolicyDocument: { Statement: { Action: string | string[]; Resource: unknown }[] } } }).Properties.PolicyDocument.Statement;
    const reads = statements.filter((st) => [st.Action].flat().some((a) => a.startsWith('s3:Get') || a.startsWith('s3:List')));
    expect(reads.length).toBeGreaterThan(0);
    for (const st of reads) {
      const res = JSON.stringify(st.Resource);
      expect(res.includes('raw/apple-health-shortcuts/*') || !res.includes('/')).toBe(true);
      expect(res).not.toMatch(/raw\/transcripts|facts|series/);
    }
  });

  it('freshness Lambda: no tokens, reads series and the facts table, writes nothing, may publish to the alert topic', () => {
    const fns = Object.values(t.findResources('AWS::Lambda::Function', { Properties: { Environment: { Variables: { PM_ALERT_TOPIC: Match.anyValue() } } } }));
    expect(fns).toHaveLength(1);
    const vars = fns[0]!.Properties.Environment.Variables;
    expect(vars.PM_MCP_TOKENS).toBeUndefined();
    expect(vars.PM_INGEST_TOKENS).toBeUndefined();
    expect(vars.PM_OWNER_TOKENS).toBeUndefined();
    // No freshnessChecks in the config: every check runs, so the variable is left out.
    expect(vars.PM_FRESHNESS_CHECKS).toBeUndefined();
    // Without Google sign-in there is no dashboard, so the email links to the token review page.
    const reviewApi = Object.keys(t.findResources('AWS::ApiGatewayV2::Api')).find((k) => k.startsWith('ReviewApi'))!;
    expect(JSON.stringify(vars.PM_REVIEW_URL)).toContain(reviewApi);
    const policy = Object.values(t.findResources('AWS::IAM::Policy')).find((p) => JSON.stringify(p).includes('sns:Publish'))!;
    const statements = policy.Properties.PolicyDocument.Statement as { Action: string | string[]; Resource: unknown }[];
    const actions = statements.flatMap((st) => [st.Action].flat());
    expect(actions.filter((a) => /^s3:(Put|Delete|Abort|Restore)/.test(a))).toEqual([]);
    // It counts pending proposals, so it may read the facts table; it never writes one.
    expect(actions.some((a) => a.startsWith('dynamodb:'))).toBe(true);
    expect(actions.filter((a) => /^dynamodb:(PutItem|UpdateItem|DeleteItem|BatchWriteItem)$/.test(a))).toEqual([]);
    const reads = JSON.stringify(statements.filter((st) => [st.Action].flat().includes('s3:GetObject*')).map((st) => st.Resource));
    expect(reads).toContain('/series/*');
    expect(reads).not.toContain('/raw');
    expect(reads).not.toContain('/facts');
  });

  it('runs the freshness check daily at 12:00 Auckland time', () => {
    t.hasResourceProperties('AWS::Scheduler::Schedule', {
      ScheduleExpression: 'cron(0 12 * * ? *)',
      ScheduleExpressionTimezone: 'Pacific/Auckland',
      State: 'ENABLED',
    });
  });

  it('emails alerts to the configured address', () => {
    t.resourceCountIs('AWS::SNS::Topic', 1);
    // The data key stays usable only by the stack's own roles.
    expect(JSON.stringify(t.findResources('AWS::KMS::Key'))).not.toContain('cloudwatch.amazonaws.com');
    t.hasResourceProperties('AWS::SNS::Subscription', { Protocol: 'email', Endpoint: 'owner@example.com' });
  });

  it('alarms on Lambda errors, API 5xx, a 4xx flood and a freshness check that did not run, all to the topic', () => {
    const alarms = Object.values(t.findResources('AWS::CloudWatch::Alarm'));
    const names = alarms.map((a) => `${a.Properties.Namespace}/${a.Properties.MetricName}`).sort();
    expect(names).toEqual([
      'AWS/ApiGateway/4xx', 'AWS/ApiGateway/5xx',
      'AWS/Lambda/Errors', 'AWS/Lambda/Errors', 'AWS/Lambda/Errors', 'AWS/Lambda/Errors',
      'AWS/Lambda/Invocations',
    ]);
    for (const a of alarms) {
      expect(a.Properties.AlarmActions).toHaveLength(1);
      expect(JSON.stringify(a.Properties.AlarmActions)).toContain('AlertTopic');
    }
    const notRun = alarms.find((a) => a.Properties.MetricName === 'Invocations')!;
    expect(notRun.Properties).toMatchObject({ ComparisonOperator: 'LessThanThreshold', Threshold: 1, TreatMissingData: 'breaching' });
  });

  it('MCP can read series and facts but not raw payloads or transcripts', () => {
    const policies = Object.values(t.findResources('AWS::IAM::Policy'));
    const mcp = policies.find((p) => JSON.stringify(p).includes('facts/log/*'))!;
    const reads = mcp.Properties.PolicyDocument.Statement.filter((st: { Action: string | string[] }) =>
      [st.Action].flat().includes('s3:GetObject*'),
    );
    const resources = JSON.stringify(reads.map((st: { Resource: unknown }) => st.Resource));
    expect(resources).toContain('/series/*');
    expect(resources).toContain('/facts/*');
    expect(resources).not.toContain('/raw');
    expect(resources).not.toMatch(/"\/\*"/);
  });

  it('defines the Athena tables with partition projection on day', () => {
    t.hasResourceProperties('AWS::Glue::Table', {
      TableInput: Match.objectLike({
        Name: 'health_metrics',
        PartitionKeys: [{ Name: 'day', Type: 'string' }],
        Parameters: Match.objectLike({ 'projection.enabled': 'true', 'storage.location.template': Match.anyValue() }),
      }),
    });
    const tpl = JSON.stringify(t.findResources('AWS::Glue::Table'));
    expect(tpl).toContain('/series/apple-health/metrics/day=${day}/');
  });
});
