import * as api from './api';
import type { Bucket, Fact, Summary } from './types';

export const tabs = ['Overview', 'Lambdas', 'Storage & uploads', 'Facts & graph', 'Athena', 'Security', 'Connections'] as const;
export const app = $state({
  tab: 'Overview' as typeof tabs[number],
  summary: null as Summary | null,
  facts: [] as Fact[], bucket: null as Bucket | null,
  loadingBucket: false, busy: false, error: '', saving: false, factsError: '', notice: '',
  filters: { state: 'active', category: '', search: '' },
  expanded: '', prefix: '', lambdaState: '', errorsOnly: false,
  sources: null as import('./operations').Sources | null,
  backup: null as import('./operations').Backup | null,
  checking: false, checkingBackup: false, lastRead: 0, now: Date.now(), revision: 0
});

export function showFacts(state = '', category = '', id = '') {
  app.filters = { state, category, search: '' };
  app.expanded = id;
  app.tab = 'Facts & graph';
}
export async function refresh() {
  if (app.busy) return;
  app.busy = true;
  void checkSources();
  void checkBackup();
  app.error = '';
  const [summary, facts] = await Promise.allSettled([api.summary(), api.facts()]);
  app.summary = summary.status === 'fulfilled' ? summary.value : null;
  app.bucket = null;
  app.facts = facts.status === 'fulfilled' ? facts.value : [];
  app.factsError = facts.status === 'rejected' ? 'Facts unavailable. Check your AWS sign-in and permissions, then refresh.' : '';
  app.error = [summary.status === 'rejected' && 'Stack unavailable. Check dashboard access and refresh.', app.factsError].filter(Boolean).join(' · ');
  if (!app.facts.some(f => f.id === app.expanded)) app.expanded = '';
  app.now = app.lastRead = Date.now();
  app.revision++;
  app.busy = false;
}
export async function loadBucket() {
  const revision = app.revision;
  app.loadingBucket = true;
  try {
    const result = await api.bucket();
    if (revision === app.revision) app.bucket = result;
  } catch { if (revision === app.revision) app.bucket = null; }
  finally { if (revision === app.revision) app.loadingBucket = false; }
}

export async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    return `${label} copied.`;
  } catch {
    return `Could not copy ${label}. Check clipboard permissions.`;
  }
}
export async function checkSources() {
  if (app.checking) return;
  app.checking = true;
  try { app.sources = await api.freshness(); }
  catch { app.sources = null; }
  finally { app.now = Date.now(); app.checking = false; }
}
export async function checkBackup() {
  if (app.checkingBackup) return;
  app.checkingBackup = true;
  try { app.backup = await api.backup(); }
  catch { app.backup = null; }
  finally { app.now = Date.now(); app.checkingBackup = false; }
}
