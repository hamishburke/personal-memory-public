import { isAbsolute } from 'node:path';

if (!process.env.PM_DATA_DIR || !isAbsolute(process.env.PM_DATA_DIR)) {
  throw Error('Set PM_DATA_DIR to an absolute path for your local Personal Memory folder.');
}
await import('../src/local/stdio.ts');
