import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

/**
 * API Gateway HTTP API (payload format 2.0) <-> Web Request/Response.
 * Lambda Function URLs use the same event shape, so this works for both.
 */
export function toRequest(event: APIGatewayProxyEventV2): Request {
  const headers = new Headers();
  for (const [k, v] of Object.entries(event.headers ?? {})) if (v !== undefined) headers.set(k, v);
  if (event.cookies?.length) headers.set('cookie', event.cookies.join('; '));
  const host = event.requestContext.domainName ?? headers.get('host') ?? 'localhost';
  const url = `https://${host}${event.rawPath}${event.rawQueryString ? `?${event.rawQueryString}` : ''}`;
  const method = event.requestContext.http.method;
  const hasBody = event.body !== undefined && event.body !== null && method !== 'GET' && method !== 'HEAD';
  const body = hasBody ? (event.isBase64Encoded ? Buffer.from(event.body!, 'base64') : Buffer.from(event.body!, 'utf8')) : undefined;
  return new Request(url, { method, headers, body });
}

const TEXTUAL = /^(application\/(json|.*\+json|javascript|xml)|text\/)/i;

export async function fromResponse(res: Response): Promise<APIGatewayProxyStructuredResultV2> {
  const headers: Record<string, string> = {};
  const cookies: string[] = [];
  res.headers.forEach((value, key) => {
    if (key === 'set-cookie') cookies.push(value);
    else headers[key] = value;
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const textual = buf.length === 0 || TEXTUAL.test(res.headers.get('content-type') ?? '');
  return {
    statusCode: res.status,
    headers,
    cookies: cookies.length ? cookies : undefined,
    body: textual ? buf.toString('utf8') : buf.toString('base64'),
    isBase64Encoded: !textual,
  };
}

export function lambdaHandler(app: (req: Request) => Promise<Response>) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> =>
    fromResponse(await app(toRequest(event)));
}
