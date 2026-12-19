import { describe, expect, it } from 'vitest';
import type { Fact } from '../src/core/types.ts';
import { audit } from '../scripts/reconcile.ts';

// ---------------------------------------------------------------------------
// Synthetic facts that exercise every detection category in the brief. Every
// record tests *some* issue path; a clean record is included explicitly.
// ---------------------------------------------------------------------------

/** A well-formed active fact with no issues. */
const clean: Fact = {
  id: 'F_CLEAN',
  category: 'preferences',
  statement: 'Prefers dark mode everywhere.',
  status: 'active',
  assertedBy: 'user',
  validFrom: '2026-06-01',
  expiresAt: null,
  confidence: 'high',
  scope: 'permanent',
  recordedAt: '2026-06-01T12:00:00.000Z',
  updatedAt: '2026-06-01T12:00:00.000Z',
  tags: ['import:app-settings'],
  provenance: { source: 'mcp:propose_fact', evidence: 'User stated in settings migration.', rawRefs: ['raw/settings/1.json'] },
};

/** Proposed fact with ambiguous authority and a date-in-name not in structured bounds. */
const proposedNoDates: Fact = {
  id: 'F_PROPOSED',
  category: 'work',
  statement: 'Switched to project Luna in March 2026.',
  status: 'proposed',
  assertedBy: 'agent:claude-code',
  confidence: 'medium',
  scope: 'permanent',
  recordedAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
  tags: ['import:conversation-2026-11'],
  provenance: { source: 'mcp:propose_fact', evidence: 'Based on Nov conversation logs.', rawRefs: ['raw/chats/nov26.json'] },
};

/** Active fact where statement mentions a date that conflicts with structured bounds. */
const dateMismatch: Fact = {
  id: 'F_DATEMISMATCH',
  category: 'time-and-places',
  statement: 'Lived in Springfield from 2020 to 2023.',
  status: 'active',
  assertedBy: 'agent:import-v1',
  validFrom: '2021-01-01',
  expiresAt: '2024-12-31',
  confidence: 'high',
  scope: 'temporary',
  recordedAt: '2026-06-01T12:00:00.000Z',
  updatedAt: '2026-06-01T12:00:00.000Z',
  tags: ['import:apple-health'],
  provenance: { source: 'interpreter:import-v1', evidence: 'Parsed from health export.', rawRefs: ['raw/export/locations.json'] },
};

/** Temporary fact past its expiresAt — stale. */
const staleTemporary: Fact = {
  id: 'F_STALE',
  category: 'goals',
  statement: 'Running goal: 5 km under 25 min by June 2026.',
  status: 'active',
  assertedBy: 'user',
  expiresAt: '2026-06-30',
  confidence: 'high',
  scope: 'temporary',
  recordedAt: '2026-01-01T12:00:00.000Z',
  updatedAt: '2026-01-01T12:00:00.000Z',
  tags: ['import:apple-health'],
  provenance: { source: 'user', evidence: 'User stated goal in Jan.', rawRefs: [] },
};

/** Duplicate of F_CLEAN on statement and category but different id. */
const duplicateOfClean: Fact = {
  id: 'F_DUP_CLEAN',
  category: 'preferences',
  statement: 'Prefers dark mode everywhere.',
  status: 'active',
  assertedBy: 'user',
  validFrom: '2026-06-01',
  expiresAt: null,
  confidence: 'high',
  scope: 'permanent',
  recordedAt: '2026-07-01T12:00:00.000Z',
  updatedAt: '2026-07-01T12:00:00.000Z',
  tags: ['import:manual-entry'],
  provenance: { source: 'mcp:propose_fact', evidence: 'Duplicate entry.', rawRefs: [] },
};

/** An active fact that has a conflicts array (review-conflict). */
const hasConflictRecord: Fact = {
  id: 'F_CONFLICT',
  category: 'training',
  statement: 'Trains at Riverside Gym.',
  status: 'active',
  assertedBy: 'user',
  validFrom: '2026-01-01',
  expiresAt: null,
  confidence: 'medium',
  scope: 'permanent',
  recordedAt: '2026-01-15T12:00:00.000Z',
  updatedAt: '2026-01-15T12:00:00.000Z',
  tags: ['import:health-kit'],
  provenance: { source: 'interpreter:health-v1', evidence: 'Gym location.', rawRefs: [] },
  conflicts: [
    { factId: 'F_OTHER_GYM', statement: 'Trains at Harbour Gym.', category: 'training', reason: 'Both claim current gym.' },
  ],
};

