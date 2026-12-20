/**
 * Domain types. Everything here is plain data so it can be written to JSON
 * files and read back by any future tool, with or without this codebase.
 */

/** Sections from "Personal memory: what to store". */
export const CATEGORIES = [
  'identity',
  'health',
  'training',
  'nutrition',
  'goals',
  'preferences',
  'tendencies',
  'people',
  'work',
  'projects',
  'money',
  'time-and-places',
  'devices',
  'agent-history',
] as const;
export type Category = (typeof CATEGORIES)[number];

export type FactStatus = 'proposed' | 'active' | 'superseded' | 'rejected' | 'retracted';

/** The kind of thing the fact says it is. */
export const FACT_KINDS = ['fact', 'preference', 'plan', 'event', 'agent_instruction'] as const;
export type FactKind = (typeof FACT_KINDS)[number];

/** How sensitive the fact is. */
export const SENSITIVITIES = ['none', 'personal', 'sensitive'] as const;
export type Sensitivity = (typeof SENSITIVITIES)[number];

/** How sure the proposer is that a fact holds. */
export const CONFIDENCES = ['low', 'medium', 'high'] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/** How long a fact is meant to hold. */
export const SCOPES = ['permanent', 'temporary', 'seasonal'] as const;
export type Scope = (typeof SCOPES)[number];

/**
 * An active fact a new proposal appears to contradict. Advisory only: the
 * owner decides, so this is recorded, never acted on.
 */
export interface FactConflict {
  factId: string;
  statement: string;
  category: Category;
  /** Why the two look like they cannot both be true. */
  reason: string;
}

/**
 * Where a fact came from. `rawRefs` point at objects in the raw layer so a
 * later model can re-read the evidence; `model` and `prompt` record which
 * interpreter produced the fact so a whole layer can be regenerated.
 */
export interface Provenance {
  /** Reported by the submitter, not an authenticated identity. */
  basis?: 'user-stated' | 'observed' | 'inferred' | 'unknown';
  origin?: string;
  observedAt?: string;
  lastVerifiedAt?: string;
  sessionRef?: string;
  /** e.g. "mcp:propose_fact", "cli", "interpreter:health-v1" */
  source: string;
  rawRefs: string[];
  model?: string;
  prompt?: string;
  /** Free-text justification supplied with the fact. */
  evidence?: string;
}

export interface Fact {
  id: string;
  category: Category;
  statement: string;
  status: FactStatus;
  /** "user", "agent:<token label>" or "adapter:<name>". Taken from auth, never self-declared. */
  assertedBy: string;
  subject?: string;
  attribute?: string;
  value?: string;
  kind?: FactKind;
  sensitivity?: Sensitivity;
  /** ISO date (YYYY-MM-DD) from which the statement holds, if known. */
  validFrom?: string;
  /** ISO date (YYYY-MM-DD) on which the statement first no longer holds, if known. */
  expiresAt?: string | null;
  /** How sure the proposer is. Reads as 'medium' when it was never set. */
  confidence?: Confidence;
  /** How long the fact is meant to hold. Reads as 'permanent' when it was never set. */
  scope?: Scope;
  /** ISO timestamp the fact was first recorded. */
  recordedAt: string;
  /** ISO timestamp of the last status change. */
  updatedAt: string;
  /** Id of the fact this one replaces once active. */
  supersedes?: string;
  dependsOn?: string[];
  disputes?: string[];
  /** Id of the fact that replaced this one. */
  supersededBy?: string;
  revision?: 'change' | 'correction';
  /** Only an approved predecessor can supply context before a dated change. */
  previouslyActive?: boolean;
  /** Active facts this proposal appears to contradict. Advisory: the owner decides. */
  conflicts?: FactConflict[];
  tags: string[];
  provenance: Provenance;
}

export type FactEventType =
  | 'fact.proposed'
  | 'fact.asserted'
  | 'fact.approved'
  | 'fact.edited_and_approved'
  | 'fact.rejected'
  | 'fact.retracted';

/**
 * One entry in the append-only fact log. The log is the canonical copy of the
 * interpreted layer; the DynamoDB table is a view folded from it.
 */
export interface FactEvent {
  /** ULID: sorts by time, so the log replays in order. */
  eventId: string;
  type: FactEventType;
  at: string;
  by: string;
  factId: string;
  /** Present on fact.proposed and fact.asserted. */
  fact?: Omit<Fact, 'status' | 'updatedAt' | 'supersededBy'>;
  reason?: string;
  edit?: { statement: string; value?: string };
}

/** One normalised time-series sample. */
export interface SeriesRow {
  metric: string;
  units: string;
  /** Epoch milliseconds, UTC. */
  tsMs: number;
  /** Primary value when the metric has one (e.g. qty, Avg for heart rate). */
  qty: number | null;
  /** Every other field of the sample, as JSON, so nothing is lost. */
  fields: string;
  source: string;
  /** Id of the raw object this row came from. */
  ingestId: string;
}

export interface WorkoutRow {
  workoutId: string;
  name: string;
  startMs: number;
  endMs: number;
  durationS: number | null;
  activeEnergyKcal: number | null;
  distanceKm: number | null;
  avgHeartRate: number | null;
  source: string;
  /** The whole workout object as received, minus high-volume arrays. */
  fields: string;
  ingestId: string;
}
