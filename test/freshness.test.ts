import { describe, expect, it } from 'vitest';
import { ulid } from 'ulid';
import { checkFreshness, checksFromEnv, checksToEnv, DEFAULT_CHECKS, formatReport, selectChecks, type FreshnessCheck } from '../src/monitor/freshness.ts';
import { rawKey } from '../src/storage/raw.ts';
import { localDeps } from '../src/local/deps.ts';
import { tempDir } from './helpers.ts';

const NOW = Date.parse('2026-12-18T23:00:00Z'); // 12:00 on 19 Dec in Auckland
const H = 3_600_000;
const TZ = 'Pacific/Auckland';

async function seed(opts: { pushAgoH?: number; stepsAgoH?: number; sleepAgoH?: number; transcriptAgoH?: number; metaOnlyAgoH?: number }) {
  const deps = localDeps(tempDir());
  const at = (h: number) => NOW - h * H;
  if (opts.pushAgoH !== undefined) await deps.blobs.put(rawKey('apple-health-shortcuts', ulid(at(opts.pushAgoH)), 'json', at(opts.pushAgoH)), '{}');
  if (opts.metaOnlyAgoH !== undefined) {
    // A large-upload request that never got its body: the sidecar alone is not a push.
    const k = rawKey('apple-health-shortcuts', ulid(at(opts.metaOnlyAgoH)), 'json', at(opts.metaOnlyAgoH)).replace(/\.json\.gz$/, '.upload.meta.json');
    await deps.blobs.put(k, '{}');
  }
  if (opts.transcriptAgoH !== undefined) {
    const k = rawKey('transcripts/claude-code', ulid(at(opts.transcriptAgoH)), 'jsonl', at(opts.transcriptAgoH));
    await deps.blobs.put(k, 'x');
    await deps.blobs.put(k.replace(/\.jsonl\.gz$/, '.meta.json'), '{}');
  }
  const rows = [];
  if (opts.stepsAgoH !== undefined) rows.push({ metric: 'step_count', units: 'count', tsMs: at(opts.stepsAgoH), qty: 100, fields: '{}', source: 'Watch', ingestId: ulid(NOW) });
  if (opts.sleepAgoH !== undefined) rows.push({ metric: 'sleep_analysis', units: 'hr', tsMs: at(opts.sleepAgoH), qty: 1, fields: '{"value":"Core"}', source: '', ingestId: ulid(NOW) });
  if (rows.length) await deps.series.write(ulid(NOW), rows, [], "test");
  return deps;
}

const byName = (r: Awaited<ReturnType<typeof checkFreshness>>) => Object.fromEntries(r.results.map((x) => [x.name, x]));

