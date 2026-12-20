import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, DeleteCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import type { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { googleIdentity, gateway, parseOauthApps, type Store, type RecordData } from '../web/access.ts';
import { lambdaHandler } from './lambda-adapter.ts';
import { verifyReport } from '../web/reports.ts';
import { json } from '../http/util.ts';

const TableName = process.env.PM_SESSIONS!;
const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const lambda = new LambdaClient({});
const base = process.env.PM_ORIGIN!;
const store: Store = {
  async read(pk, consume) {
    const args = { TableName, Key: { pk } };
    // Delete + ALL_OLD is one operation, including under parallel token requests.
    const record = consume
      ? (await db.send(new DeleteCommand({ ...args, ReturnValues: 'ALL_OLD' }))).Attributes
      : (await db.send(new GetCommand({ ...args, ConsistentRead: true }))).Item;
    return record as RecordData | undefined;
  },
  async put(pk, value) {
    await db.send(
      new PutCommand({ TableName, Item: { pk, ...value }, ConditionExpression: 'attribute_not_exists(pk)' }),
    );
  },
  async remove(pk) {
    await db.send(new DeleteCommand({ TableName, Key: { pk } }));
  },
};

// Private, IAM-authorised calls. Do not forward cookies, credentials or arbitrary headers.
async function dispatch(req: Request, agent?: string, binding?:string) {
  const url = new URL(req.url);
  if (!agent && req.method === 'GET' && ['/api/backup', '/api/security'].includes(url.pathname)) {
    const pk = 'report:' + url.pathname.slice(5);
    const item = (await db.send(new GetCommand({ TableName, Key: { pk }, ConsistentRead: true }))).Item;
    if (!item || item.exp <= Date.now() / 1000)
      return json(503, { error: 'GitHub report unavailable or older than 48 hours. Check GitHub Actions.' });
    return json(200, { ...item.report, reportedAt: item.reportedAt });
  }
  const payload = {
    path: url.pathname + url.search,
    method: req.method,
    agent,
    binding,
    body: req.method === 'POST' ? await req.text() : undefined,
    protocol: req.headers.get('mcp-protocol-version') ?? undefined,
  };
  if (Buffer.byteLength(payload.body ?? '') > 256 * 1024) return json(413, { error: 'Request too large' });
  const result = await lambda.send(
    new InvokeCommand({
      FunctionName: agent ? process.env.PM_MCP_FN : process.env.PM_UI_FN,
      Payload: Buffer.from(JSON.stringify(payload)),
    }),
  );
  if (result.FunctionError || !result.Payload) return json(502, { error: 'Service unavailable' });
  const r = JSON.parse(Buffer.from(result.Payload).toString()) as APIGatewayProxyStructuredResultV2;
  const headers = new Headers();
  for (const key of ['content-type', 'allow', 'mcp-session-id', 'mcp-protocol-version']) {
    if (r.headers?.[key]) headers.set(key, String(r.headers[key]));
  }
  headers.set('cache-control', 'no-store');
  return new Response(
    [202, 204, 304].includes(r.statusCode!) && !r.body
      ? null
      : Buffer.from(r.body ?? '', r.isBase64Encoded ? 'base64' : 'utf8'),
    { status: r.statusCode, headers },
  );
}

export const handler = lambdaHandler(async (req) => {
  if (new URL(req.url).origin !== base) return json(403, { error: 'Invalid origin' });
  try {
    const kind = new URL(req.url).pathname.match(/^\/reports\/(backup|security)$/)?.[1];
    if (req.method === 'POST' && kind) {
      const report = await verifyReport(req, kind).catch(() => null);
      if (!report) return json(403, { error: 'Not authorised' });
      await db.send(
        new PutCommand({
          TableName,
          Item: {
            pk: 'report:' + kind,
            report,
            reportedAt: Date.now(),
            exp: Math.floor(Date.now() / 1000) + 172800,
          },
        }),
      );
      return json(200, { received: true });
    }
    const config = await db.send(
      new GetCommand({ TableName, Key: { pk: 'config:google' }, ConsistentRead: true }),
    );
    const googleId: string = process.env.PM_GOOGLE_CLIENT_ID || (config.Item?.clientId ?? '');
    if (
      !googleId &&
      !['/', '/mcp', '/authorize'].includes(new URL(req.url).pathname) &&
      !new URL(req.url).pathname.startsWith('/.well-known/')
    )
      return json(401, { error: 'Google sign-in is not configured' });
    const app = gateway({
      base,
      googleId,
      db: store,
      verify: googleIdentity(googleId, process.env.PM_OWNER!),
      owner: (req) => dispatch(req),
      mcp: (req, label, binding) => dispatch(req, label, binding),
      apps: parseOauthApps(process.env.PM_OAUTH_APPS),
    });
    return await app(req);
  } catch {
    return json(503, { error: 'Sign-in unavailable' });
  }
});
