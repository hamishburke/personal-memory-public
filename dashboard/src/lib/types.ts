export interface LambdaFn {
  name: string;
  runtime?: string;
  state?: string;
  memory?: number;
  timeout?: number;
  codeSize?: number;
  lastModified?: string;
  invocations: number | null;
  errors: number | null;
  avgDuration: number | null;
}
export interface Bucket {
  total: number;
  bytes: number;
  prefixes: Record<string, { count: number; bytes: number }>;
  newest: { key: string; size: number; modified: string }[];
  partial: boolean;
}
export interface Summary {
  region: string;
  stack: string;
  now: string;
  outputs: Record<string, string>;
  tokens: { label: string; scope: string }[];
  lambdas: LambdaFn[];
  facts: null | { total: number; byStatus: Record<string, number>; byCategory: Record<string, number> };
  bucket: Pick<Bucket, 'total' | 'bytes'> | null;
  local?: { folder: string; serverPath?: string; health: boolean };
  availability?: { outputs: boolean; lambdas: boolean; metrics: boolean; facts: boolean };
}
export interface Fact {
  id: string;
  category: string;
  status: string;
  statement: string;
  confidence?: string;
  updatedAt: string;
  supersedes?: string;
  supersededBy?: string;
  assertedBy: string;
  provenance: { source: string; evidence?: string; basis?: string; origin?: string; observedAt?: string; lastVerifiedAt?: string };
  validFrom?: string;
  expiresAt?: string;
  revision?: string;
  kind?: string;
  sensitivity?: string;
  subject?: string;
  attribute?: string;
  value?: string;
  disputes?: string[];
  dependsOn?: string[];
  conflicts?: { factId: string; statement: string; reason: string }[];
}
export type Action = 'edit' | 'approve' | 'reject' | 'retract';
export interface Security {
  reportedAt?: number;
  count: number;
  dependabot: {
    enabled: boolean;
    error?: string;
    alerts: { severity: string; pkg: string; summary: string; fixedIn?: string; pr?: string; prNumber?: number; url: string }[];
  };
  npm: {
    summary: { total: number } | null;
    vulnerabilities: { name: string; severity: string; via: string[]; fixAvailable: string; url?: string }[];
  };
  prsAvailable: boolean;
  prs: { number: number; title: string; url: string }[];
}
export interface Schema { metrics: string[]; workouts: string[]; sources: string[] }
export interface QueryResult { ok: true; columns: string[]; rows: string[][]; scannedBytes: number; engineMs: number }
