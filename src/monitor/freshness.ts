import { decodeTime } from 'ulid';
import type { FactService } from '../core/fact-service.ts';
import { formatLocal } from '../core/time.ts';
import type { BlobStore } from '../storage/blob.ts';
import type { SeriesStore } from '../storage/series.ts';

/**
 * "Did anything stop?" One check per source: when did its newest data
 * arrive (raw objects, dated by their ULID) or what is its newest sample
 * (series rows). Reads key names and derived rows only, never raw bodies.
 */
export type FreshnessCheck =
  | { name: string; kind: 'raw'; prefix: string; suffixes: string[]; maxAgeHours: number; hint: string }
  | { name: string; kind: 'metric'; metric: string; maxAgeHours: number; hint: string };

/**
 * Tuned for a 07:00 Shortcut and a midday check: a skipped run is flagged
 * the same day, one night without the watch is not, two nights are.
 */
export const DEFAULT_CHECKS: FreshnessCheck[] = [
  {
    name: 'shortcuts-push',
    kind: 'raw',
    prefix: 'raw/apple-health-shortcuts/',
    suffixes: ['.json.gz', '.upload.json'],
    maxAgeHours: 28,
    hint: 'The 07:00 Shortcut did not reach the server. Open Shortcuts, run "Push health" by hand, and check the automation is still on.',
  },
  {
    name: 'steps',
    kind: 'metric',
    metric: 'step_count',
    maxAgeHours: 36,
    hint: 'Pushes arrive but carry no steps. Check the Steps block in the Shortcut and that the phone or watch is recording.',
  },
  {
    name: 'sleep',
    kind: 'metric',
    metric: 'sleep_analysis',
    maxAgeHours: 48,
    hint: 'No sleep for two nights. Either the watch was off, or the Sleep block in the Shortcut stopped working.',
  },
  {
    name: 'transcripts',
    kind: 'raw',
    prefix: 'raw/transcripts/claude-code/',
    suffixes: ['.jsonl.gz'],
    maxAgeHours: 72,
    hint: 'No Claude Code session saved in 3 days. If you used Claude Code, run `node ~/.config/personal-memory/push-transcript.mjs --status`.',
  },
];

/**
 * The checks to run, by name. Each check assumes a source (an iPhone
 * Shortcut, Claude Code), so a store that doesn't use that source leaves its
 * check out with `freshnessChecks` in deploy.config.json. Undefined means all
 * of them; an empty list means none, so only waiting proposals are emailed.
 */
export function selectChecks(names?: readonly string[]): FreshnessCheck[] {
  if (names === undefined) return DEFAULT_CHECKS;
  const known = new Set(KNOWN_CHECKS.map((c) => c.name));
  const unknown = names.filter((n) => !known.has(n));
  if (unknown.length) throw new Error(`Unknown freshness check: ${unknown.join(', ')}. Known: ${[...known].join(', ')}.`);
  return KNOWN_CHECKS.filter((c) => names.includes(c.name));
}

/** The list as the Lambda gets it in PM_FRESHNESS_CHECKS: comma-separated, or `none`. */
export function checksToEnv(names: readonly string[]): string {
  const checks = selectChecks(names);
  return checks.length ? checks.map((c) => c.name).join(',') : 'none';
}

/** Reads PM_FRESHNESS_CHECKS. Unset means every check, as before the setting existed. */
export function checksFromEnv(value: string | undefined): FreshnessCheck[] {
  if (value === undefined || value === '') return DEFAULT_CHECKS;
  if (value.trim() === 'none') return [];
  return selectChecks(value.split(',').map((n) => n.trim()).filter(Boolean));
}

/**
 * Checks for other sources. Off unless named in `freshnessChecks`, so a store
 * that never used them isn't told every day that they're overdue.
 */
export const OPTIONAL_CHECKS: FreshnessCheck[] = [
  {
    name: 'health-connect-push',
    kind: 'raw',
    prefix: 'raw/health-connect/',
    suffixes: ['.json.gz'],
    maxAgeHours: 36,
    hint: 'Nothing from Health Connect for a day and a half. Open the Health Connect Webhook app on the phone, check its last sync and that background sync is on.',
  },
];

const KNOWN_CHECKS = [...DEFAULT_CHECKS, ...OPTIONAL_CHECKS];

export interface FreshnessResult {
  name: string;
  ok: boolean;
  newestMs: number | null;
  /** Local time in the store's time zone. */
  newest: string | null;
  ageHours: number | null;
  maxAgeHours: number;
  hint: string;
}

