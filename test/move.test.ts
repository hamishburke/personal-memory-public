import { expect, it } from 'vitest';
import { movePlan } from '../src/cli/move.ts';
import { DEFAULTS } from '../src/local/config.ts';

it('carries the existing token hashes, and adds the email only in the second step', () => {
  const entry = `phone:${'a'.repeat(64)}`;
  const { parameters, warnings } = movePlan({ ...DEFAULTS, ownerTokens: [entry, entry], alertEmail: 'owner@example.com' });
  expect(parameters).toMatchObject({ TimeZone: 'Pacific/Auckland', AlertEmail: '', KeepOwnerTokens: `${entry},${entry}`, KeepMcpTokens: '' });
  expect(warnings).toEqual([]);
});

it('says what would be lost', () => {
  expect(movePlan({ ...DEFAULTS, allowRawHealth: true, githubRepo: 'owner/repo' }).warnings).toHaveLength(2);
});
