import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { pathToFileURL } from 'node:url';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { parseTokenTable } from '../core/auth.ts';
import { lambdaHandler } from '../aws/lambda-adapter.ts';
import { createIngestApp } from '../http/ingest-app.ts';
import { createMcpApp } from '../http/mcp-app.ts';
import { createReviewApp } from '../http/review-app.ts';
import { KeyExistsError } from '../storage/blob.ts';
import { LOCAL_DATA_DIR, loadConfig } from './config.ts';
import { isShortcutsUpload, processShortcutsUpload } from '../ingest/health.ts';
import { localDeps } from './deps.ts';

/**
 * Local stand-in for API Gateway + Lambda. Each HTTP request is turned into
 * the same payload-2.0 event API Gateway sends, run through the same Lambda
 * handlers, and the result written back. Only the stores differ (a folder
 * instead of S3/DynamoDB), so what works here exercises the deployed code path.
 */
export interface DevServerOptions {
  root: string;
  port?: number;
  mcpTokens: string;
  ingestTokens: string;
  /** Owner scope: the tokens allowed to approve facts on the review page. */
  ownerTokens?: string;
  timeZone?: string;
  allowRawHealth?: boolean;
}

async function readAll(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

/** The paths the review app answers. Its own API carries nothing else. */
const REVIEW_PATHS = new Set(['/', '/login', '/fact', '/logout']);

function toEvent(req: IncomingMessage, body: Buffer): APIGatewayProxyEventV2 {
  const url = new URL(req.url ?? '/', 'http://local');
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(',') : v;
  const method = req.method ?? 'GET';
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: url.pathname,
    rawQueryString: url.search.slice(1),
    headers,
    requestContext: {
      accountId: 'local',
      apiId: 'local',
      domainName: headers.host ?? 'localhost',
      domainPrefix: 'local',
      http: { method, path: url.pathname, protocol: 'HTTP/1.1', sourceIp: req.socket.remoteAddress ?? '', userAgent: headers['user-agent'] ?? '' },
      requestId: randomBytes(8).toString('hex'),
      routeKey: '$default',
      stage: '$default',
      time: new Date().toUTCString(),
      timeEpoch: Date.now(),
    },
    body: body.length ? body.toString('base64') : undefined,
    isBase64Encoded: body.length > 0,
  };
}

export async function startDevServer(opts: DevServerOptions): Promise<{ url: string; server: Server; close: () => Promise<void> }> {
  const deps = localDeps(opts.root);
  const secret = randomBytes(32);
  const sign = (key: string) => createHmac('sha256', secret).update(key).digest('hex');
  let baseUrl = '';
  const uploader = {
    async createUpload(key: string, contentType: string) {
      return {
        url: `${baseUrl}/_local_upload/${encodeURIComponent(key)}?sig=${sign(key)}`,
        headers: { 'content-type': contentType, 'if-none-match': '*' },
      };
    },
  };
  const mcp = lambdaHandler(
    createMcpApp(
      { facts: deps.facts, series: deps.series, captures: deps.captures, raw: deps.raw, timeZone: opts.timeZone ?? 'Pacific/Auckland', allowRawHealth: opts.allowRawHealth ?? true },
      parseTokenTable(opts.mcpTokens),
    ),
  );
  const ingest = lambdaHandler(
    createIngestApp({ blobs: deps.blobs, raw: deps.raw, series: deps.series, captures: deps.captures, uploader }, parseTokenTable(opts.ingestTokens)),
  );
  const review = lambdaHandler(createReviewApp({ facts: deps.facts }, parseTokenTable(opts.ownerTokens ?? '')));

  const server = createServer(async (req, res) => {
    try {
      const body = await readAll(req);
      const path = new URL(req.url ?? '/', 'http://local').pathname;

      if (path.startsWith('/_local_upload/') && req.method === 'PUT') {
        // Plays the part of an S3 presigned PUT.
        const key = decodeURIComponent(path.slice('/_local_upload/'.length));
        const sig = Buffer.from(new URL(req.url ?? '', 'http://local').searchParams.get('sig') ?? '', 'hex');
        const want = Buffer.from(sign(key), 'hex');
        if (sig.length !== want.length || !timingSafeEqual(sig, want)) {
          res.writeHead(403).end();
          return;
        }
        try {
          await deps.blobs.put(key, body, { ifNoneMatch: true });
          // Plays the part of the S3 event notification.
          if (isShortcutsUpload(key)) await processShortcutsUpload(deps, key);
          res.writeHead(200).end();
        } catch (err) {
          res.writeHead(err instanceof KeyExistsError ? 412 : 500).end();
        }
        return;
      }

      const handler = path.startsWith('/ingest/') ? ingest : path === '/mcp' ? mcp : REVIEW_PATHS.has(path) ? review : null;
      if (!handler) {
        res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
        return;
      }
      const result = await handler(toEvent(req, body));
      const headers: Record<string, string | string[]> = { ...(result.headers as Record<string, string>) };
      if (result.cookies?.length) headers['set-cookie'] = result.cookies;
      res.writeHead(result.statusCode ?? 200, headers);
      res.end(result.body ? Buffer.from(result.body, result.isBase64Encoded ? 'base64' : 'utf8') : undefined);
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: baseUrl,
    server,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const cfg = loadConfig();
  if (!cfg.mcpTokens.length || !cfg.ingestTokens.length) {
    console.error('No tokens yet. Run:\n  npm run pm -- tokens new claude-code --scope mcp\n  npm run pm -- tokens new iphone --scope ingest');
    process.exit(1);
  }
  const { url } = await startDevServer({
    root: LOCAL_DATA_DIR,
    port: Number(process.env.PORT ?? 8787),
    mcpTokens: cfg.mcpTokens.join(','),
    ingestTokens: cfg.ingestTokens.join(','),
    ownerTokens: cfg.ownerTokens.join(','),
    timeZone: cfg.timeZone,
    allowRawHealth: true,
  });
  console.log(`personal-memory dev server on ${url}\n  MCP:    ${url}/mcp\n  Health: ${url}/ingest/apple-health\n  Review: ${url}/\n  Data:   ${LOCAL_DATA_DIR}`);
}
