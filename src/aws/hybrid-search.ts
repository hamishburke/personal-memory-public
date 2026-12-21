import { createHash } from 'node:crypto';
import { searchFacts, tokenize, type Scored } from '../core/search.ts';
import type { Fact } from '../core/types.ts';
import { dot, embed } from './embedding.ts';

// Cache mathematics only. Re-evaluate eligibility from DynamoDB on every call,
// even when the same Lambda handles a correction or retraction under the same ID.
const vectors = new Map<string, Float32Array>();
function vector(text: string) {
  const key = createHash('sha256').update(text).digest('base64');
  const prior = vectors.get(key);
  if (prior) return prior;
  const result = embed(text);
  if (vectors.size >= 8192) vectors.delete(vectors.keys().next().value!);
  vectors.set(key, result);
  return result;
}

const filler = new Set(['where','any','much','usually','normally','tell','know','remember','get','give','need','please','own','keep']);
const terms = (text: string) => [...new Set(tokenize(text).filter(t => !filler.has(t)))];

// Guard against high cosine from one shared noun ("Harbour parking permit"
// vs "Harbour pool hours"). Require independent support for compound queries.
function supported(query: Float32Array[], text: string) {
  const words = terms(text).slice(0, 48).map(vector);
  let covered = 0;
  for (const q of query) {
    if (words.some(w => dot(q, w) >= 0.31)) covered++;
  }
  return covered >= Math.min(query.length, Math.max(2, Math.ceil(query.length / 2)));
}

export function hybridSearch(facts: Fact[], query: string, limit = 10): Scored[] {
  const lexical = searchFacts(facts, query, facts.length);
  const keywords = new Map(lexical.map(hit => [hit.fact.id, hit.score]));
  const tokens = terms(query);
  if (!tokens.length || !facts.length || tokens.length > 24 || /\d/.test(query)) {
    return lexical.slice(0, limit).map(hit => ({ ...hit, match: 'keyword' }));
  }
  const q = embed(query);
  const results: Scored[] = [];
  const semantic = [];
  for (const fact of facts) {
    const keyword = keywords.get(fact.id);
    // Explicit searches for the caller's pending proposals are keyword-only.
    if (fact.status === 'proposed') {
      if (keyword !== undefined) results.push({ fact, score: keyword, match: 'keyword' });
      continue;
    }
    const similarity = dot(q, vector(fact.statement));
    if (keyword !== undefined) {
      const score = 0.7 * keyword + 0.3 * Math.max(0, similarity);
      results.push({ fact, score, match: similarity >= 0.35 ? 'hybrid' : 'keyword' });
    } else if (similarity >= 0.34) {
      semantic.push({ fact, similarity });
    }
  }
  const top = semantic.sort((a,b) => b.similarity - a.similarity).slice(0, 32);
  const queryVectors = top.length ? tokens.map(embed) : [];
  for (const { fact, similarity } of top) {
    if (similarity < top[0]!.similarity - 0.09) break;
    if (supported(queryVectors, fact.statement)) {
      results.push({ fact, score: 0.65 * similarity, match: 'semantic' });
    }
  }
  return results.sort((a,b) => b.score - a.score || b.fact.id.localeCompare(a.fact.id)).slice(0, limit);
}
