import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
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
  it('boots and serves initialize, tools/list, 401 and 405', async () => {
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
