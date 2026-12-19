import { it, expect } from 'vitest';
import { backupStatus, errorSummary, age, localStamp } from '../dashboard/src/lib/operations.ts';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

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
