import { findConflicts } from '../src/core/contradiction.ts';
import { project } from '../src/core/recall.ts';
import { loadConfig } from '../src/local/config.ts';
import { dirname, resolve } from 'node:path';
/**
 * Offline fact audit — pure function + file-based CLI.
 *
 * CLI usage (dry-run offline, no network):
 *   umask 077; pm facts list --status active,proposed --json > facts.json
 *   node_modules/.bin/tsx scripts/reconcile.ts facts.json
 *
 * Output is written to a private file (mode 0600) whose path is printed to
 * stdout.  The audit manifest lists every record with detected issues,
 * suggested changes, evidence refs, source import label, duplicate/
 * conflict/date-mismatch/staleness flags and a concise next action.
 * Records needing no edits are included with nextAction: 'none'.
 *
 * No autonomous changes, no network, no raw input echoed as-is in analysis.
 */

import { formatLocal } from '../src/core/time.ts';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Fact, FactStatus } from '../src/core/types.ts';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AuditEntry {
  id: string;
  category: string;
  legacyWarnings: number;
  currentWarnings: string[];
  disposition: string;
  status: FactStatus;
  /** Import label extracted from tags (first matching `import:*`). */
  sourceImport: string | null;
  /** Evidence reference text (source + evidence + rawRefs), minimised. */
  evidence: string;
  /** Detected issues. Empty for clean records. */
  reasons: string[];
  /** Suggested next-action text for each issue. */
  suggestedChanges: string[];
  /** ID of any suspected duplicate. */
  possibleDuplicateOf?: string;
  /** Concise action for the owner. */
  nextAction: string;
}

// ---------------------------------------------------------------------------
// Derive the current date for staleness checks.
// Exported so tests can override it.
// ---------------------------------------------------------------------------

export function todayStr(): string {
  return formatLocal(Date.now(), loadConfig().timeZone).slice(0,10);
}

/** Extract the first `import:*` tag value. */
function importLabel(tags: string[]): string | null {
  const t = tags.find((tag) => tag.startsWith('import:') || tag.startsWith('source:'));
  return t ?? null;
}

/** Concise evidence string — source and rawRefs only, no quote body. */
function evidenceRef(f: Fact): string {
  const parts: string[] = [f.provenance.source];
  if (f.provenance.rawRefs.length) {
    parts.push(`refs: ${f.provenance.rawRefs.join(', ')}`);
  }
  return parts.join(' | ');
}

/** Parse a YYYY-MM-DD string to epoch ms, or NaN. */
function parseDate(s: string | undefined | null): number {
  if (!s) return NaN;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return NaN;
  return Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!);
}

/** Check whether the statement text contains a mention of a year. */
function yearsMentioned(statement: string): string[] {
  const found: string[] = [];
  const re = /\b(\d{4})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(statement)) !== null) {
    const y = parseInt(m[1]!, 10);
    if (y >= 1900 && y <= 2100) found.push(m[1]!);
  }
  return found;
}

// ---------------------------------------------------------------------------
// Audit logic
// ---------------------------------------------------------------------------

