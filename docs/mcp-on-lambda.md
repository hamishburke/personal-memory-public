# MCP Streamable HTTP on Lambda: findings

The design doc's open question was how MCP's Streamable HTTP transport behaves on Lambda, and it said to prototype that first. These are the findings as of 17 Dec 2026.

## What the SDK supports today

- `@modelcontextprotocol/sdk` 1.32.2 implements protocol **2025-11-25**, its latest version. It does not yet implement the stateless 2026 revision mentioned in the research doc, which drops sessions and the init handshake.
- It ships `WebStandardStreamableHTTPServerTransport`, which maps a Web `Request` to a `Response`. That fits Lambda cleanly: convert the API Gateway event to a `Request`, and convert the `Response` back.

## The configuration that works

`src/http/mcp-app.ts`:

| Setting | Why |
|---|---|
| `sessionIdGenerator: undefined` (stateless) | Any invocation can serve any request, with no shared session store. A fresh `McpServer` and transport per request costs almost nothing. |
| `enableJsonResponse: true` | A POST gets one `application/json` reply instead of an SSE stream. Buffered API Gateway responses work, and Lambda response streaming isn't needed. |
| `GET /mcp` and `DELETE /mcp` → 405 | Left to the SDK, GET opens a server-to-client SSE stream that never ends, holding the Lambda until it times out (you pay for all of it). The spec allows 405 here, and the SDK client handles it. |

The protocol still has the 2025 handshake: `initialize`, then `notifications/initialized` (202), then calls. Each is a separate stateless invocation, which works because the server doesn't enforce session state in stateless mode.

## What's tested

- `test/e2e.test.ts`: the **official SDK client** (`StreamableHTTPClientTransport`) talks HTTP to a local server that converts each request into an API Gateway payload-2.0 event and calls the real Lambda handler. It covers connect, `tools/list`, tool calls, and a single JSON body with no session id, plus 401 and 405.
- `test/bundle.test.ts`: imports the minified ESM bundle `cdk synth` built for the Lambda and sends it `initialize`, `notifications/initialized` and `tools/list` events. This catches bundling problems (CJS-in-ESM `require`, missing deps) before deploy.

## What this design gives up

- **No server-to-client messages.** No progress notifications, sampling or elicitation mid-call. The memory tools don't need them.
- **The 29-second ceiling.** API Gateway HTTP APIs time out integrations at 30 s. Every tool here is a read or a small write; a long query or backfill shouldn't run inside a tool call.
- **Cold starts.** One MCP "connection" is three or more HTTP requests. Measured on 17 Dec 2026 from this laptop to ap-southeast-6: about 1.3–1.7 s for a request that hits a cold Lambda, and 40–250 ms warm (including S3 and DynamoDB reads).

## Region constraint found along the way

Lambda Function URLs (`AWS::Lambda::Url`) are **not available in ap-southeast-6** (Auckland), per AWS's regional availability data. The stack uses an API Gateway **HTTP API** instead: about US$1 per million requests, a 10 MB request limit, and the same event shape, so the handler would work unchanged behind a Function URL in another region.

## Alternative worth watching: Lambda Web Functions

AWS launched Lambda Web Functions in October 2026. Your code runs as a normal HTTP server, with native HTTP streaming and several concurrent requests per environment. That would allow full SSE (server notifications, long-lived streams) with no adapter. AWS lists it as available in "select regions" only. Check whether that includes ap-southeast-6 before considering a switch; the `Request`→`Response` app here would port with a thin wrapper.

## Verified against the deployed stack (17 Dec 2026)

`npm run live-check -- --write` passed every check against the real API Gateway and Lambda:
- 401 without a token and with the wrong scope; 405 on GET in under 60 ms; `initialize` returning one JSON body with no session id.
- The SDK client connecting and listing tools; reads from DynamoDB and S3.
- Health ingest writing raw (KMS) and Parquet, then reading it back over MCP; raw samples refused by default.
- A fact proposed over MCP, then rejected with owner AWS credentials.
- A transcript uploaded through the presigned conditional PUT.

Athena then read the Parquet sample back through the Glue table's partition projection, scanning 143 bytes.

## Still to verify

1. Claude Code itself (rather than the SDK client) with `claude mcp add --transport http … --header "Authorization: Bearer …"`.
2. Hermes (`mcp_servers` in `~/.hermes/config.yaml`) and OpenClaw (`openclaw mcp add`) with a custom `Authorization` header. Their docs list HTTP support, but I haven't checked header support.
3. claude.ai and other hosted agents: these need OAuth 2.1 (see [web access](web-access.md)). The bearer-header beta is limited to some orgs.
