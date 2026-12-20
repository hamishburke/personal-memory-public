import { describe, expect, it } from 'vitest';
import { FactService } from '../src/core/fact-service.ts';
import { fold, TransitionError } from '../src/core/facts.ts';
import { collect } from '../src/storage/blob.ts';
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

describe('FactService', () => {
  it('agent proposals stay pending until approved, with provenance from the caller', async () => {
    const { facts } = setup();
    const { fact } = await facts.propose({ ...base, statement: 'Trains Tue/Thu/Sat.', evidence: 'said so', model: 'm1' }, 'agent:claude-code');
    expect(fact.status).toBe('proposed');
    expect(fact.assertedBy).toBe('agent:claude-code');
    expect(fact.provenance).toMatchObject({ source: 'test', evidence: 'said so', model: 'm1', rawRefs: [] });
    expect(await facts.list()).toEqual([]);

    const [approved] = await facts.approve(fact.id);
    expect(approved!.status).toBe('active');
    expect((await facts.list()).map((f) => f.id)).toEqual([fact.id]);
  });

  it('records one owner edit and approval, including a structured correction, and replays it', async () => {
    const { facts, log } = setup();
    const old = await facts.assert({ ...base, statement: 'Runs weekly.' });
    const { fact } = await facts.propose({
      ...base, statement: 'Runs on Monday.', subject: 'self', attribute: 'run day', value: 'Monday',
      supersedes: old.id, evidence: 'Training diary',
    }, 'agent:x');
    for (const edit of [{ statement: '  ', value: 'Tue' }, { statement: 'Runs on Tuesday.' },
      { statement: 'x'.repeat(1001), value: 'Tue' }, { statement: 'Runs on Tuesday.', value: ' ' }]) {
      await expect(facts.editAndApprove(fact.id, edit)).rejects.toThrow();
    }
    expect((await facts.get(old.id))?.status).toBe('active');
    const [edited] = await facts.editAndApprove(fact.id, { statement: ' Runs on Tuesday. ', value: 'Tuesday' });
    expect(edited).toMatchObject({ id: fact.id, status: 'active', statement: 'Runs on Tuesday.', value: 'Tuesday',
      assertedBy: 'agent:x', provenance: fact.provenance, supersedes: old.id });
    await expect(facts.editAndApprove(fact.id, { statement: 'Another edit.', value: 'Wed' })).rejects.toThrow(/not proposed/);
    const events = await collect(log.events());
    expect(events).toHaveLength(3);
    expect(events[1]?.fact?.statement).toBe('Runs on Monday.');
    expect(events[2]?.by).toBe('user');
    expect(await facts.rebuild()).toMatchObject({ skipped: [] });
    expect(await facts.get(fact.id)).toEqual(edited);
    expect(await facts.get(old.id)).toMatchObject({ status: 'superseded', supersededBy: fact.id });
  });

  it('superseding: the old fact flips only when the new one goes active', async () => {
    const { facts } = setup();
    const old = await facts.assert({ ...base, statement: 'Trains Mon/Wed/Fri.' });
    const { fact: next } = await facts.propose({ ...base, statement: 'Trains Tue/Thu/Sat.', supersedes: old.id }, 'agent:x');
    expect((await facts.get(old.id))!.status).toBe('active');

    await facts.approve(next.id);
    expect(await facts.get(old.id)).toMatchObject({ status: 'superseded', supersededBy: next.id });
    expect((await facts.list()).map((f) => f.statement)).toEqual(['Trains Tue/Thu/Sat.']);
  });

  it('refuses invalid transitions and writes nothing for them', async () => {
    const { facts, blobs } = setup();
    const a = await facts.assert({ ...base, statement: 'A' });
    const before = (await collect(blobs.list('facts/log/'))).length;

    await expect(facts.approve(a.id)).rejects.toBeInstanceOf(TransitionError); // already active
    await expect(facts.reject('nope')).rejects.toBeInstanceOf(TransitionError);
    await expect(facts.propose({ ...base, statement: 'B', supersedes: 'missing' }, 'agent:x')).rejects.toBeInstanceOf(TransitionError);
    await facts.retract(a.id);
    await expect(facts.propose({ ...base, statement: 'C', supersedes: a.id }, 'agent:x')).rejects.toThrow(/only an active or proposed fact/);

    expect((await collect(blobs.list('facts/log/'))).length).toBe(before + 1); // just the retract
  });

  it('does not let approval supersede a fact that something else already replaced', async () => {
    const { facts } = setup();
    const old = await facts.assert({ ...base, statement: 'Old' });
    const { fact: p1 } = await facts.propose({ ...base, statement: 'New 1', supersedes: old.id }, 'agent:a');
    const { fact: p2 } = await facts.propose({ ...base, statement: 'New 2', supersedes: old.id }, 'agent:b');
    await facts.approve(p1.id);
    await expect(facts.approve(p2.id)).rejects.toThrow(/superseded/);
    expect((await facts.get(p2.id))!.status).toBe('proposed');
  });

  it('supersedes a pending fact, but only when the correction is approved', async () => {
    // A wrong proposal can be corrected before it is ever approved: the
    // correction supersedes a proposed fact, not just an active one.
    const { facts } = setup();
    const { fact: wrong } = await facts.propose({ ...base, category: 'preferences', statement: 'Shops with Click & Collect.' }, 'agent:a');
    const { fact: fix } = await facts.propose(
      { ...base, category: 'tendencies', statement: 'Shops in person.', supersedes: wrong.id },
      'agent:b',
    );

    // Proposing changes nothing: the wrong fact is still waiting for the owner.
    expect((await facts.get(wrong.id))!.status).toBe('proposed');
    expect((await facts.get(fix.id))!.status).toBe('proposed');

    await facts.approve(fix.id);
    expect(await facts.get(wrong.id)).toMatchObject({ status: 'superseded', supersededBy: fix.id });
    expect((await facts.get(fix.id))!.status).toBe('active');
  });

  it('refuses to supersede a fact that is neither active nor pending', async () => {
    const { facts } = setup();
    const { fact: rejected } = await facts.propose({ ...base, statement: 'Wrong.' }, 'agent:a');
    await facts.reject(rejected.id);
    await expect(facts.propose({ ...base, statement: 'Fix.', supersedes: rejected.id }, 'agent:b')).rejects.toThrow(
      /only an active or proposed fact/,
    );
  });

  it('folds a log where a pending fact is superseded by the approval of its correction', () => {
    // The state machine is pure: the same events fold to the same state.
    const at = '2026-12-17T00:00:00.000Z';
    const fact = (id: string, statement: string, supersedes?: string) => ({
      id,
      category: 'preferences' as const,
      statement,
      assertedBy: 'agent:x',
      recordedAt: at,
      supersedes,
      tags: [],
      provenance: { source: 'test', rawRefs: [] },
    });
    const res = fold([
      { eventId: '01A', type: 'fact.proposed', at, by: 'agent:x', factId: 'P', fact: fact('P', 'Wrong.') },
      { eventId: '01B', type: 'fact.proposed', at, by: 'agent:y', factId: 'C', fact: fact('C', 'Right.', 'P') },
      { eventId: '01C', type: 'fact.approved', at, by: 'user', factId: 'C' },
    ]);
    expect(res.skipped).toEqual([]);
    expect(res.state.get('P')).toMatchObject({ status: 'superseded', supersededBy: 'C' });
    expect(res.state.get('C')).toMatchObject({ status: 'active' });
  });

  it('returns an identical pending or active fact instead of duplicating it', async () => {
    const { facts } = setup();
    const first = await facts.propose({ ...base, statement: 'Hates  burpees.' }, 'agent:a');
    const again = await facts.propose({ ...base, statement: 'hates burpees' }, 'agent:b');
    expect(again).toEqual({ fact: first.fact, duplicate: true });
  });

  it('rebuild from the log reproduces the index exactly', async () => {
    const { facts, log, index } = setup();
    const a = await facts.assert({ ...base, statement: 'A', tags: ['Legs', 'legs', ' '] });
    const { fact: b } = await facts.propose({ ...base, statement: 'B', supersedes: a.id }, 'agent:x');
    await facts.approve(b.id, 'user', 'ok');
    const { fact: c } = await facts.propose({ ...base, category: 'goals', statement: 'C' }, 'agent:x');
    await facts.reject(c.id);
    expect((await facts.get(a.id))!.tags).toEqual(['legs']);

    const before = (await index.all()).sort((x, y) => x.id.localeCompare(y.id));
    await index.replaceAll([]);
    const res = await facts.rebuild();
    expect(res).toMatchObject({ facts: 3, events: 5, skipped: [] });
    expect((await index.all()).sort((x, y) => x.id.localeCompare(y.id))).toEqual(before);

    // The log-folding index (local mode) sees the same state.
    expect((await new LogFoldIndex(log).all()).sort((x, y) => x.id.localeCompare(y.id))).toEqual(before);
  });

  it('fold skips events the state machine refuses, and reports them', () => {
    const at = '2026-12-17T00:00:00.000Z';
    const res = fold([{ eventId: '01B', type: 'fact.approved', at, by: 'user', factId: 'X' }]);
    expect(res.state.size).toBe(0);
    expect(res.skipped).toEqual([{ eventId: '01B', error: 'Fact X not found' }]);
  });

  it('search ranks matching active facts and ignores pending ones by default', async () => {
    const { facts } = setup();
    await facts.assert({ ...base, statement: 'Left knee niggle aggravated by deep squats.', category: 'health' });
    await facts.assert({ ...base, statement: 'Prefers barbell squats over leg press.' });
    await facts.assert({ ...base, statement: 'Cycles to work.' });
    await facts.propose({ ...base, statement: 'Squats every day.' }, 'agent:x');

    const hits = await facts.search('knee squat');
    expect(hits.map((h) => h.fact.statement)).toEqual([
      'Left knee niggle aggravated by deep squats.',
      'Prefers barbell squats over leg press.',
    ]);
    expect((await facts.search('squats', { includeProposed: true })).length).toBe(3);
    expect(await facts.search('the and of')).toEqual([]);
  });
});
