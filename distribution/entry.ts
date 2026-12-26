import { isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { localDeps } from '../src/local/deps.ts';
import { quote, review } from './review.ts';
import { demo } from './demo.ts';

declare const PM_PACKAGED: boolean;

const usage = `personal-memory-mcp [demo|review|--help]
  demo     Try two clients and a scripted correction in a disposable folder.
  review   Review pending facts in your terminal. Decisions are permanent.
  no args  Serve MCP over stdio, with your dashboard. Open it from “Open Personal Memory” in the folder.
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
  const { CALLER, serveStdio } = await import('../src/local/serve.ts');
  const { REPO_ROOT, localTimeZone } = await import('../src/local/config.ts');
  const { startLocalDashboard } = await import('../src/local/dashboard.ts');
  let reviewAt: string | undefined;
  try {
    await startLocalDashboard({
      root, deps: localDeps(root), timeZone: localTimeZone(), caller: CALLER, serverPath: process.argv[1],
      ui: join(REPO_ROOT, typeof PM_PACKAGED !== 'undefined' && PM_PACKAGED ? 'dashboard' : 'dashboard/dist'),
    });
    reviewAt = 'To approve suggestions, the user opens the file “Open Personal Memory” in the folder they chose for Personal Memory. Tell them that when something is waiting. Only they can do it: never open, read or change that file or folder yourself.';
  } catch (error) {
    // The tools still work without the dashboard. Say why on stderr, because stdout carries the protocol.
    console.error('Dashboard unavailable: ' + ((error as NodeJS.ErrnoException).code ?? 'unknown'));
  }
  await serveStdio(reviewAt);
}
