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
export const sinceHours = (s: Source, now: number) => s.newestMs === null ? 'not seen' : `${Math.max(0, Math.round((now - s.newestMs) / 3600000))} h ago`;
const functions: Record<string,string> = {
  ReviewFunction: 'Review', McpFunction: 'MCP', IngestFunction: 'Ingest',
  FreshnessFunction: 'Freshness', BucketNotificationsHandler: 'Bucket notifications'
};
export function functionLabel(full: string) {
  const key = Object.keys(functions).find(prefix => full.startsWith('PersonalMemory-' + prefix));
  return (key && functions[key]) || full;
}