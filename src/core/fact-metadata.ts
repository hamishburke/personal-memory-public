/**
 * Fact lifecycle metadata: when a fact stops holding, how sure the proposer
 * is, and whether it is permanent, temporary or seasonal.
 *
 * The three fields are optional in the log. A fact written before they
 * existed has none of them, and reads as confidence 'medium' and scope
 * 'permanent' — see `withDefaults`.
 */
import { formatLocal, startOfLocalDay } from './time.ts';
import { CONFIDENCES, SCOPES, type Confidence, type Fact, type Scope } from './types.ts';

export const DEFAULT_CONFIDENCE: Confidence = 'medium';
export const DEFAULT_SCOPE: Scope = 'permanent';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * True when `day` is a real calendar date. 2026-02-30 is not.
 *
 * The check round-trips through the repo's own day helpers, so a date that
 * rolls over (31 February) comes back as a different day. UTC is used only
 * as the zone for the round trip: the value is never read as an instant, so
 * no local-midnight offset can make a valid date look invalid.
 */
export function isCalendarDate(day: string): boolean {
  if (!DAY.test(day)) return false;
  return formatLocal(startOfLocalDay(day, 'UTC'), 'UTC').slice(0, 10) === day;
}

/** Validates an optional expiry date and returns it unchanged. */
export function validateExpiresAt(value: string | null | undefined): string | null | undefined {
  if (value === undefined || value === null) return value;
  if (!isCalendarDate(value)) throw new Error(`expiresAt must be a YYYY-MM-DD date: ${value}`);
  return value;
}

/** Validates an optional confidence and returns it unchanged. */
export function validateConfidence(value: Confidence | undefined): Confidence | undefined {
  if (value === undefined) return undefined;
  if (!(CONFIDENCES as readonly string[]).includes(value)) {
    throw new Error(`confidence must be one of: ${CONFIDENCES.join(', ')}`);
  }
  return value;
}

/** Validates an optional scope and returns it unchanged. */
export function validateScope(value: Scope | undefined): Scope | undefined {
  if (value === undefined) return undefined;
  if (!(SCOPES as readonly string[]).includes(value)) {
    throw new Error(`scope must be one of: ${SCOPES.join(', ')}`);
  }
  return value;
}

/**
 * Fills in the defaults for a fact written before the metadata existed, so
 * every read gives the same answer whatever the age of the record.
 */
export function withDefaults(fact: Fact): Fact {
  if (fact.confidence !== undefined && fact.scope !== undefined) return fact;
  return { ...fact, confidence: fact.confidence ?? DEFAULT_CONFIDENCE, scope: fact.scope ?? DEFAULT_SCOPE };
}