/** Undated supersedes chain — A supersedes B but neither has validFrom. */
const supersedesUndated: Fact = {
  id: 'F_UNDATED_A',
  category: 'nutrition',
  statement: 'Current meal prep service is Example Kitchen.',
  status: 'active',
  assertedBy: 'agent:claude-code',
  supersedes: 'F_UNDATED_B',
  confidence: 'medium',
  scope: 'permanent',
  recordedAt: '2026-11-01T12:00:00.000Z',
  updatedAt: '2026-11-01T12:00:00.000Z',
  tags: ['import:conversation-2026-11'],
  provenance: { source: 'mcp:propose_fact', evidence: 'Changed from HelloFresh.', rawRefs: [] },
};

// ---------------------------------------------------------------------------

describe('audit', () => {
  it('returns each input record with an audit entry', () => {
    const result = audit([clean]);
    expect(result).toHaveLength(1);
    expect(result[0]).toHaveProperty('id', 'F_CLEAN');
  });

  it('includes records needing no edits with a clean status', () => {
    const result = audit([clean]);
    const entry = result.find((r) => r.id === 'F_CLEAN')!;
    expect(entry.nextAction).toBe('none');
    expect(entry.reasons).toHaveLength(0);
  });

  it('flags proposed facts as unapproved', () => {
    const result = audit([clean, proposedNoDates]);
    const entry = result.find((r) => r.id === 'F_PROPOSED')!;
    expect(entry.reasons).toContain('status:proposed — not yet approved');
  });

  it('detects dates in statement that differ from structured bounds', () => {
    const result = audit([clean, dateMismatch]);
    const entry = result.find((r) => r.id === 'F_DATEMISMATCH')!;
    expect(entry.reasons).toContain('date mismatch: statement mentions "2020", "2023" but validFrom=2021-01-01 expiresAt=2024-12-31');
  });

  it('flags stale temporary facts past their expiresAt', () => {
    const result = audit([clean, staleTemporary]);
    const entry = result.find((r) => r.id === 'F_STALE')!;
    expect(entry.reasons).toContain('stale: temporary fact expired 2026-06-30, may need review or retraction');
  });

  it('detects possible duplicate statements within same category', () => {
    const result = audit([clean, duplicateOfClean]);
    const entry = result.find((r) => r.id === 'F_DUP_CLEAN')!;
    expect(entry.reasons).toContain('possible duplicate of F_CLEAN (same category & statement)');
  });

  it('retains the legacy count without directing the owner to old conflicts', () => {
    const result = audit([clean, hasConflictRecord]);
    const entry = result.find((r) => r.id === 'F_CONFLICT')!;
    expect(entry.legacyWarnings).toBe(1);
    expect(entry.currentWarnings).toEqual([]);
  });

  it('flags undated supersedes as a split candidate', () => {
    const result = audit([clean, supersedesUndated]);
    const entry = result.find((r) => r.id === 'F_UNDATED_A')!;
    expect(entry.reasons).toContain('undated change: supersedes F_UNDATED_B without validFrom — consider adding dates');
  });

  it('extracts source import label from tags', () => {
    const result = audit([clean, proposedNoDates]);
    const entry = result.find((r) => r.id === 'F_PROPOSED')!;
    expect(entry.sourceImport).toBe('import:conversation-2026-11');
  });

  it('includes evidence reference in the output', () => {
    const result = audit([clean]);
    const entry = result.find((r) => r.id === 'F_CLEAN')!;
    expect(entry.evidence).toBeDefined();
    expect(entry.evidence).toContain('raw/settings/1.json');
  });

  it('provides a suggested change for each issue', () => {
    const result = audit([clean, staleTemporary]);
    const entry = result.find((r) => r.id === 'F_STALE')!;
    expect(entry.suggestedChanges).toContain('Review and either extend expiresAt or retract this fact.');
  });

  it('handles empty input', () => {
    const result = audit([]);
    expect(result).toEqual([]);
  });
});
it('flags missing evidence, policy, historical state and compound claims without leaking prose',()=>{
  const [row]=audit([{...clean, assertedBy:'agent:demo',tags:['review-conflict','historical'],statement:'Agent may spend; previously 170 cm and now 175 cm.'}]);
  expect(row?.reasons.join(' ')).toMatch(/unknown basis/);
  expect(row?.reasons.join(' ')).toMatch(/authority/);
  expect(row?.reasons.join(' ')).toMatch(/historical/);
  expect(row?.reasons.join(' ')).toMatch(/split/);
  expect(JSON.stringify(row)).not.toContain('Agent may spend');
});
it('separates legacy warning counts from current links and flags source hints',()=>{
  const row=audit([{...clean,status:'proposed',conflicts:[{factId:'missing',statement:'obsolete',category:'work',reason:'old'}]}])[0]!;
  expect(row.legacyWarnings).toBe(1);
  expect(row.currentWarnings).toEqual([]);
  expect(row.reasons.join(' ')).not.toContain('missing');
});
