import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { authenticate, type TokenTable } from '../core/auth.ts';
import { buildServer, type MemoryDeps } from '../mcp/server.ts';
import { json, unauthorized } from './util.ts';

/**
 * MCP over Streamable HTTP, stateless, JSON responses.
 *
 * Why this shape fits Lambda:
 * - Stateless (no session id): any invocation can serve any request, so
 *   nothing has to survive between cold starts.
 * - enableJsonResponse: a POST gets one application/json reply instead of an
 *   SSE stream, so buffered API Gateway responses work and no response
 *   streaming is needed.
 * - GET (the optional server-to-client SSE stream) answers 405, which the
 *   spec allows. Left to the SDK it would open a stream that never ends and
 *   hold the Lambda until it times out.
 * - DELETE (session end) is meaningless without sessions: 405 too.
 */
export function createMcpApp(deps: MemoryDeps, tokens: TokenTable) {
  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname !== '/mcp') return json(404, { error: 'not found' });

    const caller = authenticate(tokens, req.headers.get('authorization'));
    if (!caller) return unauthorized();

    return serveMcp(req,deps,caller);
  };
}

/** Caller is established at the trusted boundary, never from a client-controlled header. */
export async function serveMcp(req: Request, deps:MemoryDeps, caller:string) {
  if (req.method !== 'POST') {
    return json(405, { jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed: this server is stateless and has no SSE stream' }, id: null }, { allow: 'POST' });
  }

  const server = buildServer(deps, caller);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(req);
  } finally {
    // Response body is already materialised in JSON mode; release the pair.
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}
