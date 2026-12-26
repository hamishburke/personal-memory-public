import { type App, Stack } from 'aws-cdk-lib';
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
    description: 'Personal Memory public website: S3 + CloudFront. Holds no personal data.',
  });

  new StaticSite(stack, 'Site', {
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

  return { stack, cert };
}
