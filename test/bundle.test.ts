import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { sha256Hex } from '../src/core/auth.ts';

/**
 * Loads the exact bundle `cdk synth` produced for the MCP Lambda and drives
 * it with API Gateway events. initialize and tools/list touch no AWS service,
 * so this proves the deployed artefact boots and speaks MCP, offline.
 * Run after `npm run synth` (npm run check does both).
 */
const OUT = fileURLToPath(new URL('../cdk.out/', import.meta.url));

function findBundle(marker: string): string | undefined {
  if (!existsSync(OUT)) return undefined;
  // cdk.out keeps bundles from earlier builds, so only look at ones the latest synth refers to.
  const manifests = readdirSync(OUT).filter((f) => f.endsWith('.assets.json')).map((f) => readFileSync(join(OUT, f), 'utf8'));
  for (const dir of new Set(manifests.flatMap((m) => m.match(/asset\.[0-9a-f]{64}/g) ?? []))) {
    const file = join(OUT, dir, 'index.mjs');
    if (existsSync(file) && readFileSync(file, 'utf8').includes(marker)) return file;
  }
  return undefined;
}

const mcpBundle = findBundle('stateless and has no SSE stream');

describe.skipIf(!mcpBundle)('bundled MCP Lambda', () => {
  it('serves MCP and runs both retrieval tools against a loopback DynamoDB fixture', async ({onTestFinished}) => {
    let scans = 0;
    let status = 'active';
    const db = createServer((req, res) => {
      req.resume();
      scans++;
      res.setHeader('content-type', 'application/x-amz-json-1.0');
      res.end(JSON.stringify({ Items: [{
        id: { S: 'bike' }, category: { S: 'preferences' }, status: { S: status },
        statement: { S: 'Prefers bicycle journeys.' }, tags: { L: [] },
        assertedBy: { S: 'user' }, recordedAt: { S: '2025-01-01' }, updatedAt: { S: '2025-01-01' },
        provenance: { M: { source: { S: 'test' }, rawRefs: { L: [] } } },
      }] }));
    });
    db.listen(0, '127.0.0.1');
    await once(db,'listening');
    onTestFinished(() => { db.close(); db.closeAllConnections(); vi.unstubAllEnvs(); });
    const address = db.address();
    if (!address || typeof address === 'string') throw Error('No loopback address');
    vi.stubEnv('AWS_ENDPOINT_URL_DYNAMODB', 'http://127.0.0.1:' + address.port);
    vi.stubEnv('AWS_ACCESS_KEY_ID', 'fixture');
    vi.stubEnv('AWS_SECRET_ACCESS_KEY', 'fixture');
    vi.stubEnv('AWS_IGNORE_CONFIGURED_ENDPOINT_URLS','false');
    Object.assign(process.env, {
      AWS_REGION: 'ap-southeast-6',
      PM_BUCKET: 'unused',
      PM_FACTS_TABLE: 'unused',
      PM_MCP_TOKENS: `smoke:${sha256Hex('smoke-token')}`,
    });
    const { handler } = (await import(pathToFileURL(mcpBundle!).href)) as {
      handler: (e: APIGatewayProxyEventV2) => Promise<APIGatewayProxyStructuredResultV2>;
    };
    const event = (method: string, body?: unknown, auth = 'Bearer smoke-token'): APIGatewayProxyEventV2 =>
      ({
        version: '2.0',
        routeKey: '$default',
        rawPath: '/mcp',
        rawQueryString: '',
        headers: { authorization: auth, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-11-25' },
        requestContext: { domainName: 'x.execute-api.ap-southeast-6.amazonaws.com', http: { method } },
        body: body === undefined ? undefined : JSON.stringify(body),
        isBase64Encoded: false,
      }) as unknown as APIGatewayProxyEventV2;

    const init = await handler(event('POST', { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '1' } } }));
    expect(init.statusCode).toBe(200);
    expect(JSON.parse(init.body!).result.serverInfo.name).toBe('personal-memory');

    const notified = await handler(event('POST', { jsonrpc: '2.0', method: 'notifications/initialized' }));
    expect(notified.statusCode).toBe(202);

    const list = await handler(event('POST', { jsonrpc: '2.0', id: 2, method: 'tools/list' }));
    expect(JSON.parse(list.body!).result.tools).toHaveLength(9);

    async function call(name: string, args: object) {
      const response = await handler(event('POST', { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name, arguments: args } }));
      const result = JSON.parse(response.body!).result;
      expect(result.isError, result.content[0].text).not.toBe(true);
      return JSON.parse(result.content[0].text);
    }
    const ctx = await call('get_context', { objective: 'cycling' });
    expect(ctx.facts.preferences[0]).toMatchObject({ id: 'bike', match: 'semantic' });
    expect(scans).toBe(1);
    expect(await call('search_memory', { query: 'cycling' })).toMatchObject([{ id: 'bike', match: 'semantic' }]);
    expect(await call('search_memory', { query: 'cycling', keyword_only: true })).toEqual([]);
    expect(await call('search_memory', { query: 'cycling', categories: ['work'] })).toEqual([]);
    expect((await call('get_context', { objective: 'cycling', keyword_only: true })).facts).toEqual({});
    status = 'proposed';
    expect((await call('get_context', { objective: 'cycling' }))).toMatchObject({facts:{},pendingProposals:1});
    expect(await call('search_memory', { query: 'bicycle', include_proposed: true })).toEqual([]);
    status = 'retracted';
    expect(await call('search_memory', { query: 'cycling' })).toEqual([]);

    expect((await handler(event('POST', { jsonrpc: '2.0', id: 3, method: 'tools/list' }, 'Bearer wrong'))).statusCode).toBe(401);
    expect((await handler(event('GET'))).statusCode).toBe(405);
  });
});

it('bundle test has a bundle to load (run npm run synth first)', () => {
  if (process.env.REQUIRE_BUNDLE) expect(mcpBundle).toBeDefined();
});

const dashboardBundle = findBundle('pm-time-zone');
describe.skipIf(!dashboardBundle)('bundled dashboard', () => {
  it('tells the page the time zone it was deployed with', async () => {
    Object.assign(process.env, { PM_HOSTED: '1', PM_REGION: 'eu-west-1', PM_TIME_ZONE: 'Europe/London' });
    const { handler } = (await import(pathToFileURL(dashboardBundle!).href)) as { handler: (e: object) => Promise<{ statusCode: number; body: string }> };
    const page = await handler({ path: '/', method: 'GET' });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<meta name="pm-time-zone" content="Europe/London">');
  });
});
