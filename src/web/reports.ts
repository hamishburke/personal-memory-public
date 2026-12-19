import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import { z } from 'zod';
import { readBody } from '../http/util.ts';
const issuer = 'https://token.actions.githubusercontent.com';
const keys = createRemoteJWKSet(new URL(issuer + '/.well-known/jwks'));
export interface ReportRepo {
  name?: string;
  id?: string;
}
/** The deployment's own repos, from deploy.config.json by way of infra/stack.ts. Unset means no reports. */
const configured = (): Record<string, ReportRepo> => ({
  backup: { name: process.env.PM_BACKUP_REPO, id: process.env.PM_BACKUP_REPO_ID },
  security: { name: process.env.PM_GITHUB_REPO, id: process.env.PM_GITHUB_REPO_ID },
});
export function allowReport(kind: string, p: JWTPayload, repos = configured()) {
  if (!['backup', 'security'].includes(kind)) return false;
  const { name, id } = repos[kind] ?? {};
  if (!name || !id) return false;
  return (
    p.repository_id === id &&
    p.repository_visibility === 'private' &&
    p.ref === 'refs/heads/main' &&
    p.workflow_ref === `${name}/.github/workflows/report.yml@refs/heads/main`
  );
}
const url = z
  .string()
  .regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(pull|security\/dependabot)\/\d+$/)
  .refine((v) => v.startsWith(`https://github.com/${process.env.PM_GITHUB_REPO}/`));
const item = z.object({
  severity: z.string(),
  pkg: z.string(),
  summary: z.string(),
  fixedIn: z.string().nullable(),
  url,
});
const backup = z.object({
  tag: z.string().regex(/^snapshot-\d+-\d+$/),
  published: z.number().positive(),
  size: z.number().positive(),
  enabled: z.boolean(),
});
const security = z.object({
  count: z.number(),
  dependabot: z.object({ enabled: z.boolean(), alerts: z.array(item) }),
  prsAvailable: z.boolean(),
  prs: z.array(z.object({ number: z.number(), url, title: z.string() })),
  npm: z.object({
    summary: z.object({ total: z.number() }).nullable(),
    vulnerabilities: z.array(
      z.object({ name: z.string(), severity: z.string(), via: z.array(z.string()), fixAvailable: z.string() }),
    ),
  }),
});
export async function verifyReport(req: Request, kind: string) {
  const jwt = req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!jwt) return null;
  const { payload } = await jwtVerify(jwt, keys, {
    issuer,
    audience: req.url,
    algorithms: ['RS256'],
    maxTokenAge: '5min',
    requiredClaims: ['exp', 'iat'],
  });
  if (!allowReport(kind, payload)) return null;
  const data = JSON.parse(new TextDecoder().decode(await readBody(req, 180000)));
  return (kind === 'backup' ? backup : security).parse(data);
}
