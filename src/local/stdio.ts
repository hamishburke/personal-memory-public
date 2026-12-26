import { serveStdio } from './serve.ts';

/**
 * Same tools over stdio against the local folder, for harnesses on this
 * machine: `claude mcp add memory -- npx tsx /path/to/src/local/stdio.ts`.
 */
await serveStdio();
