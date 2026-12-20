import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { localDeps } from '../src/local/deps.ts';
import { quote, review } from './review.ts';
import { demo } from './demo.ts';

const usage = `personal-memory-mcp [demo|review|--help]
  demo     Try two clients and a scripted correction in a disposable folder.
  review   Review pending facts in your terminal. Decisions are permanent.
  no args  Serve MCP over stdio.
Set PM_DATA_DIR to an absolute private folder for review and stdio.`;

const [command, ...extra] = process.argv.slice(2);
const root = process.env.PM_DATA_DIR;
if (extra.length || (command !== undefined && !['demo', 'review', '--help', '-h'].includes(command))) {
  console.error(usage);
  process.exitCode = 2;
} else if (command === '--help' || command === '-h') {
  console.log(usage);
} else if (command === 'demo') {
  await demo();
} else if (!root || !isAbsolute(root)) {
  console.error('Set PM_DATA_DIR to an absolute path for your local Personal Memory folder.');
  process.exitCode = 2;
} else if (command === 'review') {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('Review requires an interactive terminal.');
    process.exitCode = 2;
  } else {
    console.log('Reviewing ' + quote(root));
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    try {
      await review(localDeps(root).facts, prompt => terminal.question(prompt), console.log);
    } finally {
      terminal.close();
    }
  }
} else {
  await import('../src/local/stdio.ts');
}
