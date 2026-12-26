import type { Action, Bucket, Fact, QueryResult, Schema, Security, Summary } from './types';

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    signal: AbortSignal.timeout(path === 'athena' ? 120000 : 30000),
    ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  });
  if (response.status === 401 && location.protocol === 'https:') { location.replace('/'); throw new Error('Sign in again.'); }
  const data = await response.json();
  if (!response.ok || (data?.ok === false && path !== 'freshness')) throw new Error(data?.error || response.statusText);
  return data;
}
export const summary = () => request<Summary>('summary');
export const bucket = () => request<Bucket | null>('bucket');
export const facts = () => request<Fact[]>('facts');
export const schema = () => request<Schema>('schema');
export const health = () => request<import('../../../src/core/health-days').Health>('health');
export const security = (force = false) => request<Security>(force ? 'security?force=1' : 'security');
export const backup = () => request<import('./operations').Backup>('backup');
export const freshness = () => request<import('./operations').Sources>('freshness', {});
export const athena = (sql: string) => request<QueryResult>('athena', { sql });
export const action = (id: string, action: Action, reason?: string, edit?: { statement: string; value?: string }) =>
  request<{ ok: true }>('action', { id, action, reason, ...edit });
