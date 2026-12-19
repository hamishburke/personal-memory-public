import { formatLocal } from './time.ts';
import { isCalendarDate } from './fact-metadata.ts';
import { rankObjective } from './search.ts';
import type { Fact } from './types.ts';

// Conservative legacy review hints, never interpreted as permissions or dates.
function authorityLike(f: Fact): boolean {
  return f.kind === 'agent_instruction' || f.tags.some(t => /^agent[-_]instruction$/.test(t)) ||
    (/\b(agent|assistant|autonomously|autonomous)\b/i.test(f.statement) &&
     /\b(purchases?|spend|approval|permission|pausing|authority|authorised|without asking)\b/i.test(f.statement));
}

/** A projection over the approved index, never an event or a status mutation. */
export function project(rows: Fact[], day: string, zone = 'Pacific/Auckland') {
  const index = new Map(rows.map(f => [f.id, f]));
  const candidates: Fact[] = [];
  for (const row of rows) {
    if (row.status === 'superseded') continue;
    let f = row;
    const seen = new Set<string>();
    while (f.status !== 'proposed' && f.revision === 'change' && f.validFrom && day < f.validFrom && f.supersedes) {
      const prior = index.get(f.supersedes);
      if (!prior?.previouslyActive || prior.supersededBy !== f.id || seen.has(prior.id)) break;
      seen.add(prior.id);
      f = prior;
    }
    candidates.push(f);
  }
  const effective = candidates.filter(f => {
    if (f.tags.includes('historical') && !f.expiresAt) return false;
    if (f.expiresAt != null && (!isCalendarDate(f.expiresAt) || day >= f.expiresAt)) return false;
    if (f.validFrom != null) return isCalendarDate(f.validFrom) && f.validFrom <= day;
    // Recording gives an earliest safe recall date, not an asserted start date.
    const recorded = Date.parse(f.recordedAt);
    return Number.isFinite(recorded) && formatLocal(recorded, zone).slice(0, 10) <= day;
  });

  // Only owner-approved explicit links can block recall. Heuristic warnings
  // and proposals never invalidate approved evidence.
  const approved = effective.filter(f => f.status !== 'proposed');
  const ids = new Set(approved.map(f => f.id));
  const review = new Map<string, 'disputed' | 'check_premise' | 'review_conflict' | 'not_authority' | 'needs_dates'>();
  const children = new Map<string, string[]>();
  for (const f of approved) {
    if (f.tags.includes('review-conflict')) review.set(f.id, 'review_conflict');
    if (authorityLike(f)) {
      review.set(f.id, 'not_authority');
    }
    const booking = f.category === 'time-and-places' && /\b(booked|booking|itinerary)\b/i.test(f.statement);
    if ((f.scope === 'temporary' || f.kind === 'event' || booking) && !f.expiresAt && !review.has(f.id)) {
      review.set(f.id, 'needs_dates');
    }
    for (const other of f.disputes ?? []) {
      if (!ids.has(other)) continue;
      review.set(f.id, 'disputed');
      review.set(other, 'disputed');
    }
    for (const parent of f.dependsOn ?? []) {
      if (!ids.has(parent) && !review.has(f.id)) review.set(f.id, 'check_premise');
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent)!.push(f.id);
    }
  }
  // Map iteration visits newly added keys; each descendant is marked once.
  for (const id of review.keys()) {
    for (const child of children.get(id) ?? []) {
      if (!review.has(child)) review.set(child, 'check_premise');
    }
  }
  return { usable: effective.filter(f => !review.has(f.id)), review };

}

export const shortlist = rankObjective;
