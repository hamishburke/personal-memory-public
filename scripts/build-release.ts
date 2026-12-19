/**
 * Builds a release: one zip per Lambda, and a CloudFormation template that
 * installs them in any region without Node, CDK or a bootstrap.
 *
 *   npm run build:release [-- --base-url <url>]
 *
 * Writes dist/release/. The version comes from package.json. The zips hold the
 * same bundles `cdk deploy` would upload, and the template carries their
 * SHA-256, so a changed download is refused at install.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import * as cdk from 'aws-cdk-lib';
import { FUNCTIONS, type FunctionName, type Release } from '../infra/release.ts';
import { PersonalMemoryStack } from '../infra/stack.ts';
import { DEFAULTS, REPO_ROOT } from '../src/local/config.ts';

const { version } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')) as { version: string };
const { values } = parseArgs({ options: { 'base-url': { type: 'string' } } });
const baseUrl = values['base-url'] ?? `https://github.com/hamishburke/personal-memory-public/releases/download/v${version}`;
const { context } = JSON.parse(readFileSync(join(REPO_ROOT, 'cdk.json'), 'utf8')) as { context: Record<string, unknown> };

// The dashboard's build reads deploy.config.json. A release must never carry the builder's own settings.
process.env.PM_CONFIG = '/nonexistent/deploy.config.json';

const out = resolve(REPO_ROOT, 'dist/release');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const work = mkdtempSync(join(tmpdir(), 'pm-release-'));

const synth = (outdir: string, props: cdk.StackProps, release?: Release) => {
  const app = new cdk.App({ context, outdir, analyticsReporting: false });
  new PersonalMemoryStack(app, 'PersonalMemory', { ...DEFAULTS, webOwner: 'owner@example.com' }, { description: 'Personal Memory: your own record, in your own AWS account', ...props }, release);
  app.synth();
  return JSON.parse(readFileSync(join(outdir, 'PersonalMemory.template.json'), 'utf8')) as {
    Resources: Record<string, { Type: string; Properties: { Code?: { S3Key?: string } } }>;
  };
};

try {
  const source = synth(join(work, 'source'), { env: { account: '111111111111', region: DEFAULTS.region } });
  const files = {} as Record<FunctionName, string>;
  for (const [name, id] of Object.entries(FUNCTIONS) as [FunctionName, string][]) {
    const found = Object.entries(source.Resources).filter(([key, r]) => r.Type === 'AWS::Lambda::Function' && key.startsWith(id));
    const dir = join(work, 'source', `asset.${found[0]?.[1].Properties.Code?.S3Key?.replace('.zip', '')}`);
    if (found.length !== 1 || !existsSync(join(dir, 'index.mjs'))) throw new Error(`No single bundle found for ${id}`);
    const zip = join(out, `${name}.zip`);
    execFileSync('zip', ['-q', '-X', '-r', zip, '.'], { cwd: dir });
    files[name] = createHash('sha256').update(readFileSync(zip)).digest('hex');
  }

  const template = synth(join(work, 'template'), { synthesizer: new cdk.BootstraplessSynthesizer() }, { version, baseUrl, files });
  const text = JSON.stringify(template, null, 1);
  if (Buffer.byteLength(text) > 1_000_000) throw new Error('Template is over CloudFormation’s 1 MB limit');
  writeFileSync(join(out, 'personal-memory.template.json'), text);
  writeFileSync(join(out, 'SHA256SUMS'), [...Object.entries(files).map(([n, h]) => `${h}  ${n}.zip`), `${createHash('sha256').update(text).digest('hex')}  personal-memory.template.json`].join('\n') + '\n');
  console.log(`v${version} written to ${out}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
