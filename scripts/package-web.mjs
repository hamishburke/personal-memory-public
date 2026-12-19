import { build } from 'esbuild';
import { build as vite } from 'vite';
import { join } from 'node:path';
const out = process.argv[2];
if (!out) throw Error('Output directory required');
await vite({
  configFile: 'dashboard/vite.config.ts',
  publicDir: false,
  envFile: false,
  logLevel: 'warn',
  build: { outDir: join(out, 'dist'), emptyOutDir: false },
});
await build({
  entryPoints: ['src/cli/pm.ts'],
  outfile: join(out, 'cli.mjs'),
  platform: 'node',
  target: 'node26',
  format: 'esm',
  bundle: true,
  minify: true,
  define: { PM_PACKAGED: 'true' },
  banner: {
    js: "import { createRequire as pmRequire } from 'node:module'; const require = pmRequire(import.meta.url);",
  },
});
