import { describe, expect, it } from 'vitest';
import { FactService } from '../src/core/fact-service.ts';
import { fold } from '../src/core/facts.ts';
import type { Confidence, FactEvent, Scope } from '../src/core/types.ts';
import { MemoryFactIndex } from '../src/storage/fact-index.ts';
import { FactLog } from '../src/storage/fact-log.ts';
import { FsBlobStore } from '../src/storage/fs-blob.ts';
import { LogFoldIndex } from '../src/storage/log-fold-index.ts';
import { tempDir } from './helpers.ts';

function setup() {
  const blobs = new FsBlobStore(tempDir());
  const log = new FactLog(blobs);
  const index = new MemoryFactIndex();
  return { blobs, log, index, facts: new FactService(log, index) };
}

const base = { category: 'training' as const, source: 'test' };

/** An event written before the lifecycle metadata existed. */
const oldEvent: FactEvent = {
  eventId: '01OLD',
  type: 'fact.proposed',
  at: '2026-12-17T00:00:00.000Z',
  by: 'agent:x',
  factId: 'F1',
  fact: {
    id: 'F1',
    category: 'preferences',
    statement: 'An old fact, written before the metadata existed.',
    assertedBy: 'agent:x',
    recordedAt: '2026-12-17T00:00:00.000Z',
    tags: [],
    provenance: { source: 'test', rawRefs: [] },
  },
};

describe('fact metadata', () => {
  it('carries expiresAt, confidence and scope from the proposal to the log, the index and the read', async () => {
    const { facts, log } = setup();
    const { fact } = await facts.propose(
      { ...base, statement: 'Runs the Brooklyn half in March.', expiresAt: '2027-03-14', confidence: 'low', scope: 'temporary' },
      'agent:x',
    );
    expect(fact).toMatchObject({ expiresAt: '2027-03-14', confidence: 'low', scope: 'temporary' });

    const events = [];
    for await (const e of log.events()) events.push(e);
    expect(events[0]!.fact).toMatchObject({ expiresAt: '2027-03-14', confidence: 'low', scope: 'temporary' });

    expect(await facts.get(fact.id)).toMatchObject({ expiresAt: '2027-03-14', confidence: 'low', scope: 'temporary' });
  });

  it('defaults confidence to medium and scope to permanent when they are not given', async () => {
    const { facts } = setup();
    const { fact } = await facts.propose({ ...base, statement: 'Trains three times a week.' }, 'agent:x');
    expect(fact.confidence).toBe('medium');
    expect(fact.scope).toBe('permanent');
    expect(fact.expiresAt ?? null).toBeNull();
  });

  it('rejects a malformed expiry date and an unknown confidence or scope', async () => {
    const { facts } = setup();
    await expect(facts.propose({ ...base, statement: 'Bad date one.', expiresAt: '14/03/2027' }, 'agent:x')).rejects.toThrow(
      /expiresAt must be a YYYY-MM-DD date/,
    );
    await expect(facts.propose({ ...base, statement: 'Bad date two.', expiresAt: '2027-02-30' }, 'agent:x')).rejects.toThrow(
      /expiresAt must be a YYYY-MM-DD date/,
    );
    await expect(facts.propose({ ...base, statement: 'Bad confidence.', confidence: 'very' as Confidence }, 'agent:x')).rejects.toThrow(
      /confidence must be one of: low, medium, high/,
    );
    await expect(facts.propose({ ...base, statement: 'Bad scope.', scope: 'forever' as Scope }, 'agent:x')).rejects.toThrow(
      /scope must be one of: permanent, temporary, seasonal/,
    );
    // Nothing was written for any of them.
    expect(await facts.list({ statuses: ['proposed'] })).toEqual([]);
  });

  it('accepts a real calendar date, and the last day of a month', async () => {
    const { facts } = setup();
    const { fact } = await facts.propose({ ...base, statement: 'Runs a marathon in March.', expiresAt: '2028-02-29' }, 'agent:x');
    expect(fact.expiresAt).toBe('2028-02-29');
  });
});

describe('backward compatibility', () => {
  it('folds a log written before the metadata existed, and reads the facts back with the defaults', async () => {
    const { state, skipped } = fold([oldEvent]);
    expect(skipped).toEqual([]);
    expect(state.get('F1')).toMatchObject({ id: 'F1', confidence: 'medium', scope: 'permanent' });
    expect(state.get('F1')!.expiresAt ?? null).toBeNull();

    // And through the store: an old event in the log rebuilds into a fact that reads with the defaults.
    const { facts, log } = setup();
    await log.append(oldEvent);
    await facts.rebuild();
    expect(await facts.get('F1')).toMatchObject({ id: 'F1', confidence: 'medium', scope: 'permanent' });
    // The log-folding index (local mode) folds to the same thing.
    expect(await new LogFoldIndex(log).get('F1')).toMatchObject({ id: 'F1', confidence: 'medium', scope: 'permanent' });
  });

  it('rebuilds an old log into the same facts it always did', async () => {
    const { facts, log } = setup();
    await log.append(oldEvent);
    const before = await facts.rebuild();
    expect(before).toMatchObject({ facts: 1, events: 1, skipped: [] });
    expect((await facts.list({ statuses: ['proposed'] })).map((f) => f.statement)).toEqual([
      'An old fact, written before the metadata existed.',
    ]);
  });
});

