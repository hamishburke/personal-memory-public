import { join } from 'node:path';
import { type App, CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import { FunctionUrlOrigin } from 'aws-cdk-lib/aws-cloudfront-origins';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import { CloudFrontCertificateStack, HOME_REGION, StaticSite } from 'hosting-infra';

/**
 * The site's own address. Set it to null and the
 * site is served on its *.cloudfront.net address and there's no certificate stack.
 */
export const DOMAIN: string | null = 'memory.hamishburke.com';

/** Everything the page loads: its own files, plus Google Fonts. */
const CSP = [
  "default-src 'none'",
  "connect-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self'",
  "media-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export function defineStacks(app: App, account: string, domain: string | null = DOMAIN) {
  const cert = domain
    ? new CloudFrontCertificateStack(app, 'PersonalMemoryWebsiteCert', {
        env: { account, region: 'us-east-1' },
        crossRegionReferences: true,
        domainNames: [domain],
      })
    : undefined;

  const stack = new Stack(app, 'PersonalMemoryWebsite', {
    env: { account, region: HOME_REGION },
    crossRegionReferences: true,
    description: 'Personal Memory public website: S3 + CloudFront, and the list of people who asked about hosted accounts.',
  });

  const site = new StaticSite(stack, 'Site', {
    siteName: 'personal-memory-site',
    routing: 'file',
    redirects: {
      '/index.html': { status: 301, to: '/' },
      '/docs': { status: 301, to: '/docs/index.html' },
      '/docs/': { status: 301, to: '/docs/index.html' },
      '/docs/index': { status: 301, to: '/docs/index.html' },
    },
    domain: domain && cert ? { names: [domain], certificate: cert.certificate } : undefined,
    contentSecurityPolicy: CSP,
    // GitHub's OIDC subject carries permanent owner and repository ids, and the
    // deploy role trusts that exact string. Read it back with:
    //   gh api repos/hamishburke/personal-memory-public/actions/oidc/customization/sub
    github: { owner: 'hamishburke@21288505', repo: 'personal-memory-public@1502910177' },
    tags: { client: 'Hamish', project: 'personal-memory-site' },
  });

  addInterestList(stack, site.distribution);
  return { stack, cert };
}

/** Where people ask to hear about hosted accounts: POST /interest, on the site's own address. */
function addInterestList(stack: Stack, distribution: cloudfront.Distribution) {
  const table = new dynamodb.Table(stack, 'Interest', {
    partitionKey: { name: 'id', type: dynamodb.AttributeType.STRING },
    billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
    timeToLiveAttribute: 'expires',
    removalPolicy: RemovalPolicy.RETAIN,
  });
  const fn = new lambda.Function(stack, 'InterestFunction', {
    runtime: lambda.Runtime.NODEJS_24_X,
    architecture: lambda.Architecture.ARM_64,
    handler: 'index.handler',
    code: lambda.Code.fromAsset(join(__dirname, '../interest')),
    environment: { TABLE: table.tableName },
    timeout: Duration.seconds(5),
    memorySize: 256,
    reservedConcurrentExecutions: 5,
    logGroup: new logs.LogGroup(stack, 'InterestLogs', { retention: logs.RetentionDays.ONE_MONTH, removalPolicy: RemovalPolicy.DESTROY }),
  });
  // It adds and removes addresses. It can't read them back.
  table.grant(fn, 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:DeleteItem');
  // Only this distribution can call the function, with a signature CloudFront adds.
  const url = fn.addFunctionUrl({ authType: lambda.FunctionUrlAuthType.AWS_IAM });
  distribution.addBehavior('/interest', FunctionUrlOrigin.withOriginAccessControl(url), {
    allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
    cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
    originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
    responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
    viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
  });
  new CfnOutput(stack, 'InterestTable', { value: table.tableName });
}
