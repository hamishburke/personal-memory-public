import { hybridSearch } from './hybrid-search.ts';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';
import type { RecordData } from '../web/access.ts';
import type { ReviewContext } from '../mcp/backlog.ts';
import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { createMcpApp, serveMcp } from '../http/mcp-app.ts';
import { awsDeps } from './env.ts';
import { fromResponse, lambdaHandler } from './lambda-adapter.ts';

// Built once per execution environment, reused across warm invocations.
const env = awsDeps();
const app = createMcpApp(
  {
    rank: hybridSearch, facts: env.facts(),
    series: env.series,
    captures: env.captures,
    raw: env.raw,
    timeZone: env.timeZone,
    allowRawHealth: env.allowRawHealth,
  },
  env.mcpTokens(),
);

const legacy = lambdaHandler(app);
const reviewDb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
function hostedReview(binding?:string): ReviewContext | undefined {
  const TableName=process.env.PM_REVIEW_TABLE, base=process.env.PM_REVIEW_ORIGIN;
  if (!TableName || !base || !binding || !/^[\w-]{43}$/.test(binding)) return;
  return {base,binding,db:{
    async read(pk) {
      if (!pk.startsWith('review-grant:')) throw Error('Invalid review key');
      return (await reviewDb.send(new GetCommand({TableName,Key:{pk},ConsistentRead:true}))).Item as RecordData|undefined;
    },
    async put(pk,data) {
      if (!pk.startsWith('review-request:')) throw Error('Invalid review key');
      await reviewDb.send(new PutCommand({TableName,Item:{pk,...data},ConditionExpression:'attribute_not_exists(pk)'}));
    },
  }};
}
interface PrivateCall {
  binding?: string;
  agent: string;
  path: string;
  method: string;
  body?: string;
  protocol?: string;
}
// Only the proxy principal can submit the private event shape over Lambda Invoke.
// HTTP API events always take the existing, independently authenticated token path.
export async function handler(event: APIGatewayProxyEventV2 | PrivateCall) {
  if ('requestContext' in event) return legacy(event);
  if (!['claude-web', 'chatgpt-web'].includes(event.agent) || event.path.split('?')[0] !== '/mcp')
    return { statusCode: 403 };
  const headers = new Headers({
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
  });
  if (event.protocol) headers.set('mcp-protocol-version', event.protocol);
  return fromResponse(
    await serveMcp(
      new Request('https://private.invalid/mcp', { method: event.method, headers, body: event.body }),
      { rank: hybridSearch, facts: env.facts(), series: env.series, captures: env.captures, raw: env.raw, timeZone: env.timeZone, review: hostedReview(event.binding), allowRawHealth: false },
      event.agent,
    ),
  );
}
