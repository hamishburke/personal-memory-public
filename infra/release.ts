import { readFileSync } from 'node:fs';
import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { transformSync } from 'esbuild';

/** The functions a release ships, by the name of their zip. */
export const FUNCTIONS = { mcp: 'McpFunction', ingest: 'IngestFunction', review: 'ReviewFunction', freshness: 'FreshnessFunction', dashboard: 'HostedDashboard', google: 'GoogleProxy' } as const;
export type FunctionName = keyof typeof FUNCTIONS;

/** One published version: where its zips are, and the SHA-256 each must have. */
export interface Release {
  version: string;
  baseUrl: string;
  files: Record<FunctionName, string>;
}

/** The same labels the README has people create by hand, so the guides fit both. */
const LABELS = { mcp: ['claude-code'], ingest: ['claude-code-hook', 'iphone'], owner: ['phone'] };

/**
 * For the ready-made template only. A small function in the owner's account
 * fetches the release and creates the tokens, so installing needs no build
 * tools and gives the project no access. It can write to the code bucket and
 * to this stack's own token parameters, and to nothing that holds records.
 */
export function installRelease(stack: cdk.Stack, release: Release) {
  const timeZone = new cdk.CfnParameter(stack, 'TimeZone', {
    description: 'Your time zone, such as Europe/London or Pacific/Auckland. Days and nights are worked out in it.',
    allowedPattern: '[A-Za-z]+(/[A-Za-z0-9_+-]+)+',
    constraintDescription: 'must be a name like Europe/London',
  });
  const optional = (id: string, pattern: string, constraintDescription: string, description: string) =>
    new cdk.CfnParameter(stack, id, { default: '', description, allowedPattern: `^$|^${pattern}$`, constraintDescription });
  const EMAIL = '[^@\\s]+@[^@\\s]+\\.[^@\\s]+';
  const alertEmail = optional('AlertEmail', EMAIL, 'must be an email address', 'Where to email you when a fact is waiting or something stops working. AWS asks you to confirm it once. Leave empty for no emails.');
  const monthlyBudget = new cdk.CfnParameter(stack, 'MonthlyBudgetUsd', { type: 'Number', default: 5, minValue: 0, description: 'Emails you as the monthly AWS cost for this region nears this many US dollars. Needs AlertEmail. 0 turns it off.' });
  const googleEmail = optional('GoogleEmail', EMAIL, 'must be an email address', 'Optional. The one Google account that may sign in to the dashboard, and connect Claude or ChatGPT on the web. Leave empty to leave both out.');
  const googleClientId = optional('GoogleClientId', '[0-9]+-[A-Za-z0-9_-]+\\.apps\\.googleusercontent\\.com', 'must be a Google web client ID, not the secret', 'Optional. Add this after installing: Google needs the WebOrigin output first.');
  const HASHES = '[a-z0-9][a-z0-9._-]*:[0-9a-f]{64}(,[a-z0-9][a-z0-9._-]*:[0-9a-f]{64})*';
  const keep = (scope: string) => optional(`Keep${scope}Tokens`, HASHES, 'must be label:sha256 entries, never a token', 'Only when moving an existing store here: the value from `pm move-plan`.').valueAsString;
  const keepTokens = { mcp: keep('Mcp'), ingest: keep('Ingest'), owner: keep('Owner') };
  const given = (id: string, parameter: cdk.CfnParameter) =>
    new cdk.CfnCondition(stack, id, { expression: cdk.Fn.conditionNot(cdk.Fn.conditionEquals(parameter.valueAsString, '')) });

  const bucket = new s3.Bucket(stack, 'Code', {
    encryption: s3.BucketEncryption.S3_MANAGED,
    blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
    enforceSSL: true,
    objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
    removalPolicy: cdk.RemovalPolicy.RETAIN, // emptying it would need a delete permission
  });
  // Whatever name the owner gives the stack, so two installs never share tokens.
  const tokenPath = `personal-memory/${cdk.Aws.STACK_NAME}`;
  const budgetName = `${cdk.Aws.STACK_NAME}-spending`; // not the name BudgetStack uses, so a moved store can have both
  const source = readFileSync(new URL('./installer.cjs', import.meta.url), 'utf8');
  const installer = new lambda.Function(stack, 'Installer', {
    description: 'personal-memory installer: fetches a release, checks it, and creates the access tokens',
    runtime: lambda.Runtime.NODEJS_26_X,
    architecture: lambda.Architecture.ARM_64,
    memorySize: 512,
    timeout: cdk.Duration.minutes(2),
    handler: 'index.handler',
    code: lambda.Code.fromInline(transformSync(source, { minify: true, format: 'cjs', target: 'node26' }).code),
    environment: { CODE_BUCKET: bucket.bucketName, TOKEN_PATH: `/${tokenPath}`, BUDGET_NAME: budgetName, ACCOUNT_ID: cdk.Aws.ACCOUNT_ID },
    logGroup: new logs.LogGroup(stack, 'InstallerLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: cdk.RemovalPolicy.DESTROY }),
  });
  const allowed = [
    installer.role!.addToPrincipalPolicy(new iam.PolicyStatement({ actions: ['s3:PutObject'], resources: [bucket.arnForObjects('*')] })),
    installer.role!.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['ssm:GetParameter', 'ssm:PutParameter', 'ssm:DeleteParameter'],
        resources: [stack.formatArn({ service: 'ssm', resource: 'parameter', resourceName: `${tokenPath}/*` })],
      }),
    ),
    installer.role!.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['budgets:ModifyBudget'],
        resources: [stack.formatArn({ service: 'budgets', region: '', resource: 'budget', resourceName: budgetName })],
      }),
    ),
  ].map((r) => r.policyDependable!);

  const step = (id: string, properties: Record<string, unknown>) => {
    const resource = new cdk.CustomResource(stack, id, { serviceToken: installer.functionArn, resourceType: `Custom::${id}`, properties });
    resource.node.addDependency(...allowed);
    return resource;
  };
  const code = step('Release', { Kind: 'release', Version: release.version, BaseUrl: release.baseUrl, Files: release.files });
  const tokens = step('Tokens', { Kind: 'tokens', Labels: LABELS, Keep: keepTokens });
  const budget = step('Budget', { Kind: 'budget', Email: alertEmail.valueAsString, Limit: monthlyBudget.valueAsString, Region: cdk.Aws.REGION });

  return {
    code: (name: FunctionName) => lambda.Code.fromBucketV2(bucket, code.getAttString(name)),
    settings: {
      region: cdk.Aws.REGION,
      stackName: cdk.Aws.STACK_NAME,
      webOwner: googleEmail.valueAsString,
      timeZone: timeZone.valueAsString,
      alertEmail: alertEmail.valueAsString,
      mcpTokens: [tokens.getAttString('mcp')],
      ingestTokens: [tokens.getAttString('ingest')],
      ownerTokens: [tokens.getAttString('owner')],
    },
    labels: tokens.getAttString('labels'),
    googleClientId: googleClientId.valueAsString,
    hasAlertEmail: given('HasAlertEmail', alertEmail),
    hasGoogle: given('HasGoogle', googleEmail),
    spendingAlert: budget.getAttString('status'),
    tokenPath: `/${tokenPath}`,
  };
}
