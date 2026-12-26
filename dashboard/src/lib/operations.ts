import { decodeTime } from 'ulid';
import { appName, sourceName } from '../../../src/core/words.ts';
import { backupRepo, timeZone } from './settings.ts';

export interface Source {
  name: string; newestMs: number | null; ok: boolean; maxAgeHours: number; hint: string;
}
export interface Sources { results: Source[]; report: string; checked: number }
export interface Backup { reportedAt?:number; enabled: boolean; published: number; size: number; tag: string }
export const backupUrl = backupRepo && `https://github.com/${backupRepo}`;
export function backupStatus(data: Pick<Backup,'enabled'|'published'> | null, now: number) {
  if (!data || !Number.isFinite(data.published) || data.published > now + 60_000) return 'Unavailable';
  if (!data.enabled) return 'Paused';
  return now-data.published > 8*86400000 ? 'Overdue' : 'On schedule';
}
export function errorSummary(values: (number|null)[]) {
  if (!values.length || values.every(x => x === null)) return 'Unavailable';
  const total = values.reduce<number>((n,v) => n + (v ?? 0),0);
  return values.includes(null) ? total ? `At least ${total}` : 'Partial data' : String(total);
}
const stamp = new Intl.DateTimeFormat('en-NZ',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone});
export const localStamp = (ms:number) => stamp.format(ms);
export function age(ms:number) {
  const minutes = Math.floor(ms/60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 2880) return `${Math.floor(minutes/60)} h ${minutes%60} min ago`;
  return `${Math.floor(minutes/1440)} days ago`;
}
/** Judged now, not when it was checked, so a tab left open still turns overdue. */
export const late = (s: Source, now: number) => !s.ok || s.newestMs === null || now - s.newestMs > s.maxAgeHours * 3600000;
export function ago(ms: number) {
  const minutes = Math.floor(ms / 60000), hours = Math.floor(minutes / 60);
  if (minutes < 1) return 'just now';
  if (hours < 1) return `${minutes} min ago`;
  return hours < 48 ? `${hours} h ago` : `${Math.floor(hours / 24)} days ago`;
}
export const lastSeen = (s: Source, now: number) => s.newestMs === null ? 'not seen lately' : ago(now - s.newestMs);

export interface Problem { kind: 'source' | 'backup' | 'errors'; name: string; title: string; detail: string }
/** Everything broken that the owner can fix. Something that couldn't be checked isn't listed: it isn't known to be broken. */
export function problems({ sources, backup, errors, now }: {
  sources: Source[]; backup: Pick<Backup, 'enabled' | 'published'> | null; errors: (number | null)[]; now: number;
}): Problem[] {
  const list: Problem[] = sources.filter(s => late(s, now)).map(s => {
    const name = sourceName(s.name), seen = lastSeen(s, now);
    return { kind: 'source', name, title: `${name} stopped arriving`, detail: `${s.newestMs === null ? 'Not seen lately' : `Last seen ${seen}`}. ${s.hint}` };
  });
  const state = backupStatus(backup, now);
  if (backup && (state === 'Paused' || state === 'Overdue')) list.push({ kind: 'backup', name: 'Backup', title: `Backup ${state.toLowerCase()}`, detail: `Last encrypted copy saved ${ago(now - backup.published)}.` });
  if (errors.some(e => e)) {
    const total = errorSummary(errors);
    list.push({ kind: 'errors', name: 'Errors', title: `${total} ${total === '1' ? 'error' : 'errors'} in the last 24 hours`, detail: 'Something failed in AWS. System shows which part.' });
  }
  return list;
}
export function homeHeading(waiting: number, broken: number, checked: boolean) {
  const things = `${broken} ${broken === 1 ? 'thing' : 'things'} to fix`;
  const facts = `${waiting} ${waiting === 1 ? 'fact' : 'facts'}`;
  if (waiting) return broken ? `${facts} to review, ${things}` : `${facts} waiting for you`;
  return broken ? things : checked ? 'All caught up' : 'Nothing waiting for you';
}

/** A fact's ID is a ULID, so it holds when the fact was suggested. */
function suggestedAt(id: string) {
  try { return decodeTime(id); } catch { return null; }
}
/** One row per app that can suggest facts, busiest first. Several keys can belong to one app. */
export function appActivity(tokens: { label: string; scope: string }[], facts: { id: string; assertedBy: string; status: string }[]) {
  const apps = new Map<string, { name: string; suggested: number; approved: number; last: number | null }>();
  const row = (label: string) => {
    const name = appName(label);
    if (!apps.has(name)) apps.set(name, { name, suggested: 0, approved: 0, last: null });
    return apps.get(name)!;
  };
  for (const t of tokens) if (t.scope === 'mcp') row(t.label);
  for (const f of facts) {
    if (!f.assertedBy.startsWith('agent:')) continue;
    const app = row(f.assertedBy.slice(6)), at = suggestedAt(f.id);
    app.suggested++;
    if (f.status === 'active') app.approved++;
    if (at !== null && at > (app.last ?? 0)) app.last = at;
  }
  return [...apps.values()].sort((a, b) => b.suggested - a.suggested);
}
const functions: Record<string,string> = {
  ReviewFunction: 'Review', McpFunction: 'MCP', IngestFunction: 'Ingest',
  FreshnessFunction: 'Freshness', HostedDashboard: 'Dashboard', GoogleProxy: 'Google sign-in', BucketNotificationsHandler: 'Bucket notifications'
};
export function functionLabel(full: string) {
  const key = Object.keys(functions).find(prefix => full.startsWith('PersonalMemory-' + prefix));
  return (key && functions[key]) || full;
}