describe('freshness check', () => {
  it('passes when every source has recent data', async () => {
    const deps = await seed({ pushAgoH: 5, stepsAgoH: 6, sleepAgoH: 13, transcriptAgoH: 20 });
    const report = await checkFreshness(deps, { now: NOW, timeZone: TZ });
    expect(report.stale).toEqual([]);
    expect(byName(report).steps).toMatchObject({ ok: true, ageHours: 6 });
    expect(byName(report)['shortcuts-push']!.newest).toBe('2026-12-19 07:00:00');
  });

  it('flags a skipped 07:00 run the same day, and says when data last arrived', async () => {
    // Yesterday's push at 07:00, today's missing: 29 hours by 12:00.
    const deps = await seed({ pushAgoH: 29, stepsAgoH: 30, sleepAgoH: 13, transcriptAgoH: 2 });
    const report = await checkFreshness(deps, { now: NOW, timeZone: TZ });
    expect(report.stale).toEqual(['shortcuts-push']);
    expect(byName(report)['shortcuts-push']).toMatchObject({ ok: false, ageHours: 29, maxAgeHours: 28 });
    expect(byName(report).steps!.ok).toBe(true); // samples up to 06:00 yesterday are within 36 h
  });

  it('tolerates one night without the watch but flags two', async () => {
    const one = await checkFreshness(await seed({ pushAgoH: 5, stepsAgoH: 6, sleepAgoH: 37, transcriptAgoH: 2 }), { now: NOW, timeZone: TZ });
    expect(one.stale).toEqual([]);
    const two = await checkFreshness(await seed({ pushAgoH: 5, stepsAgoH: 6, sleepAgoH: 61, transcriptAgoH: 2 }), { now: NOW, timeZone: TZ });
    expect(two.stale).toEqual(['sleep']);
  });

  it('treats a source with nothing in its look-back window as stale, with no age', async () => {
    const report = await checkFreshness(await seed({}), { now: NOW, timeZone: TZ });
    expect(report.stale.sort()).toEqual(DEFAULT_CHECKS.map((c) => c.name).sort());
    expect(byName(report).transcripts).toMatchObject({ ok: false, newestMs: null, ageHours: null });
  });

  it('ignores upload sidecars and transcript metadata without a body', async () => {
    const deps = await seed({ metaOnlyAgoH: 1, stepsAgoH: 6, sleepAgoH: 13 });
    const k = rawKey('transcripts/claude-code', ulid(NOW - H), 'jsonl', NOW - H).replace(/\.jsonl\.gz$/, '.meta.json');
    await deps.blobs.put(k, '{}');
    const report = await checkFreshness(deps, { now: NOW, timeZone: TZ });
    expect(report.stale.sort()).toEqual(['shortcuts-push', 'transcripts']);
  });

  it('finds the newest object across UTC day folders', async () => {
    // 23 h ago is the previous UTC day; the check must look in more than today's folder.
    const deps = await seed({ pushAgoH: 23 });
    const checks: FreshnessCheck[] = [DEFAULT_CHECKS.find((c) => c.name === 'shortcuts-push')!];
    expect((await checkFreshness(deps, { now: NOW, timeZone: TZ, checks })).results[0]).toMatchObject({ ok: true, ageHours: 23 });
  });

  it('counts pending proposals and points the email at the review page', async () => {
    const deps = await seed({ pushAgoH: 5, stepsAgoH: 6, sleepAgoH: 13, transcriptAgoH: 2 });
    await deps.facts.propose({ category: 'preferences', statement: 'A thing worth knowing.', source: 'test' }, 'agent:claude-code');
    const report = await checkFreshness(deps, { now: NOW, timeZone: TZ, reviewUrl: 'https://review.example' });
    expect(report.pendingProposals).toBe(1);
    const { subject, body } = formatReport(report);
    expect(subject).toBe('Personal Memory: 1 fact waiting for you');
    expect(body).toContain('1 fact waiting for you: https://review.example');
  });

  it('says nothing about proposals when there are none', async () => {
    const report = await checkFreshness(await seed({ pushAgoH: 5, stepsAgoH: 6, sleepAgoH: 13, transcriptAgoH: 2 }), { now: NOW, timeZone: TZ });
    expect(report.pendingProposals).toBe(0);
    expect(formatReport(report).body).not.toContain('waiting');
  });

  it('formats a short email naming each stale source and what to do', async () => {
    const report = await checkFreshness(await seed({ pushAgoH: 29, stepsAgoH: 30, sleepAgoH: 13, transcriptAgoH: 2 }), { now: NOW, timeZone: TZ });
    const { subject, body } = formatReport(report);
    expect(subject).toBe('Personal Memory: 1 source overdue (shortcuts-push)');
    expect(body).toContain('shortcuts-push: OVERDUE, last at 2026-12-18 07:00:00 (29 h ago, limit 28 h)');
    expect(body).toContain('steps: ok');
    expect(body).toMatch(/Shortcut/);
    expect(subject.length).toBeLessThan(100); // SNS email subjects must stay under 100 characters
  });
});

describe('choosing freshness checks', () => {
  const names = (checks: FreshnessCheck[]) => checks.map((c) => c.name);

  it('runs every check unless the owner chose some', () => {
    expect(names(selectChecks())).toEqual(['shortcuts-push', 'steps', 'sleep', 'transcripts']);
    expect(names(checksFromEnv(undefined))).toEqual(names(DEFAULT_CHECKS));
  });

  it('keeps only the chosen checks, for a store without an iPhone or without Claude Code', () => {
    expect(names(selectChecks(['transcripts']))).toEqual(['transcripts']);
    expect(names(selectChecks(['sleep', 'steps']))).toEqual(['steps', 'sleep']);
  });

  it('an empty list runs none, so only waiting proposals are emailed', async () => {
    expect(selectChecks([])).toEqual([]);
    expect(checksToEnv([])).toBe('none');
    expect(checksFromEnv('none')).toEqual([]);
    const report = await checkFreshness(await seed({}), { now: NOW, timeZone: TZ, checks: [] });
    expect(report.stale).toEqual([]);
  });

  it('offers a Health Connect check that only runs when named', () => {
    expect(names(selectChecks())).not.toContain('health-connect-push');
    expect(names(selectChecks(['health-connect-push', 'transcripts']))).toEqual(['transcripts', 'health-connect-push']);
  });

  it('round-trips through the Lambda environment', () => {
    expect(checksToEnv(['transcripts', 'steps'])).toBe('steps,transcripts');
    expect(names(checksFromEnv('steps,transcripts'))).toEqual(['steps', 'transcripts']);
  });

  it('refuses a name it does not know, so a typo does not silence an alert', () => {
    expect(() => selectChecks(['step'])).toThrow(/Unknown freshness check: step/);
    expect(() => checksFromEnv('shortcuts-push,nope')).toThrow(/nope/);
  });
});
