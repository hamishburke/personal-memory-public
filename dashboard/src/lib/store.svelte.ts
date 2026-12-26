import * as api from './api';
import { from } from '../../../src/core/words';
import { appColours } from './colours';
import { appActivity } from './operations';
import { local } from './settings';
import { live } from './live.svelte';
import type { Tab } from './routes';
import type { Bucket, Fact, Summary } from './types';

export const app = $state({
  tab: 'Home' as Tab,
  summary: null as Summary | null,
  facts: [] as Fact[], bucket: null as Bucket | null,
  loadingBucket: false, bucketAt: -1, busy: false, error: '', saving: false, factsError: '', notice: '',
  filters: { state: 'active', category: '', from: '', search: '' },
  expanded: '', lit: '', prefix: '', lambdaState: '', errorsOnly: false,
  sources: null as import('./operations').Sources | null,
  backup: null as import('./operations').Backup | null,
  checking: false, checkingBackup: false, settled: false, editing: 0, lastRead: 0, now: Date.now(), revision: 0
});

/** Kept here so going to another tab and back shows them straight away. */
export const health = live(() => api.health());
export const security = live(api.security);

const colours = $derived(appColours([...appActivity(app.summary?.tokens ?? [], app.facts).map(a => a.name), ...app.facts.map(f => from(f.assertedBy))]));
/** An app's colour, the same everywhere it appears. */
export const colourOf = (name: string) => colours.get(name);

export function showFacts(state = '', category = '', id = '', from = '') {
  app.filters = { state, category, from, search: '' };
  app.expanded = id;
  app.tab = 'Facts';
}
export async function refresh() {
  if (app.busy) return;
  app.busy = true;
  void Promise.all([checkSources(), checkBackup()]).then(() => { app.settled = true; });
  app.error = '';
  const [summary, facts] = await Promise.allSettled([api.summary(), api.facts()]);
  app.summary = summary.status === 'fulfilled' ? summary.value : null;
  app.facts = facts.status === 'fulfilled' ? facts.value : [];
  app.factsError = facts.status === 'rejected' ? local ? 'Facts unavailable. Open “Open Personal Memory” in your memory folder again.' : 'Facts unavailable. Check your AWS sign-in and permissions, then refresh.' : '';
  app.error = [!local && summary.status === 'rejected' && 'Stack unavailable. Check dashboard access and refresh.', app.factsError].filter(Boolean).join(' · ');
  if (!app.facts.some(f => f.id === app.expanded)) app.expanded = '';
  app.now = app.lastRead = Date.now();
  app.revision++;
  app.busy = false;
}
const mark = (facts: Fact[]) => facts.map(f => f.id + f.status + f.updatedAt).sort().join();
/** Shows a new suggestion soon after an app makes it, without disturbing a page you're using. Only for a folder on this computer, where looking is free. */
export async function lookAgain() {
  if (app.busy || app.saving || app.editing) return;
  try {
    const facts = await api.facts();
    if (app.busy || app.saving || app.editing) return;
    if (app.factsError || mark(facts) !== mark(app.facts)) await refresh();
    else app.lastRead = Date.now();
  } catch { /* The app may be restarting. The page keeps what it has and looks again. */ }
}
export async function loadBucket() {
  const revision = app.revision;
  app.loadingBucket = true;
  try {
    const result = await api.bucket();
    if (revision === app.revision) app.bucket = result;
  } catch { if (revision === app.revision) app.bucket = null; }
  finally { if (revision === app.revision) { app.loadingBucket = false; app.bucketAt = revision; } }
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
  if (local || app.checking) return;
  app.checking = true;
  try { app.sources = await api.freshness(); }
  catch { app.sources = null; }
  finally { app.now = Date.now(); app.checking = false; }
}
export async function checkBackup() {
  if (local || app.checkingBackup) return;
  app.checkingBackup = true;
  try { app.backup = await api.backup(); }
  catch { app.backup = null; }
  finally { app.now = Date.now(); app.checkingBackup = false; }
}
