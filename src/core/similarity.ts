/**
 * How alike two statements are, so a proposal that repeats an existing fact
 * in other words can be caught before it reaches the owner's queue.
 *
 * The measure is Jaccard over content tokens (stopwords dropped, light
 * stemming), not character trigrams: facts are short sentences, and one word
 * changing ("buy" / "buying") should not make two statements look unrelated.
 */
import { tokenize } from './search.ts';

/** Two statements at least this alike are the same fact said differently. */
export const NEAR_DUPLICATE_THRESHOLD = 0.8;

/** Fewer tokens than this and there is too little text to judge. */
const MIN_TOKENS = 3;

/** Light stemming: enough to match "buy" with "buying", not a real stemmer. */
export function stem(token: string): string {
  if (token.length > 5 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 5 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith('ed')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

/** The content tokens of a statement, stemmed, as a set. */
export function contentTokens(statement: string): Set<string> {
  return new Set(tokenize(statement).map(stem));
}

/** How alike two statements are, 0 to 1. */
export function similarity(a: string, b: string): number {
  const ta = contentTokens(a);
  const tb = contentTokens(b);
  if (ta.size < MIN_TOKENS || tb.size < MIN_TOKENS) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return shared / (ta.size + tb.size - shared);
}

/** How many content tokens two statements have in common. */
export function sharedTokens(a: string, b: string): number {
  const ta = contentTokens(a);
  const tb = contentTokens(b);
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared += 1;
  return shared;
}
