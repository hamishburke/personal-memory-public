import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { fromResponse, toRequest } from '../src/aws/lambda-adapter.ts';
import { authenticate, parseTokenTable, sha256Hex } from '../src/core/auth.ts';

const event = (over: Partial<APIGatewayProxyEventV2>): APIGatewayProxyEventV2 =>
  ({
    version: '2.0',
    routeKey: '$default',
    rawPath: '/mcp',
    rawQueryString: 'a=1',
    headers: { 'content-type': 'application/json', authorization: 'Bearer x' },
    requestContext: { domainName: 'abc.execute-api.ap-southeast-6.amazonaws.com', http: { method: 'POST' } },
    isBase64Encoded: false,
    ...over,
  }) as APIGatewayProxyEventV2;

describe('lambda adapter', () => {
  it('builds a Request from an HTTP API v2 event, decoding base64 bodies', async () => {
    const req = toRequest(event({ body: Buffer.from('{"a":1}').toString('base64'), isBase64Encoded: true, cookies: ['c=1'] }));
    expect(req.url).toBe('https://abc.execute-api.ap-southeast-6.amazonaws.com/mcp?a=1');
    expect(req.method).toBe('POST');
    expect(req.headers.get('authorization')).toBe('Bearer x');
    expect(req.headers.get('cookie')).toBe('c=1');
    expect(await req.json()).toEqual({ a: 1 });
    expect(await toRequest(event({ body: '{"b":2}' })).json()).toEqual({ b: 2 });
  });

  it('ignores bodies on GET', () => {
    expect(toRequest(event({ body: 'x', requestContext: { http: { method: 'GET' } } as never })).body).toBeNull();
  });

  it('returns text as text and binary as base64', async () => {
    expect(await fromResponse(new Response('{"ok":true}', { status: 201, headers: { 'content-type': 'application/json' } }))).toEqual({
      statusCode: 201,
      headers: { 'content-type': 'application/json' },
      cookies: undefined,
      body: '{"ok":true}',
      isBase64Encoded: false,
    });
    const bin = await fromResponse(new Response(new Uint8Array([0, 255]), { headers: { 'content-type': 'application/octet-stream' } }));
    expect(bin).toMatchObject({ body: 'AP8=', isBase64Encoded: true });
    expect(await fromResponse(new Response(null, { status: 202 }))).toMatchObject({ statusCode: 202, body: '', isBase64Encoded: false });
  });
});

describe('auth', () => {
  const table = parseTokenTable(`claude-code:${sha256Hex('t1')}, iphone:${sha256Hex('t2')},claude-code:${sha256Hex('t1-next')}`);

  it('maps a bearer token to its label', () => {
    expect(authenticate(table, 'Bearer t1')).toBe('claude-code');
    expect(authenticate(table, 'bearer t1-next')).toBe('claude-code');
    expect(authenticate(table, 'Bearer t2')).toBe('iphone');
  });

  it('rejects everything else', () => {
    for (const h of [undefined, null, '', 'Bearer', 'Bearer nope', 'Basic dDE=', 't1', 'Bearer t1 extra']) {
      expect(authenticate(table, h)).toBeNull();
    }
    expect(authenticate([], 'Bearer t1')).toBeNull();
  });

  it('refuses malformed config rather than starting open', () => {
    expect(() => parseTokenTable('nolabel')).toThrow();
    expect(() => parseTokenTable('Bad Label:' + sha256Hex('x'))).toThrow();
    expect(() => parseTokenTable('ok:1234')).toThrow();
    expect(parseTokenTable('')).toEqual([]);
  });
});
