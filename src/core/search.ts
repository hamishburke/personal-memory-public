import type { Fact } from './types.ts';

/**
 * Keyword search over facts. Small and dependency-free on purpose: retrieval
 * is a replaceable view, and an embedding index (S3 Vectors) can sit behind
 * the same tool later without changing the store.
 */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'was', 'were', 'is', 'am', 'be', 'been', 'being', 'his', 'her', 'their', 'they',
  'them', 'with', 'what', 'when', 'how', 'who', 'whom', 'whose', 'which', 'why', 'where', 'does', 'did', 'has',
  'have', 'had', 'would', 'could', 'should', 'can', 'will', 'may', 'might', 'should', 'help', 'please', 'that', 'this', 'from', 'about',
  'into', 'any', 'you', 'your', 'my', 'me', 'of', 'to', 'in', 'on', 'or', 'an', 'it', 'at', 'by', 'do',
]);

const SYNONYM_GROUPS = [
  ['exercise', 'gym', 'training', 'workout'],
  ['home', 'house'],
  ['flatmate','roommate','housemate','cohabit'],
  ['earning', 'earn', 'pay', 'payday', 'salary', 'income', 'wage'],
  ['meal', 'dinner', 'eat', 'grocery', 'supermarket'],
] as const;

const SYNONYM_CANON = new Map<string, string>();
for (const group of SYNONYM_GROUPS) {
  const canonical = group[0];
  for (const term of group) SYNONYM_CANON.set(term, canonical);
}

export interface Scored {
  fact: Fact;
  score: number;
  match?: 'keyword' | 'hybrid' | 'semantic';
}

function stemToken(token: string): string {
  if (token.length > 3 && token.endsWith('ies')) return `${token.slice(0, -3)}y`;
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) return token.slice(0, -1);
  return token;
}

function canonicalToken(token: string): string {
  const stem = stemToken(token);
  return SYNONYM_CANON.get(stem) ?? SYNONYM_CANON.get(token) ?? stem;
}

// A location or generic descriptor by itself rarely answers a compound request.
const WEAK = new Set(['first','keep','number','week','month','year','plan','high','car','favourite','favorite','work','day','current']);

function wordsFor(f: Fact): Set<string> {
  const text = [f.statement, f.subject, f.attribute, f.value, ...f.tags.filter(t => !/^(source|import):/.test(t))].join(' ');
  const words = new Set(tokenize(text));
  if (/\blives? with\b/i.test(f.statement)) words.add('flatmate');
  if (f.category === 'nutrition' && words.has('shop')) words.add('grocery');
  return words;
}

/** Scores are weighted query coverage, never confidence in a statement. */
export function searchFacts(facts: Fact[], query: string, limit = 10): Scored[] {
  const household = /\b(?:live|living|share (?:my |a )?(?:flat|house)) with\b/i.test(query);
  const buying = /\b(?:buy|buying|mortgage|deposit|purchase)\b/i.test(query) && /\b(?:house|home|property)\b/i.test(query);
  const terms = household ? ['flatmate'] : [...new Set(tokenize(query))];
  if (!terms.length) return [];
  const docs = facts.map(fact => {
    const words = wordsFor(fact);
    return {fact, words, stems: new Set([...words].map(stemToken)), concepts: new Set([...words].map(canonicalToken))};
  });
  const features = terms.map(term => {
    const concept = canonicalToken(term);
    const count = docs.filter(d => d.concepts.has(concept)).length;
    const weak = WEAK.has(stemToken(term));
    return {term, concept, weak, weight: (weak ? 0.25 : 1) * (1 + Math.log((docs.length+1)/(count+1)))};
  });
  const total = features.reduce((n,t) => n+t.weight,0);
  const results: Scored[] = [];
  for (const d of docs) {
    if (buying && !['buy','buying','buyer','mortgage','deposit','property','saving','purchase','housing'].some(t=>d.stems.has(t))) continue;
    let score = 0, hits = 0, strong = 0;
    let anchor = false;
    for (const {term, concept, weak, weight} of features) {
      if (!d.concepts.has(concept)) continue;
      hits++;
      if (!weak) strong++;
      if (SYNONYM_CANON.has(concept) || ['rent','deposit','saving','protein'].includes(concept)) anchor = true;
      score += weight * (d.words.has(term) ? 1 : d.stems.has(stemToken(term)) ? 0.95 : 0.65);
    }
    if (!hits || (terms.length > 1 && !strong && hits !== terms.length)) continue;
    if (terms.length >= 3 && hits === 1 && !anchor) continue;
    results.push({fact:d.fact,score:score/total});
  }
  return results.sort((a,b)=>b.score-a.score || b.fact.id.localeCompare(a.fact.id)).slice(0,limit);
}

export function rankObjective(facts: Fact[], query: string, limit: number): Fact[] {
  return searchFacts(facts,query,limit).map(hit => hit.fact);
}
