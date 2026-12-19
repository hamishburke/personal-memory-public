import { describe, expect, it } from 'vitest';
import { FactService } from '../src/core/fact-service.ts';
import { MemoryFactIndex } from '../src/storage/fact-index.ts';
import { FactLog } from '../src/storage/fact-log.ts';
import { FsBlobStore } from '../src/storage/fs-blob.ts';
import { tempDir } from './helpers.ts';

function setup() {
  const blobs = new FsBlobStore(tempDir());
  const log = new FactLog(blobs);
  const index = new MemoryFactIndex();
  return { blobs, log, index, facts: new FactService(log, index) };
}

const base = { category: 'preferences' as const, source: 'test' };

describe('attributes v2', () => {
  it('requires structured attributes to travel together and survive replay', async () => {
    const { facts, index } = setup();

    await expect(
      facts.propose(
        {
          ...base,
          statement: 'Likes tea.',
          subject: 'alex',
          attribute: 'drink',
          kind: 'preference',
          sensitivity: 'personal',
        },
        'agent:alpha',
      ),
    ).rejects.toThrow(/subject.*attribute.*value/i);

    const { fact } = await facts.propose(
      {
        ...base,
        statement: 'Likes tea.',
        subject: 'alex',
        attribute: 'drink',
        value: 'tea',
        kind: 'preference',
        sensitivity: 'personal',
        sessionRef: 'session-1',
      },
      'agent:alpha',
    );
    await facts.approve(fact.id);
    expect((await facts.get(fact.id))!).toMatchObject({
      subject: 'alex',
      attribute: 'drink',
      value: 'tea',
      kind: 'preference',
      sensitivity: 'personal',
      provenance: { sessionRef: 'session-1' },
    });

    await index.replaceAll([]);
    await facts.rebuild();
    expect((await facts.get(fact.id))!).toMatchObject({
      subject: 'alex',
      attribute: 'drink',
      value: 'tea',
      kind: 'preference',
      sensitivity: 'personal',
      provenance: { sessionRef: 'session-1' },
    });
  });

  it('flags overlapping same-key different-value facts and ignores disjoint validity', async () => {
    const { facts } = setup();
    await facts.assert({
      ...base,
      statement: 'Drinks tea during the week.',
      subject: 'alex',
      attribute: 'drink',
      value: 'tea',
      validFrom: '2026-01-01',
      expiresAt: '2026-02-01',
    });

    const overlapping = await facts.propose(
      {
        ...base,
        statement: 'Drinks coffee during the week.',
        subject: 'alex',
        attribute: 'drink',
        value: 'coffee',
        validFrom: '2026-01-15',
        expiresAt: '2026-03-01',
      },
      'agent:alpha',
    );
    expect(overlapping.fact.conflicts).toEqual([
      expect.objectContaining({
        category: 'preferences',
        reason: expect.stringContaining('different'),
      }),
    ]);

    const separate = await facts.propose(
      {
        ...base,
        statement: 'Drinks coffee later in the year.',
        subject: 'alex',
        attribute: 'drink',
        value: 'coffee',
        validFrom: '2026-02-01',
        expiresAt: '2026-03-01',
      },
      'agent:beta',
    );
    expect(separate.fact.conflicts ?? []).toHaveLength(0);
  });

  it('hides other agents\' pending proposals from search and duplicate detection', async () => {
    const { facts } = setup();
    await facts.assert({ ...base, statement: 'Likes black coffee.', subject: 'alex', attribute: 'drink', value: 'coffee' });
    await facts.propose({ ...base, statement: 'Prefers click and collect.', subject: 'alex', attribute: 'groceries', value: 'click and collect' }, 'agent:alpha');

    const hits = await facts.search('click collect', { includeProposed: true, caller: 'alpha' });
    expect(hits.map((hit) => hit.fact.assertedBy)).toEqual(['agent:alpha']);

    await expect(
      facts.propose(
        {
          ...base,
          statement: 'Prefers click & collect.',
          subject: 'alex',
          attribute: 'groceries',
          value: 'click & collect',
        },
        'agent:beta',
      ),
    ).resolves.toMatchObject({ duplicate: false });
  });
});
