import { type FactState, fold, transition } from './facts.ts';
import { contradictionReason, findConflicts } from './contradiction.ts';
import { project } from './recall.ts';
import { isCalendarDate, validateConfidence, validateExpiresAt, validateScope, withDefaults } from './fact-metadata.ts';
import { isoNow, newId } from './ids.ts';
import { searchFacts, type Scored } from './search.ts';
import { NEAR_DUPLICATE_THRESHOLD, similarity } from './similarity.ts';
import type {
  Category,
  Confidence,
  Fact,
  FactConflict,
  FactEvent,
  FactEventType,
  FactKind,
  FactStatus,
  Scope,
  Sensitivity,
} from './types.ts';
import { FACT_KINDS, SENSITIVITIES } from './types.ts';
import type { FactIndex } from '../storage/fact-index.ts';
import type { FactLog } from '../storage/fact-log.ts';

export interface NewFact {
  category: Category;
  statement: string;
  subject?: string;
  attribute?: string;
  value?: string;
  kind?: FactKind;
  sensitivity?: Sensitivity;
  validFrom?: string;
  /** ISO date (YYYY-MM-DD) after which the statement no longer holds. */
  expiresAt?: string | null;
  /** How sure the proposer is. Reads as 'medium' when unset. */
  confidence?: Confidence;
  /** How long the fact is meant to hold. Reads as 'permanent' when unset. */
  scope?: Scope;
  supersedes?: string;
  dependsOn?: string[];
  disputes?: string[];
  revision?: Fact['revision'];
  tags?: string[];
  evidence?: string;
  basis?: Fact['provenance']['basis'];
  origin?: string;
  observedAt?: string;
  lastVerifiedAt?: string;
  sessionRef?: string;
  rawRefs?: string[];
  model?: string;
  prompt?: string;
  /** Active facts this fact appears to contradict. Computed by propose(); advisory. */
  conflicts?: FactConflict[];
  /** What wrote it, e.g. "mcp:propose_fact" or "cli". */
  source: string;
}

export interface ListFilter {
  refreshWarnings?: boolean;
  /** Default: active only. */
  statuses?: FactStatus[];
  categories?: Category[];
}

interface SearchOptions {
  rank?: typeof searchFacts;
  categories?: Category[];
  day?: string;
  zone?: string;
  archive?: boolean;
  includeProposed?: boolean;
  limit?: number;
  caller?: string;
}

/**
 * The write path for the interpreted layer. Every change is validated by the
 * state machine, appended to the log (the canonical copy), then applied to
 * the index (a view). If the index write fails, the log still has the event
 * and `rebuild()` brings the index back in line.
 */
export class FactService {
  constructor(
    private readonly log: FactLog,
    private readonly index: FactIndex,
  ) {}

  /**
   * Agents only ever propose. Identical pending proposals are returned rather
   * than duplicated; a proposal that merely repeats an existing fact in other
   * words is refused. A proposal that contradicts an active fact is still
   * proposed, with the conflict recorded on it.
   */
  async propose(input: NewFact, by: string): Promise<{ fact: Fact; duplicate: boolean }> {
    const statement = input.statement.trim();
    const meta = validateMetadata(input);
    const norm = normalise(statement);
    const pending = await this.list({ statuses: ['proposed', 'active'] });
    // Retain idempotency across clients without quoting someone else's text.
    const visible = pending.filter(f => !(input.attribute && f.attribute &&
      (input.attribute !== f.attribute || input.subject !== f.subject || input.value !== f.value)));
    const same = visible.find((f) => f.category === input.category && normalise(f.statement) === norm &&
      !(input.revision === 'change' && input.supersedes === f.id && input.validFrom !== f.validFrom));
    if (same) return { fact: same, duplicate: true };
    // A near-duplicate is refused, unless it contradicts the fact it repeats:
    // a correction is not a copy.
    const near = visible.find(
      (f) =>
        f.id !== input.supersedes && !input.disputes?.includes(f.id) &&
        similarity(statement, f.statement) >= NEAR_DUPLICATE_THRESHOLD &&
        !contradictionReason(statement, f.statement),
    );
    if (near) {
      throw new Error(
        `Near-duplicate of fact ${near.id}. Use supersedes: "${near.id}" only for a verified replacement.`,
      );
    }
    // Contradictions with active facts are recorded on the proposal, not acted
    // on: the owner decides.
    const conflicts = findConflicts(
      {
        statement,
        subject: input.subject,
        attribute: input.attribute,
        value: input.value,
        validFrom: input.validFrom,
        expiresAt: meta.expiresAt,
      },
      pending.filter((f) => f.status === 'active'),
    );
    const [fact] = await this.create('fact.proposed', { ...input, ...meta, conflicts }, by);
    return { fact: fact!, duplicate: false };
  }

