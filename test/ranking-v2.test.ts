import { describe, expect, it } from 'vitest';
import { rankObjective, searchFacts } from '../src/core/search.ts';
import type { Fact } from '../src/core/types.ts';

function fact(id: string, statement: string, tags: string[] = [], category: Fact['category'] = 'work'): Fact {
  return {
    id,
    category,
    statement,
    status: 'active',
    assertedBy: 'user',
    recordedAt: '2026-12-17T00:00:00.000Z',
    updatedAt: '2026-12-17T00:00:00.000Z',
    tags,
    provenance: { source: 'test', rawRefs: [] },
  };
}

describe('rankObjective', () => {
  it('prefers the specific fact over generic overlap and expands bounded synonyms', () => {
    const facts = [
      fact('a', 'Harbour parking permit for workers.', ['permit', 'parking']),
      fact('b', 'Harbour pool opening hours.', ['pool']),
      fact('c', 'Gym training plan for three workouts a week.', ['exercise']),
      fact('d', 'House keys are on the hook.', ['home']),
    ];

    expect(rankObjective(facts, 'harbour parking permit', 3).map((f: Fact) => f.id)).toEqual(['a']);
    expect(rankObjective(facts, 'exercise training', 3).map((f: Fact) => f.id)).toEqual(['c']);
    expect(rankObjective(facts, 'home key', 3).map((f: Fact) => f.id)).toEqual(['d']);
  });

  it('rejects weak generic-only overlaps for lookalike facts', () => {
    const facts = [
      fact('a', 'Washing machine serial number is on the back.', ['serial']),
      fact('b', 'Phone number is on the contact card.', ['phone']),
      fact('c', 'Car registration expires in June.', ['registration']),
      fact('d', 'Car rental booking was cancelled.', ['rental']),
      fact('e', 'Favourite colour is blue.', ['preference']),
      fact('f', 'Favour the left lane.', ['misc']),
    ];

    expect(rankObjective(facts, 'washing machine serial number', 5).map((f: Fact) => f.id)).toEqual(['a']);
    expect(rankObjective(facts, 'phone number', 5).map((f: Fact) => f.id)).toEqual(['b']);
    expect(rankObjective(facts, 'car registration', 5).map((f: Fact) => f.id)).toEqual(['c']);
    expect(rankObjective(facts, 'car rental', 5).map((f: Fact) => f.id)).toEqual(['d']);
    expect(rankObjective(facts, 'favourite colour', 5).map((f: Fact) => f.id)).toEqual(['e']);
  });

  it('stems plural forms without collapsing unrelated words', () => {
    const facts = [
      fact('a', 'Groceries list is on the fridge.', ['grocery']),
      fact('b', 'Workout plan covers workouts on Mondays.', ['training']),
      fact('c', 'Work meeting is on Friday.', ['work']),
    ];

    expect(rankObjective(facts, 'groceries', 5).map((f: Fact) => f.id)).toEqual(['a']);
    expect(rankObjective(facts, 'workouts', 5).map((f: Fact) => f.id)).toEqual(['b']);
    expect(rankObjective(facts, 'work', 5).map((f: Fact) => f.id)).toEqual(['c']);
  });
});
it('search shares relevance gates and lexical boundaries with task recall',()=>{
  const rows=[fact('a','Works at the office'),fact('b','Phone number'),fact('c','Car rental'),fact('d','Favour the left lane')];
  for (const query of ['workout','washing machine serial number','first car registration number plate','favourite colour']) {
    expect(searchFacts(rows,query)).toEqual([]);
  }
  expect(rankObjective([fact('e','Fortnightly payday')],'rent payday',3)).toHaveLength(1);
});
it('understands household and home-buying questions without matching software that is live or eating at home',()=>{
  const rows=[fact('a','Flatmates are Sam and Jo'),fact('b','The site is live'),fact('c','Dinner at home'),fact('d','Saving for a house deposit')];
  expect(rankObjective(rows,'Who do I live with?',8).map(f=>f.id)).toEqual(['a']);
  expect(rankObjective(rows,'Am I on track to buy a home?',8).map(f=>f.id)).toEqual(['d']);
});
