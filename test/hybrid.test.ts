import { expect, it } from 'vitest';
import { hybridSearch as rank } from '../src/aws/hybrid-search.ts';
import type { Fact } from '../src/core/types.ts';

function fact(id: string, statement: string, extra: Partial<Fact> = {}): Fact {
  return { id, statement, category: 'preferences', tags: [], assertedBy: 'user', status: 'active',
    recordedAt: '2025-01-01', updatedAt: '2025-01-01', provenance: { source: 'test', rawRefs: [] }, ...extra };
}

it('retrieves paraphrases while rejecting unrelated queries and unsupported details', () => {
  const rows = [
    fact('bike','Prefers bicycle journeys.'),
    fact('pet','Keeps a dog at home.'),
    fact('seat','Prefers aisle seats on flights.'),
    fact('permit','Harbour pool opening hours.'),
  ];
  expect(rank(rows, 'cycling').map(h => h.fact.id)).toEqual(['bike']);
  expect(rank(rows, 'Harbour parking permit')).toEqual([]);
  expect(rank(rows, 'violin lessons')).toEqual([]);
  expect(rank(rows, 'surfboard')).toEqual([]);
});

it('ranks precise identifiers above loose matches without searching provenance', () => {
  const rows = [
    fact('a', 'Service renewal is in May.', {subject:'atlas', attribute:'billing.renewal',value:'May'}),
    fact('z', 'Service renewal is in June.', {provenance:{source:'test',rawRefs:[],evidence:'atlas secretmarker'}}),
  ];
  expect(rank(rows, 'atlas renewal', 1)[0]?.fact.id).toBe('a');
  expect(rank(rows, 'secretmarker')).toEqual([]);
});

it('matches the model reference vectors, including accents, punctuation and unknown tokens', async () => {
  const { createRequire } = await import('node:module');
  const { embed, dot } = await import('../src/aws/embedding.ts');
  const golden = createRequire(import.meta.url)('@jigyasudham/veto-model/golden.json');
  for (const { text, expected } of golden.vectors) {
    const actual = embed(text);
    expect(actual.length).toBe(256);
    if (!text) expect(actual.every(v => v === 0)).toBe(true);
    else expect(dot(actual, expected)).toBeCloseTo(1, 5);
  }
});

it('does not reuse old results across an edit or promote pending suggestions semantically', () => {
  const original = fact('same', 'Prefers bicycle journeys.');
  expect(rank([original], 'cycling')).toHaveLength(1);
  expect(rank([{ ...original, statement: 'Travels by ferry.' }], 'cycling')).toEqual([]);
  expect(rank([{ ...original, status: 'proposed' }], 'cycling')).toEqual([]);
  expect(rank([original], 'cycling 98765')).toEqual([]);
});
