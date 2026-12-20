import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { review } from '../distribution/review.ts';
import { localDeps } from '../src/local/deps.ts';

const input = { category: 'preferences', statement: 'Prefers window seats.', source: 'test' } as const;
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'local-review-'));
  const { facts } = localDeps(root);
  const lines: string[] = [];
  const run = (...answers: string[]) => review(facts, async () => answers.shift() ?? '', line => lines.push(line));
  return { facts, lines, run, cleanup: () => rm(root, { recursive: true, force: true }) };
}

it('shows the replacement and quotes untrusted evidence before a structured edit', async ({ onTestFinished }) => {
  const { facts, lines, run, cleanup } = await fixture();
  onTestFinished(cleanup);
  const prior = await facts.assert({ ...input, statement: 'Prefers the back row.' });
  const { fact } = await facts.propose({ ...input, supersedes: prior.id, evidence: 'test\n\x1b[2J\u202eyes',
    subject: 'owner', attribute: 'seat', value: 'window' }, 'agent:test');
  await run('e', 'Prefers aisle seats.', '');
  expect((await facts.get(prior.id))?.status).toBe('active');
  await run('e', 'Prefers aisle seats.', 'aisle', 'yes');
  expect(lines.join(' ')).toContain(prior.statement);
  expect(lines.join(' ')).not.toMatch(/[\x1b\u202e]|test\n/);
  expect(await facts.get(prior.id)).toMatchObject({ status: 'superseded' });
  expect(await facts.get(fact.id)).toMatchObject({ status: 'active', statement: 'Prefers aisle seats.', value: 'aisle' });
});

it('requires explicit confirmation and handles approve, reject, skip and quit', async ({ onTestFinished }) => {
  const { facts, run, cleanup } = await fixture();
  onTestFinished(cleanup);
  const a = await facts.propose(input, 'agent:test');
  const b = await facts.propose({ ...input, statement: 'Travels by bicycle.' }, 'agent:test');
  await run('a', '', 'r', 'no');
  await run('', 'q');
  expect(await facts.list({ statuses: ['proposed'] })).toHaveLength(2);
  await run('a', 'yes', 'r', 'yes');
  expect((await facts.get(a.fact.id))?.status).toBe('active');
  expect((await facts.get(b.fact.id))?.status).toBe('rejected');
});