describe('near-duplicate detection', () => {
  it('refuses a proposal that repeats an existing fact in other words, and names that fact', async () => {
    const { facts } = setup();
    const first = await facts.propose({ ...base, statement: 'Prefers buying groceries online.' }, 'agent:a');
    await expect(facts.propose({ ...base, statement: 'Prefers to buy groceries online.' }, 'agent:b')).rejects.toThrow(
      new RegExp(first.fact.id),
    );
    // The refused proposal was not written.
    expect(await facts.list({ statuses: ['proposed'] })).toHaveLength(1);
  });

  it('refuses a near-duplicate of an active fact as well as of a pending one', async () => {
    const { facts } = setup();
    const active = await facts.assert({ ...base, statement: 'Trains on Tuesdays and Thursdays.' });
    await expect(facts.propose({ ...base, statement: 'Trains Tuesday and Thursday.' }, 'agent:b')).rejects.toThrow(
      new RegExp(active.id),
    );
  });

  it('lets a genuinely new proposal through', async () => {
    const { facts } = setup();
    await facts.propose({ ...base, statement: 'Prefers buying groceries online.' }, 'agent:a');
    const { fact, duplicate } = await facts.propose({ ...base, statement: 'Runs three times a week.' }, 'agent:b');
    expect(duplicate).toBe(false);
    expect(fact.status).toBe('proposed');
  });

  it('lets a correction that supersedes the fact it repeats through', async () => {
    const { facts } = setup();
    const { fact: wrong } = await facts.propose({ ...base, category: 'preferences', statement: 'Runs three times a week.' }, 'agent:a');
    const { fact } = await facts.propose(
      { ...base, category: 'tendencies', statement: 'Runs three times a week.', supersedes: wrong.id },
      'agent:b',
    );
    expect(fact.supersedes).toBe(wrong.id);
    expect(fact.status).toBe('proposed');
  });

  it('refuses a near-duplicate filed under another category, and points at supersedes', async () => {
    // The same statement under two categories is one fact that needs
    // correcting, not two facts.
    const { facts } = setup();
    const { fact: first } = await facts.propose({ ...base, category: 'preferences', statement: 'Prefers buying groceries online.' }, 'agent:a');
    await expect(
      facts.propose({ ...base, category: 'tendencies', statement: 'Prefers to buy groceries online.' }, 'agent:b'),
    ).rejects.toThrow(/Near-duplicate of fact/);
    // The correction the refusal points at goes through.
    const { fact } = await facts.propose(
      { ...base, category: 'tendencies', statement: 'Prefers to buy groceries online.', supersedes: first.id },
      'agent:b',
    );
    expect(fact.supersedes).toBe(first.id);
  });
});

describe('contradiction flag', () => {
  it('records an active fact the proposal contradicts, and still proposes', async () => {
    const { facts } = setup();
    const active = await facts.assert({ ...base, category: 'preferences', statement: 'Shops for groceries in person.' });
    const { fact } = await facts.propose(
      { ...base, category: 'preferences', statement: 'Shops for groceries using Click & Collect.' },
      'agent:x',
    );
    expect(fact.status).toBe('proposed'); // advisory: it is not blocked
    expect(fact.conflicts).toEqual([expect.objectContaining({ factId: active.id, category: 'preferences' })]);
  });

  it('records a proposal that says no longer what an active fact says', async () => {
    const { facts } = setup();
    const active = await facts.assert({ ...base, category: 'nutrition', statement: 'Uses a meal replacement shake for breakfast.' });
    const { fact } = await facts.propose(
      { ...base, category: 'nutrition', statement: 'No longer uses a meal replacement shake for breakfast.' },
      'agent:x',
    );
    expect(fact.conflicts).toEqual([expect.objectContaining({ factId: active.id })]);
  });

  it('records nothing when the proposal agrees with the active facts', async () => {
    const { facts } = setup();
    await facts.assert({ ...base, category: 'preferences', statement: 'Shops for groceries in person.' });
    const { fact } = await facts.propose(
      { ...base, category: 'preferences', statement: 'Shops for groceries at the supermarket on Saturdays.' },
      'agent:x',
    );
    expect(fact.conflicts).toEqual([]);
  });

  it('keeps the conflict on the record, so the log and the index carry it', async () => {
    const { facts, log } = setup();
    const active = await facts.assert({ ...base, category: 'preferences', statement: 'Shops for groceries in person.' });
    const { fact } = await facts.propose(
      { ...base, category: 'preferences', statement: 'Shops for groceries using Click & Collect.' },
      'agent:x',
    );
    const events = [];
    for await (const e of log.events()) events.push(e);
    const proposed = events.find((e) => e.type === 'fact.proposed')!;
    expect(proposed.fact!.conflicts).toEqual([expect.objectContaining({ factId: active.id })]);
    expect((await facts.get(fact.id))!.conflicts).toEqual([expect.objectContaining({ factId: active.id })]);
  });
});