  /** Owner-only: creates an active fact directly. */
  async assert(input: NewFact, by = 'user'): Promise<Fact> {
    const [fact] = await this.create('fact.asserted', input, by);
    return fact!;
  }

  approve(id: string, by = 'user', reason?: string): Promise<Fact[]> {
    return this.change('fact.approved', id, by, reason);
  }

  /** Owner-only. One log entry keeps the correction and decision together. */
  async editAndApprove(id: string, edit: NonNullable<FactEvent['edit']>): Promise<Fact[]> {
    const current = await this.index.get(id);
    return this.commit({
      eventId: newId(), type: 'fact.edited_and_approved', at: isoNow(), by: 'user', factId: id,
      edit: { statement: edit.statement.trim(), value: edit.value?.trim() },
    }, [current?.supersedes]);
  }

  reject(id: string, by = 'user', reason?: string): Promise<Fact[]> {
    return this.change('fact.rejected', id, by, reason);
  }

  retract(id: string, by = 'user', reason?: string): Promise<Fact[]> {
    return this.change('fact.retracted', id, by, reason);
  }

  async get(id: string): Promise<Fact | null> {
    const fact = await this.index.get(id);
    return fact ? withDefaults(fact) : null;
  }

  async list(filter: ListFilter = {}): Promise<Fact[]> {
    const statuses = filter.statuses ?? ['active'];
    const all = await this.index.all();
    const active = filter.refreshWarnings ? all.filter(row => row.status === 'active') : null;
    return all
      .filter((f) => statuses.includes(f.status))
      .filter((f) => !filter.categories || filter.categories.includes(f.category))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map(row => withDefaults(active && row.status === 'proposed'
        ? { ...row, conflicts: findConflicts(row, active) } : row));
  }

  async search(query: string, opts: SearchOptions = {}): Promise<(Scored & { reviewReason?: string })[]> {
    const statuses: FactStatus[] = opts.includeProposed ? ['active', 'proposed'] : ['active'];
    if (opts.day) statuses.push('superseded');
    let rows = await this.list({ statuses });
    if (opts.caller !== undefined) {
      const caller = `agent:${opts.caller}`;
      rows = rows.filter((f) => f.status !== 'proposed' || (opts.includeProposed && f.assertedBy === caller));
    }
    const { categories, rank = searchFacts, limit = 10 } = opts;
    const inScope = (f: Fact) => !categories || categories.includes(f.category);
    if (!opts.day) return rank(rows.filter(inScope), query, limit);
    const { usable, review } = project(rows, opts.day, opts.zone);
    const candidates = opts.archive ? rows.filter(row => row.status !== 'superseded') : usable;
    // Dependencies and disputes must be projected across categories first.
    return rank(candidates.filter(inScope), query, limit).map(hit => ({
      ...hit, reviewReason: review.get(hit.fact.id),
    }));
  }

  /** Replays the whole log into a fresh index. */
  async rebuild(): Promise<{ facts: number; events: number; skipped: { eventId: string; error: string }[] }> {
    const events: FactEvent[] = [];
    for await (const e of this.log.events()) events.push(e);
    const { state, skipped } = fold(events);
    await this.index.replaceAll([...state.values()]);
    return { facts: state.size, events: events.length, skipped };
  }