export interface FreshnessReport {
  checkedAt: string;
  timeZone: string;
  results: FreshnessResult[];
  /** Names of the failing checks. */
  stale: string[];
  /** Fact proposals waiting for the owner to approve or reject them. */
  pendingProposals: number;
  /** Where the owner reviews them, when the deployment knows its URL. */
  reviewUrl?: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const lookbackDays = (maxAgeHours: number) => Math.ceil(maxAgeHours / 24) + 1;

async function newestRaw(blobs: BlobStore, check: Extract<FreshnessCheck, { kind: 'raw' }>, now: number): Promise<number | null> {
  let newest: number | null = null;
  // Raw keys are raw/<source>/YYYY/MM/DD/<ULID>.<ext> by UTC date, so list only the recent day folders.
  for (let i = 0; i <= lookbackDays(check.maxAgeHours); i++) {
    const d = new Date(now - i * DAY).toISOString();
    for await (const key of blobs.list(`${check.prefix}${d.slice(0, 4)}/${d.slice(5, 7)}/${d.slice(8, 10)}/`)) {
      if (!check.suffixes.some((s) => key.endsWith(s))) continue;
      const id = key.slice(key.lastIndexOf('/') + 1).split('.')[0]!;
      let t: number;
      try {
        t = decodeTime(id);
      } catch {
        continue;
      }
      if (t <= now && (newest === null || t > newest)) newest = t;
    }
  }
  return newest;
}

async function newestMetric(series: SeriesStore, check: Extract<FreshnessCheck, { kind: 'metric' }>, now: number): Promise<number | null> {
  const rows = await series.queryMetrics({ metric: check.metric, fromMs: now - lookbackDays(check.maxAgeHours) * DAY, toMs: now });
  let newest: number | null = null;
  for (const r of rows) if (r.tsMs <= now && (newest === null || r.tsMs > newest)) newest = r.tsMs;
  return newest;
}

export async function checkFreshness(
  deps: { blobs: BlobStore; series: SeriesStore; facts?: FactService },
  opts: { now?: number; timeZone: string; checks?: FreshnessCheck[]; reviewUrl?: string },
): Promise<FreshnessReport> {
  const now = opts.now ?? Date.now();
  const results: FreshnessResult[] = [];
  for (const check of opts.checks ?? DEFAULT_CHECKS) {
    const newestMs = check.kind === 'raw' ? await newestRaw(deps.blobs, check, now) : await newestMetric(deps.series, check, now);
    const ageHours = newestMs === null ? null : Math.round(((now - newestMs) / HOUR) * 10) / 10;
    results.push({
      name: check.name,
      ok: ageHours !== null && ageHours <= check.maxAgeHours,
      newestMs,
      newest: newestMs === null ? null : formatLocal(newestMs, opts.timeZone),
      ageHours,
      maxAgeHours: check.maxAgeHours,
      hint: check.hint,
    });
  }
  // The count only: no statement text, so nothing an agent wrote reaches an email.
  const pendingProposals = deps.facts ? (await deps.facts.list({ statuses: ['proposed'] })).length : 0;
  return {
    checkedAt: formatLocal(now, opts.timeZone),
    timeZone: opts.timeZone,
    results,
    stale: results.filter((r) => !r.ok).map((r) => r.name),
    pendingProposals,
    reviewUrl: opts.reviewUrl,
  };
}

/** Plain-text email. Ages and times only: no health values. */
export function formatReport(report: FreshnessReport): { subject: string; body: string } {
  const n = report.stale.length;
  const subject = n
    ? `Personal Memory: ${n} source${n === 1 ? '' : 's'} overdue (${report.stale.join(', ')})`.slice(0, 99)
    : report.pendingProposals > 0
      ? `Personal Memory: ${report.pendingProposals} fact${report.pendingProposals === 1 ? '' : 's'} waiting for you`.slice(0, 99)
      : 'Personal Memory: every source is up to date';
  const lines = report.results.map((r) => {
    const when = r.newest === null ? 'nothing found in the look-back window' : `last at ${r.newest} (${r.ageHours} h ago, limit ${r.maxAgeHours} h)`;
    return r.ok ? `${r.name}: ok, ${when}` : `${r.name}: OVERDUE, ${when}\n  ${r.hint}`;
  });
  if (report.pendingProposals > 0) {
    lines.push(
      `${report.pendingProposals} fact${report.pendingProposals === 1 ? '' : 's'} waiting for you${report.reviewUrl ? `: ${report.reviewUrl}` : ''}`,
    );
  }
  const body = [`Checked at ${report.checkedAt} (${report.timeZone}).`, '', ...lines, '', 'Sent by the daily freshness check in the PersonalMemory stack.'].join('\n');
  return { subject, body };
}
