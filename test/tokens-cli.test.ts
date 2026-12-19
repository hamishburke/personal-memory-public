import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

let home: string;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'pm-tokens-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

const args = (...rest: string[]) => ['--import', 'tsx', 'src/cli/pm.ts', 'tokens', 'new', ...rest];
const env = () => ({ ...process.env, HOME: home, PM_CONFIG: join(home, 'deploy.config.json') });
const run = (...rest: string[]) => execFileSync(process.execPath, args(...rest), { env: env(), encoding: 'utf8' });
const tokensFile = () => join(home, '.config/personal-memory/tokens.json');
const config = () => JSON.parse(readFileSync(join(home, 'deploy.config.json'), 'utf8'));

test('--save puts the token in the owner-only file and never prints it', () => {
  const first = run('claude-code', '--scope', 'mcp', '--save');
  const second = run('claude-code-hook', '--scope', 'ingest', '--save');
  const saved = JSON.parse(readFileSync(tokensFile(), 'utf8'));
  expect(Object.keys(saved)).toEqual(['mcp:claude-code', 'ingest:claude-code-hook']);
  expect(saved['mcp:claude-code']).toMatch(/^pm_mcp_/);
  expect(first + second).not.toMatch(/pm_(mcp|ingest)_/);
  expect(statSync(tokensFile()).mode & 0o777).toBe(0o600);
  const hash = createHash('sha256').update(saved['mcp:claude-code']).digest('hex');
  expect(config().mcpTokens).toEqual([`claude-code:${hash}`]);
});

test('--save refuses to overwrite a saved token, and changes nothing', () => {
  run('phone', '--scope', 'owner', '--save');
  const before = [readFileSync(tokensFile(), 'utf8'), JSON.stringify(config())];
  const again = spawnSync(process.execPath, args('phone', '--scope', 'owner', '--save'), { env: env(), encoding: 'utf8' });
  expect(again.status).not.toBe(0);
  expect(again.stderr).toContain('already');
  expect([readFileSync(tokensFile(), 'utf8'), JSON.stringify(config())]).toEqual(before);
});

test('without --save the token is printed once and not written to disk', () => {
  expect(run('claude-code', '--scope', 'mcp')).toMatch(/pm_mcp_/);
  expect(existsSync(tokensFile())).toBe(false);
});
