/**
 * Contradiction detection: two statements about the same thing that cannot
 * both be true. Advisory only. A proposal that contradicts an active fact is
 * recorded with the conflict and still goes to the owner, who decides.
 *
 * Two rules, both deliberately small:
 *
 *   1. Opposing values. The statements pick different values of the same
 *      dimension (how he buys groceries: in person vs click and collect),
 *      and they are about the same subject.
 *   2. Negation. One statement says "no longer" where the other does not,
 *      and they are about the same subject.
 *
 * The dimension table is a table, not a model: it covers what the store
 * actually holds, and adding a dimension is one entry.
 */
import { contentTokens, sharedTokens } from './similarity.ts';
import type { Fact, FactConflict } from './types.ts';

interface Dimension {
  /** How the conflict is described to the owner. */
  name: string;
  values: { label: string; terms: string[] }[];
}

const DIMENSIONS: Dimension[] = [
  {
    name: 'how he buys groceries',
    values: [
      { label: 'in person', terms: ['in person', 'in store', 'in-store', 'at the store', 'in the store', 'physically'] },
      { label: 'click and collect', terms: ['click and collect', 'click & collect', 'click-and-collect', 'click collect'] },
      { label: 'delivered', terms: ['home delivery', 'delivered', 'delivery', 'delivers'] },
    ],
  },
];

/** Phrases that turn a statement into its opposite. */
const NEGATIONS = ['no longer', 'no more', 'never', 'not', "doesn't", 'does not', "don't", 'stopped', 'quit'];

/** Lower case, punctuation to spaces, padded so a phrase matches whole words. */
function normaliseText(s: string): string {
  return ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
}

function matchValue(statement: string, dimension: Dimension): { label: string; tokens: Set<string> } | null {
  const text = normaliseText(statement);
  for (const value of dimension.values) {
    for (const term of value.terms) {
      if (text.includes(normaliseText(term))) return { label: value.label, tokens: contentTokens(term) };
    }
  }
  return null;
}

function isNegated(statement: string): boolean {
  const text = normaliseText(statement);
  return NEGATIONS.some((n) => text.includes(normaliseText(n)));
}

/** Do the two statements talk about the same thing, ignoring the values? */
function sameSubject(a: string, b: string, ignoreA: Set<string>, ignoreB: Set<string>): boolean {
  const ta = contentTokens(a);
  const tb = contentTokens(b);
  for (const t of ta) {
    if (ignoreA.has(t) || ignoreB.has(t)) continue;
    if (tb.has(t)) return true;
  }
  return false;
}

interface StructuredKey {
  subject: string;
  attribute: string;
  value: string;
}

function structuredKey(f: Pick<Fact, 'subject' | 'attribute' | 'value'>): StructuredKey | null {
  if (!f.subject || !f.attribute || !f.value) return null;
  return { subject: f.subject, attribute: f.attribute, value: f.value };
}

function validityOverlaps(
  a: Pick<Fact, 'validFrom' | 'expiresAt'>,
  b: Pick<Fact, 'validFrom' | 'expiresAt'>,
): boolean {
  const aStart = a.validFrom ?? '0000-01-01';
  const aEnd = a.expiresAt ?? '9999-12-31';
  const bStart = b.validFrom ?? '0000-01-01';
  const bEnd = b.expiresAt ?? '9999-12-31';
  return aStart < bEnd && bStart < aEnd;
}

function structuredContradiction(
  a: Pick<Fact, 'subject' | 'attribute' | 'value' | 'validFrom' | 'expiresAt'>,
  b: Pick<Fact, 'subject' | 'attribute' | 'value' | 'validFrom' | 'expiresAt'>,
): string | null {
  const ka = structuredKey(a);
  const kb = structuredKey(b);
  if (!ka || !kb) return null;
  if (ka.subject !== kb.subject || ka.attribute !== kb.attribute || ka.value === kb.value) return null;
  if (!validityOverlaps(a, b)) return null;
  return `same ${ka.subject}/${ka.attribute} but different values: ${ka.value} vs ${kb.value}`;
}

/**
 * Why two statements look like they cannot both be true, or null if they
 * can. Pure: the same two statements always give the same answer.
 */
export function contradictionReason(
  a: string,
  b: string,
  left?: Pick<Fact, 'subject' | 'attribute' | 'value' | 'validFrom' | 'expiresAt'>,
  right?: Pick<Fact, 'subject' | 'attribute' | 'value' | 'validFrom' | 'expiresAt'>,
): string | null {
  if (left && right) {
    if (!validityOverlaps(left, right)) return null;
    if (structuredKey(left) && structuredKey(right)) return structuredContradiction(left, right);
  }
  for (const dimension of DIMENSIONS) {
    const va = matchValue(a, dimension);
    const vb = matchValue(b, dimension);
    if (va && vb && va.label !== vb.label && sameSubject(a, b, va.tokens, vb.tokens)) {
      return `different "${dimension.name}": ${va.label} vs ${vb.label}`;
    }
  }
  const positive = (s: string) => NEGATIONS.reduce((text, term) =>
    text.replace(normaliseText(term), ' '), normaliseText(s)).trim();
  if (isNegated(a) !== isNegated(b) && sharedTokens(a, b) >= 2 && positive(a) === positive(b)) {
    return 'one statement says no longer, the other does not';
  }
  return null;
}

/** The active facts a new statement contradicts. */
export function findConflicts(
  candidate: Pick<Fact, 'statement' | 'subject' | 'attribute' | 'value' | 'validFrom' | 'expiresAt'>,
  facts: Fact[],
): FactConflict[] {
  const out: FactConflict[] = [];
  for (const f of facts) {
    const reason = contradictionReason(candidate.statement, f.statement, candidate, f);
    if (reason) out.push({ factId: f.id, statement: f.statement, category: f.category, reason });
  }
  return out;
}
