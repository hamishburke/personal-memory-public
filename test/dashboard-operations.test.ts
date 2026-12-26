import { it, expect } from 'vitest';
import { ago, appActivity, homeHeading, problems, backupStatus, errorSummary, age, localStamp } from '../dashboard/src/lib/operations.ts';
import { resolve, routes } from '../dashboard/src/lib/routes.ts';
import { appColours } from '../dashboard/src/lib/colours.ts';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { decodeTime } from 'ulid';

it('never hides errors behind a missing CloudWatch series', () => {
  expect(errorSummary([])).toBe('Unavailable');
  expect(errorSummary([null, 0])).toBe('Partial data');
  expect(errorSummary([null, 3])).toBe('At least 3');
  expect(errorSummary([0,0])).toBe('0');
});
it('distinguishes unavailable, disabled and late backups', () => {
  expect(backupStatus(null, 1)).toBe('Unavailable');
  expect(backupStatus({enabled:false, published:1}, 2)).toBe('Paused');
  expect(backupStatus({enabled:true, published:1}, 9*86400000)).toBe('Overdue');
  expect(backupStatus({enabled:true, published:1}, 2)).toBe('On schedule');
  expect(age(59_000)).toBe('Just now');
  expect(localStamp(Date.parse('2026-12-18T11:24:16Z'))).toContain('19 Dec');
});
it('returns structured results even for a completely stale store', () => {
  const dir = mkdtempSync(join(tmpdir(),'pm-check-'));
  try {
    const raw = execFileSync(process.execPath,['--import','tsx','src/cli/pm.ts','freshness','--json'],{env:{...process.env,PM_DATA_DIR:dir,PM_CONFIG:join(dir,'empty')}});
    const report = JSON.parse(raw.toString());
    expect(report.results.length).toBeGreaterThan(0);
    expect(report.results.every((r:{ok:boolean})=>!r.ok)).toBe(true);
    expect(report.stale).toContain('steps');
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
it('keeps function labels short without guessing unknown resource names', async () => {
  const { functionLabel } = await import('../dashboard/src/lib/operations.ts');
  expect(functionLabel('PersonalMemory-BucketNotificationsHandler050a0587b-a')).toBe('Bucket notifications');
  expect(functionLabel('PersonalMemory-McpFunctionF370A1F8-a')).toBe('MCP');
  expect(functionLabel('Other')).toBe('Other');
});

const now = Date.parse('2026-12-27T00:00:00Z');
const hours = (n: number) => now - n * 3600000;
const source = (name: string, age: number | null, maxAgeHours: number) => ({
  name, newestMs: age === null ? null : hours(age), ok: age !== null && age <= maxAgeHours, maxAgeHours, hint: `Fix ${name}`,
});
it('never says all is well while a source, the backup or a function needs the owner', () => {
  const quiet = { sources: [source('steps', 13, 36)], backup: { enabled: true, published: hours(24) }, errors: [0, 0], now };
  expect(problems(quiet)).toEqual([]);
  expect(problems({ ...quiet, sources: [source('sleep', 61, 48)] })).toMatchObject([{ kind: 'source', title: 'Sleep stopped arriving', detail: 'Last seen 2 days ago. Fix sleep' }]);
  expect(problems({ ...quiet, backup: { enabled: false, published: hours(24) } })).toMatchObject([{ kind: 'backup', title: 'Backup paused' }]);
  expect(problems({ ...quiet, errors: [null, 3] })).toMatchObject([{ kind: 'errors', title: 'At least 3 errors in the last 24 hours' }]);
  expect(problems({ ...quiet, errors: [1] })[0]!.title).toBe('1 error in the last 24 hours');
  // Not being able to look isn't a fault in the store.
  expect(problems({ sources: [], backup: null, errors: [null], now })).toEqual([]);
});
it('heads the page with what is left to do, and only claims what was checked', () => {
  expect(homeHeading(0, 0, true)).toBe('All caught up');
  expect(homeHeading(0, 0, false)).toBe('Nothing waiting for you');
  expect(homeHeading(1, 0, true)).toBe('1 fact waiting for you');
  expect(homeHeading(0, 1, true)).toBe('1 thing to fix');
  expect(homeHeading(3, 2, true)).toBe('3 facts to review, 2 things to fix');
});
it('counts what each app suggested and what was kept, under one name per app', () => {
  // ULIDs, so the ID says when it was suggested.
  const older = '01KD0000000000000000000000', newer = '01KE0000000000000000000000';
  const rows = appActivity([{ label: 'chatgpt-web', scope: 'mcp' }, { label: 'codex', scope: 'mcp' }, { label: 'phone', scope: 'ingest' }], [
    { id: older, assertedBy: 'agent:chatgpt', status: 'active' },
    { id: newer, assertedBy: 'agent:chatgpt-web', status: 'rejected' },
    { id: newer, assertedBy: 'user', status: 'active' },
  ]);
  expect(rows).toEqual([
    { name: 'ChatGPT', suggested: 2, approved: 1, last: decodeTime(newer) },
    { name: 'codex', suggested: 0, approved: 0, last: null },
  ]);
  expect(appActivity([], [{ id: 'not-a-ulid', assertedBy: 'agent:x', status: 'active' }])).toEqual([{ name: 'x', suggested: 1, approved: 1, last: null }]);
});
it('gives a source’s age in words', () => {
  expect(ago(20 * 60000)).toBe('20 min ago');
  expect(ago(-5000)).toBe('just now');
  expect(ago(13.4 * 3600000)).toBe('13 h ago');
  expect(ago(61 * 3600000)).toBe('2 days ago');
});
it('gives each app one steady colour, and never the pink that means something is wrong', () => {
  const colours = appColours(['hermes', 'Claude', 'codex', 'Claude', 'You']);
  expect(new Set(colours.values()).size).toBe(4);
  expect(appColours(['You', 'codex', 'hermes', 'Claude']).get('hermes')).toBe(colours.get('hermes'));
  expect([...appColours(['a', 'b', 'c', 'd', 'constructor']).values()]).not.toContain('#ffdcd4');
  expect(appColours(['constructor']).get('constructor')).toMatch(/^#/);
});
it('opens every address the dashboard has ever had', () => {
  expect(resolve('#overview')).toEqual({ tab: 'Home' });
  expect(resolve('#lambda')).toEqual({ tab: 'System', section: 'functions' });
  expect(resolve('#storage')).toEqual({ tab: 'System', section: 'files' });
  expect(resolve('#security')).toEqual({ tab: 'System', section: 'security' });
  expect(resolve('#query')).toEqual({ tab: 'Health', section: 'ask' });
  for (const [tab, route] of Object.entries(routes)) expect(resolve('#' + route)).toEqual({ tab });
  expect(resolve('#constructor')).toEqual({ tab: 'Home' });
});
