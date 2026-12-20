import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildServer } from '../mcp/server.ts';
import { LOCAL_DATA_DIR, loadConfig } from './config.ts';
import { localDeps } from './deps.ts';

/**
 * Same tools over stdio against the local folder, for harnesses on this
 * machine: `claude mcp add memory -- npx tsx /path/to/src/local/stdio.ts`.
 */
const cfg = loadConfig();
const deps = localDeps(LOCAL_DATA_DIR);
const server = buildServer(
  { facts: deps.facts, series: deps.series, captures: deps.captures, raw: deps.raw, timeZone: cfg.timeZone, allowRawHealth: true },
  process.env.PM_CALLER ?? 'local-stdio',
);
await server.connect(new StdioServerTransport());
