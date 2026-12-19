import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const exec = promisify((await import('node:child_process')).execFile);
const root = process.cwd();

describe('standalone dashboard distribution', () => {
  it.runIf(process.env.PM_NODE_BINARY)('builds a self-contained offline package with a verified manifest and launcher', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'pm-standalone-test-'));
    const output = join(parent, 'Dashboard');
    try {
      await exec('node', ['scripts/standalone.mjs', output], { cwd: root });
      const names = await readdir(output);
      expect(names.sort()).toEqual(['README.txt', 'cli.mjs', 'bin', 'dist', 'manifest.json', 'server.mjs', 'standalone.command'].sort());
      expect((await stat(join(output, 'bin', 'node'))).isFile()).toBe(true);
      expect((await stat(join(output, 'standalone.command'))).mode & 0o111).toBeTruthy();
      const manifest = JSON.parse(await readFile(join(output, 'manifest.json'), 'utf8'));
      expect(manifest.version).toBe(JSON.parse(await readFile('package.json','utf8')).version);
      expect(manifest.files['server.mjs']).toMatch(/^[a-f0-9]{64}$/);
      expect((await readFile(join(output, 'standalone.command'), 'utf8'))).toContain('$(dirname');
      for (const [path, hash] of Object.entries(manifest.files)) {
        expect(createHash('sha256').update(await readFile(join(output, path))).digest('hex')).toBe(hash);
      }
      const opts = { cwd: parent, env: { PATH: '/usr/bin:/bin', HOME: parent, PM_DATA_DIR: join(parent,'store'), AWS_EC2_METADATA_DISABLED:'true' } };
      for (const group of ['facts','series']) {
        await exec(join(output,'bin','node'), [join(output,'cli.mjs'),group,'rebuild'], opts);
      }
    } finally { await rm(parent, { recursive: true, force: true }); }
  }, 120_000);

  it('refuses to overwrite an existing destination', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'pm-standalone-test-'));
    const output = join(parent, 'existing');
    try {
      await (await import('node:fs/promises')).mkdir(output);
      await expect(exec('node', ['scripts/standalone.mjs', output], { cwd: root })).rejects.toThrow(/EEXIST/);
    } finally { await rm(parent, { recursive: true, force: true }); }
  }, 120_000);
});