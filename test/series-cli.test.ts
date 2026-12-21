import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { localDeps } from '../src/local/deps.ts';
import { tempDir } from './helpers.ts';

it.each([
  { health: false, capture: false },
  { health: true, capture: false },
  { health: false, capture: true },
  { health: true, capture: true },
])('series rebuild reports failed objects and exits accordingly (health=$health, capture=$capture)', async ({ health, capture }) => {
  const root = tempDir();
  const { raw } = localDeps(root);
  const put = (source: string, body: Buffer) => raw.put({ source, body, ext: 'json', contentType: 'application/json' });
  await put('apple-health', readFileSync(new URL('./fixtures/hae-sample.json', import.meta.url)));
  await put('capture', Buffer.from('{"text":"private test capture"}'));
  const invalid = Buffer.from('private malformed input');
  const failures = [];
  if (health) failures.push(await put('apple-health', invalid));
  if (capture) failures.push(await put('capture', invalid));

  const result = spawnSync(process.execPath, ['--import', 'tsx', 'src/cli/pm.ts', 'series', 'rebuild'], {
    env: { ...process.env, PM_DATA_DIR: root }, encoding: 'utf8',
  });
  const output = result.stdout + result.stderr;
  expect(output).toContain('Re-derived 9 rows from 1 raw payload');
  expect(output).toContain('Re-derived 1 shared item');
  for (const { key } of failures) expect(output).toContain(`failed ${key}`);
  expect(output).not.toMatch(/private|step_count|Apple Watch/);
  expect(result.status).toBe(failures.length ? 1 : 0);
});
