export function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
}

export function unauthorized(): Response {
  return json(401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
}

export function html(status: number, body: string, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

/** Reads a body with a size cap, so a huge upload fails fast instead of exhausting memory. */
export async function readBody(req: Request, maxBytes: number): Promise<Uint8Array> {
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (declared > maxBytes) throw new BodyTooLargeError(maxBytes);
  const buf = new Uint8Array(await req.arrayBuffer());
  if (buf.byteLength > maxBytes) throw new BodyTooLargeError(maxBytes);
  return buf;
}

export class BodyTooLargeError extends Error {
  constructor(public readonly limit: number) {
    super(`Body larger than ${limit} bytes`);
  }
}