  private async create(type: 'fact.proposed' | 'fact.asserted', input: NewFact, by: string): Promise<Fact[]> {
    const at = isoNow();
    const id = newId();
    const statement = input.statement.trim();
    if (!statement) throw new Error('statement is empty');
    const meta = validateMetadata(input);
    const links = new Set([...(input.dependsOn ?? []), ...(input.disputes ?? [])]);
    for (const link of links) {
      if (link === input.supersedes || (await this.index.get(link))?.status !== 'active') {
        throw Error('Links must reference active facts not being replaced');
      }
    }
    const event: FactEvent = {
      eventId: newId(),
      type,
      at,
      by,
      factId: id,
      fact: {
        id,
        category: input.category,
        statement,
        assertedBy: by,
        subject: input.subject,
        attribute: input.attribute,
        value: input.value,
        kind: input.kind,
        sensitivity: input.sensitivity,
        validFrom: input.validFrom,
        expiresAt: meta.expiresAt,
        confidence: meta.confidence,
        scope: meta.scope,
        recordedAt: at,
        supersedes: input.supersedes,
        revision: input.revision,
        dependsOn: input.dependsOn,
        disputes: input.disputes,
        tags: [...new Set((input.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))],
        conflicts: input.conflicts,
        provenance: {
          source: input.source,
          basis: input.basis,
          origin: input.origin,
          observedAt: input.observedAt,
          lastVerifiedAt: input.lastVerifiedAt,
          sessionRef: input.sessionRef,
          rawRefs: input.rawRefs ?? [],
          model: input.model,
          prompt: input.prompt,
          evidence: input.evidence,
        },
      },
    };
    return this.commit(event, [input.supersedes]);
  }

  private async change(type: FactEventType, id: string, by: string, reason?: string): Promise<Fact[]> {
    const current = await this.index.get(id);
    const event: FactEvent = { eventId: newId(), type, at: isoNow(), by, factId: id, reason };
    return this.commit(event, [current?.supersedes]);
  }

  private async commit(event: FactEvent, related: (string | undefined)[]): Promise<Fact[]> {
    const state: FactState = new Map();
    for (const id of [event.factId, ...related]) {
      if (!id || state.has(id)) continue;
      const f = await this.index.get(id);
      if (f) state.set(id, f);
    }
    const changed = transition(state, event).map(withDefaults); // throws before anything is written
    await this.log.append(event);
    await this.index.put(changed);
    return changed;
  }
}

/** The lifecycle metadata, validated. Throws on a bad value. */
function validateMetadata(input: NewFact): { expiresAt?: string | null; confidence?: Confidence; scope?: Scope } {
  if (input.revision && !input.supersedes) throw Error('revision requires supersedes');
  if (input.revision === 'change' && !input.validFrom) throw Error('change requires validFrom');
  for (const date of [input.observedAt, input.lastVerifiedAt]) {
    if (date != null && !isCalendarDate(date)) throw Error('Invalid provenance date');
  }
  if (input.validFrom != null && !isCalendarDate(input.validFrom)) throw Error('Invalid validFrom date');
  if (input.validFrom && input.expiresAt && input.validFrom >= input.expiresAt) throw Error('expiresAt must follow validFrom');
  validateStructuredFields(input);
  return {
    expiresAt: validateExpiresAt(input.expiresAt),
    confidence: validateConfidence(input.confidence),
    scope: validateScope(input.scope),
  };
}

function validateStructuredFields(input: NewFact): void {
  const fields = [input.subject, input.attribute, input.value];
  const hasAny = fields.some((v) => v !== undefined);
  const hasAll = fields.every((v) => v !== undefined);
  if (hasAny && !hasAll) throw Error('subject, attribute and value must be set together');
  for (const [name, value] of [
    ['subject', input.subject],
    ['attribute', input.attribute],
    ['value', input.value],
  ] as const) {
    if (value !== undefined && !value.trim()) throw Error(`${name} must not be empty`);
  }
  if (input.kind !== undefined && !(FACT_KINDS as readonly string[]).includes(input.kind)) {
    throw Error(`kind must be one of: ${FACT_KINDS.join(', ')}`);
  }
  if (input.sensitivity !== undefined && !(SENSITIVITIES as readonly string[]).includes(input.sensitivity)) {
    throw Error(`sensitivity must be one of: ${SENSITIVITIES.join(', ')}`);
  }
}

function normalise(s: string): string {
  return s.toLowerCase().replace(/\s+/g, ' ').replace(/[.!]+$/, '').trim();
}
