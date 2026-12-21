import { hybridSearch } from '../src/aws/hybrid-search.ts';
import { searchFacts } from '../src/core/search.ts';
import type { Fact } from '../src/core/types.ts';

// A second corpus, separate from the original 18 lookup regressions. One
// relevant record per answerable query. Distractors are deliberately similar.
const statements = {
  pet: 'Owns two cats.',
  drink: 'Prefers coffee before breakfast.',
  parking: 'Parks the car in the garage.',
  rest: 'Usually goes to sleep at ten.',
  work: 'Works from home on Fridays.',
  food: 'Has a peanut allergy.',
  commute: 'Commutes to work by bus.',
  format: 'Prefers concise answers in bullet points.',
  job: 'Works as a software developer.',
  pay: 'Annual salary is 80000.',
  shopping: 'Shops at the weekend farmers market.',
  trip: 'Prefers aisle seats on flights.',
  renewal: 'The passport expires in November.',
  reading: 'Reads mystery novels before bed.',
  backup: 'Copies project files to an external hard drive.',
  language: 'Studying Spanish with a tutor.',
  exercise: 'Swims at an indoor pool twice a week.',
  bike: 'Prefers bicycle journeys.',
  rental: 'Car rental booking was cancelled.',
  tickets: 'Keeps concert tickets in a desk drawer.',
};
const rows: Fact[] = Object.entries(statements).map(([id, statement]) => ({
  id, statement, category: 'preferences', status: 'active', assertedBy: 'user',
  updatedAt: '2025-01-01', recordedAt: '2025-01-01', tags: [], provenance: { source: 'test', rawRefs: [] },
}));
const cases: [string, keyof typeof statements | null][] = [
  ['Do I have any pets?', 'pet'], ['What do I drink in the morning?', 'drink'],
  ['Where do I keep my vehicle?', 'parking'], ['bedtime', 'rest'],
  ['Which days am I remote?', 'work'], ['What foods should I avoid?', 'food'],
  ['How do I get to the office?', 'commute'], ['How should you format replies?', 'format'],
  ['What is my profession?', 'job'], ['How much do I earn?', 'pay'],
  ['Where do I buy food?', 'shopping'], ['airplane seating', 'trip'],
  ['passport expiration', 'renewal'], ['books at night', 'reading'],
  ['file backups', 'backup'], ['language lessons', 'language'],
  ['swimming routine', 'exercise'], ['bicycle journeys', 'bike'],
  ['car rental', 'rental'], ['concert tickets', 'tickets'],
  ['bike insurance', null], ['return flight date', null], ['car registration', null],
  ['violin lessons', null], ['dental appointment', null], ['mortgage balance', null],
  ['medication dosage', null], ['emergency contact number', null],
];
const results = cases.map(([query, target]) => {
  const lexical = searchFacts(rows, query, 1)[0]?.fact.id ?? null;
  const hybrid = hybridSearch(rows, query, 1)[0]?.fact.id ?? null;
  return { query, target, lexical, hybrid };
});
console.table(results);
for (const mode of ['lexical','hybrid'] as const) {
  const correct = results.filter(r => r.target && r[mode] === r.target).length;
  const wrong = results.filter(r => r.target && r[mode] && r[mode] !== r.target).length;
  const falseHits = results.filter(r => !r.target && r[mode]).length;
  console.log({mode, correct, wrong, falseHits});
  if (mode === 'hybrid' && (correct < 14 || wrong || falseHits)) throw Error('Conversational retrieval regression');
}
