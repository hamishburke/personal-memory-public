import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { buildServer } from '../mcp/server.ts';
import { LOCAL_DATA_DIR, localTimeZone } from './config.ts';
import { localDeps } from './deps.ts';

export const CALLER = process.env.PM_CALLER ?? 'local-stdio';

/** The MCP tools over stdio, against the local folder. */
export async function serveStdio(reviewAt?: string) {
  const deps = localDeps(LOCAL_DATA_DIR);
  const server = buildServer(
    { facts: deps.facts, series: deps.series, captures: deps.captures, raw: deps.raw, timeZone: localTimeZone(), allowRawHealth: true, reviewAt },
    CALLER,
  );
  await server.connect(new StdioServerTransport());
}
