import type { Fact, FactEvent } from './types.ts';
import { withDefaults } from './fact-metadata.ts';

/**
 * Pure state machine for facts. The same function validates a new event
 * before it is written and replays the log during a rebuild, so the index can
 * never reach a state the log does not explain.
 *
 *   proposed --approve--> active --retract--> retracted
 *       \                    \
 *        --reject--> rejected  --(a newer fact that supersedes it goes active)--> superseded
 *
 * A proposal can supersede another proposal: the wrong fact is corrected
 * before it is ever approved. The supersede still waits for the owner to
 * approve the correction, exactly as it does for an active fact.
 *
 * `asserted` (only the owner can do this) creates a fact that is active at once.
 */
export type FactState = Map<string, Fact>;

export class TransitionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TransitionError';
  }
}

/** Returns the facts the event changes, without mutating state. Throws TransitionError if invalid. */
export function transition(state: FactState, e: FactEvent): Fact[] {
  const current = state.get(e.factId);
  switch (e.type) {
    case 'fact.proposed':
    case 'fact.asserted': {
      if (current) throw new TransitionError(`Fact ${e.factId} already exists`);
      if (!e.fact || e.fact.id !== e.factId) throw new TransitionError(`Event ${e.eventId} is missing its fact`);
      const status = e.type === 'fact.asserted' ? 'active' : 'proposed';
      const created: Fact = withDefaults({ ...e.fact, status, updatedAt: e.at });
      if (!created.supersedes) return [created];
      const target = requireSupersedable(state, created.supersedes);
      // A proposal changes nothing else: the supersede waits for the owner to
      // approve this fact, whether the target is active or still pending.
      if (status === 'proposed') return [created];
      return [created, { ...target, status: 'superseded', supersededBy: created.id, previouslyActive: target.status === 'active', updatedAt: e.at }];
    }
    case 'fact.edited_and_approved':
    case 'fact.approved': {
      if (!current) throw new TransitionError(`Fact ${e.factId} not found`);
      if (current.status !== 'proposed') throw new TransitionError(`Fact ${e.factId} is ${current.status}, not proposed`);
      const approved: Fact = withDefaults({ ...current, status: 'active', updatedAt: e.at });
      if (e.type === 'fact.edited_and_approved') {
        const edit = e.edit;
        if (e.by !== 'user' || !edit?.statement?.trim() || edit.statement.length > 1000) {
          throw new TransitionError('Enter a statement of up to 1,000 characters.');
        }
        if (current.attribute !== undefined) {
          if (!edit.value?.trim() || edit.value.length > 300) {
            throw new TransitionError('Enter a matching value of up to 300 characters.');
          }
          approved.value = edit.value;
        } else if (edit.value !== undefined) {
          throw new TransitionError('This proposal has no structured value.');
        }
        approved.statement = edit.statement;
        // Proposal warnings describe the original wording only.
        delete approved.conflicts;
      }
      if (!current.supersedes) return [approved];
      const target = requireSupersedable(state, current.supersedes);
      return [approved, { ...target, status: 'superseded', supersededBy: current.id, previouslyActive: target.status === 'active', updatedAt: e.at }];
    }
    case 'fact.rejected': {
      if (!current) throw new TransitionError(`Fact ${e.factId} not found`);
      if (current.status !== 'proposed') throw new TransitionError(`Fact ${e.factId} is ${current.status}, not proposed`);
      return [{ ...current, status: 'rejected', updatedAt: e.at }];
    }
    case 'fact.retracted': {
      if (!current) throw new TransitionError(`Fact ${e.factId} not found`);
      if (current.status !== 'active') throw new TransitionError(`Fact ${e.factId} is ${current.status}, not active`);
      return [{ ...current, status: 'retracted', updatedAt: e.at }];
    }
    default: {
      const never: never = e.type;
      throw new TransitionError(`Unknown event type ${String(never)}`);
    }
  }
}

function requireSupersedable(state: FactState, id: string): Fact {
  const target = state.get(id);
  if (!target) throw new TransitionError(`Superseded fact ${id} not found`);
  // A pending fact can be corrected too: the wrong proposal is superseded
  // when the correction is approved.
  if (target.status !== 'active' && target.status !== 'proposed') {
    throw new TransitionError(`Fact ${id} is ${target.status}; only an active or proposed fact can be superseded`);
  }
  return target;
}

export function apply(state: FactState, e: FactEvent): void {
  for (const f of transition(state, e)) state.set(f.id, f);
}

export interface FoldResult {
  state: FactState;
  /** Events the state machine refused. A healthy log has none. */
  skipped: { eventId: string; error: string }[];
}

/** Replays events in eventId order. */
export function fold(events: Iterable<FactEvent>): FoldResult {
  const state: FactState = new Map();
  const skipped: FoldResult['skipped'] = [];
  const sorted = [...events].sort((a, b) => (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0));
  for (const e of sorted) {
    try {
      apply(state, e);
    } catch (err) {
      if (!(err instanceof TransitionError)) throw err;
      skipped.push({ eventId: e.eventId, error: err.message });
    }
  }
  return { state, skipped };
}