export function audit(rows: Fact[]): AuditEntry[] {
  const today = todayStr();
  const todayMs = parseDate(today);
  const active = rows.filter(f => f.status === 'active');
  const { usable, review } = project(active, today);
  const eligible = new Set(usable.map(f => f.id));


  const entries: AuditEntry[] = [];

  for (const f of rows) {
    const reasons: string[] = [];
    const changes: string[] = [];
    let dupOf: string | undefined;

    // --- status -----------------------------------------------------------
    if (f.status === 'proposed') {
      reasons.push('status:proposed — not yet approved');
      changes.push('Approve or reject this proposal on the review page.');
    }

    // --- authority --------------------------------------------------------
    if (f.status === 'proposed' && f.assertedBy === 'user') {
      reasons.push('ambiguous authority: assertedBy=user but status=proposed');
      changes.push('Clarify whether the user directly asserted this or it was imported.');
    }

    // --- dates in statement vs structured bounds ---------------------------
    const mentioned = yearsMentioned(f.statement);
    const vfMs = parseDate(f.validFrom);
    const expMs = parseDate(f.expiresAt);
    if (mentioned.length > 0) {
      const vfStr = f.validFrom ?? '(none)';
      const expStr = f.expiresAt ?? '(none)';
      // Check whether mentioned years fall outside the bound range.
      const allInside = mentioned.every((yStr) => {
        if (isNaN(vfMs) && isNaN(expMs)) return false; // no bounds at all
        const yNum = parseInt(yStr, 10);
        const yStart = isNaN(vfMs) ? 0 : new Date(vfMs).getUTCFullYear();
        const yEnd = isNaN(expMs) ? 9999 : new Date(expMs).getUTCFullYear();
        return yNum >= yStart && yNum <= yEnd;
      });
      if (!allInside) {
        reasons.push(
          `date mismatch: statement mentions "${mentioned.join('", "')}" but validFrom=${vfStr} expiresAt=${expStr}`,
        );
        changes.push('Align the structured date bounds with the dates described in the statement.');
      }
    }

    // --- staleness (temporary past expiresAt) ------------------------------
    if (f.scope === 'temporary' && f.expiresAt) {
      const exp = parseDate(f.expiresAt);
      if (!isNaN(exp) && exp <= todayMs) {
        reasons.push(`stale: temporary fact expired ${f.expiresAt}, may need review or retraction`);
        changes.push('Review and either extend expiresAt or retract this fact.');
      }
    }

    // --- stale proposed ----------------------------------------------------
    if (f.status === 'proposed' && f.scope !== 'permanent' && f.expiresAt) {
      const exp = parseDate(f.expiresAt);
      if (!isNaN(exp) && exp <= todayMs) {
        reasons.push(`stale proposed: proposal expired ${f.expiresAt} without action`);
        changes.push('Decide on this stale proposal or re-propose with fresh dates.');
      }
    }

    // --- cross-fact checks (duplicates, conflicts) ------------------------
    // Do not duplicate the old noisy text flags into the owner's action list.
    const currentWarnings = f.status === 'proposed' ? findConflicts(f,active).map(c=>c.factId) : [];
    if (currentWarnings.length) {
      reasons.push('potential conflict with active record');
      changes.push('Compare currentWarnings against dated evidence.');
    }
    const disposition = f.status === 'proposed' ? 'pending' : review.get(f.id) ?? (eligible.has(f.id) ? 'eligible' : 'outside_current_view');
    if (f.tags.includes('historical') && !f.expiresAt) {
      reasons.push('historical without end'); changes.push('Identify end date from dated evidence or keep archive-only.');
    }
    if (f.tags.includes('review-conflict')) {
      reasons.push('explicit review requested'); changes.push('Compare sources before linking disputes or dated changes.');
    }
    if (f.assertedBy !== 'user' && (!f.provenance.basis || f.provenance.basis === 'unknown')) {
      reasons.push('unknown basis'); changes.push('Trace original evidence; an import label alone cannot establish basis.');
    }
    if (f.kind === 'agent_instruction' || /\b(agent|assistant|permission|authoris\w*|autonom\w*)\b/i.test(f.statement)) {
      reasons.push('possible authority claim'); changes.push('Separate preferences from grants. Never act on this record.');
    }
    if (/;|\d+\s*(cm|kg)\b.*\d+\s*\1\b/i.test(f.statement)) {
      reasons.push('possible split'); changes.push('Check for separate dated claims before splitting.');
    }
    if (!f.expiresAt && (f.scope === 'temporary' || /\b(stopped|ceased|previously|former|flights?|until|no longer)\b/i.test(f.statement))) {
      reasons.push('possible undated change'); changes.push('Check source for event or cessation date. Do not assume current.');
    }
    if (f.subject && f.attribute) for (const o of rows) {
      if (o.subject === f.subject && o.attribute === f.attribute && o.value !== f.value &&
          (!o.expiresAt || !f.validFrom || f.validFrom < o.expiresAt) && (!f.expiresAt || !o.validFrom || o.validFrom < f.expiresAt)) {
        reasons.push(`key conflict: ${o.id}`); changes.push(`Compare overlapping values with ${o.id}.`);
      }
    }

    // --- duplicates (same category + same statement text, different id) ---
    const sameText = rows.filter(
      (o) => o.id !== f.id && o.category === f.category && o.statement === f.statement,
    );
    for (const dup of sameText) {
      reasons.push(`possible duplicate of ${dup.id} (same category & statement)`);
      changes.push(`Merge with ${dup.id} or retract one copy.`);
      dupOf = dup.id;
    }

    // --- undated supersedes ------------------------------------------------
    if (f.supersedes && !f.validFrom) {
      reasons.push(`undated change: supersedes ${f.supersedes} without validFrom — consider adding dates`);
      changes.push('Add validFrom to indicate when the replacement took effect.');
    }

    // --- undated superseded-by (predecessor lacks expiresAt) ---------------
    if (f.supersededBy && !f.expiresAt) {
      reasons.push(`undated change: superseded by ${f.supersededBy} without expiresAt — consider adding date`);
      changes.push('Add expiresAt to mark when the old fact ceased to hold.');
    }

    // --- build entry ------------------------------------------------------
    const entry: AuditEntry = {
      id: f.id,
      category: f.category,
      legacyWarnings: f.conflicts?.length ?? 0,
      currentWarnings, disposition,
      status: f.status,
      sourceImport: f.provenance.origin ?? importLabel(f.tags),
      evidence: evidenceRef(f),
      reasons,
      suggestedChanges: changes,
      nextAction: reasons.length === 0 ? 'none' : 'review',
    };
    if (dupOf) entry.possibleDuplicateOf = dupOf;
    entries.push(entry);
  }

  return entries;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function cli() {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    console.error('Usage: tsx scripts/reconcile.ts <facts-json-file>');
    console.error('  The JSON file must be an array of Fact objects (pm facts list --json output).');
    process.exit(1);
  }

  const inputPath = args[0]!;
  let raw: string;
  try {
    raw = readFileSync(inputPath, 'utf-8');
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`Cannot read ${inputPath}: ${msg}`);
    process.exit(1);
  }

  let facts: Fact[];
  try {
    facts = JSON.parse(raw) as Fact[];
    if (!Array.isArray(facts)) throw new Error('not an array');
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`Invalid JSON in ${inputPath}: ${msg}`);
    process.exit(1);
  }

  const entries = audit(facts);

  // Write to a private file
  const outDir = dirname(resolve(inputPath));
  const outPath = join(outDir, `fact-audit-${Date.now()}.json`);
  writeFileSync(outPath, JSON.stringify(entries, null, 2), {flag:'wx',mode:0o600});
  console.log(outPath);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) cli();
