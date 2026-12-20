import { authenticate, type TokenTable } from '../core/auth.ts';
import { ingestCapture } from '../ingest/capture.ts';
import { InvalidPayloadError, ingestHealthAutoExport, ingestHealthConnect, ingestShortcuts, startShortcutsUpload } from '../ingest/health.ts';
import { startTranscriptUpload, type Uploader, validateTranscriptRequest } from '../ingest/transcripts.ts';
import type { BlobStore } from '../storage/blob.ts';
import type { CaptureStore } from '../storage/captures.ts';
import type { RawStore } from '../storage/raw.ts';
import type { SeriesStore } from '../storage/series.ts';
import { BodyTooLargeError, json, readBody, unauthorized } from './util.ts';

export interface IngestDeps {
  blobs: BlobStore;
  raw: RawStore;
  series: SeriesStore;
  captures: CaptureStore;
  uploader: Uploader;
}

/**
 * The whole Lambda event must fit in 6 MB, and a JSON body is escaped inside
 * it, so quotes count double. Measured on the live API: about 5.5 MB of plain
 * text gets through, typical health JSON about 5.2 MB. Above that API Gateway
 * answers 413 itself. Bigger Shortcuts bodies go through /ingest/shortcuts/upload.
 */
const MAX_HEALTH_BODY = 5 * 1024 * 1024;
const TOO_BIG = 'Body larger than 5 MB. Split it into smaller pushes, or POST /ingest/shortcuts/upload for a link to PUT it to (Shortcuts bodies only).';

const MAX_CAPTURE_BODY = 1024 * 1024;

const ROUTES = new Set(['/ingest/apple-health', '/ingest/health-connect', '/ingest/shortcuts', '/ingest/shortcuts/upload', '/ingest/transcripts', '/ingest/capture']);

/** Headers Health Auto Export sends, kept as raw-object metadata. */
const HAE_HEADERS = ['automation-name', 'automation-id', 'automation-aggregation', 'automation-period', 'session-id'];

export function createIngestApp(deps: IngestDeps, tokens: TokenTable) {
  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;
    if (!ROUTES.has(pathname)) return json(404, { error: 'not found' });

    const caller = authenticate(tokens, req.headers.get('authorization'));
    if (!caller) return unauthorized();
    if (req.method !== 'POST') return json(405, { error: 'method not allowed' }, { allow: 'POST' });

    try {
      if (pathname === '/ingest/apple-health') {
        const body = await readBody(req, MAX_HEALTH_BODY);
        const meta: Record<string, string | undefined> = { caller };
        for (const h of HAE_HEADERS) meta[h] = req.headers.get(h) ?? undefined;
        const result = await ingestHealthAutoExport(deps, body, meta);
        console.log(JSON.stringify({ event: 'health.ingested', caller, ingestId: result.ingestId, metrics: result.metrics, workouts: result.workouts, skipped: result.skipped }));
        return json(200, result);
      }
      if (pathname === '/ingest/health-connect') {
        const body = await readBody(req, MAX_HEALTH_BODY);
        const dryRun = ['1', 'true'].includes(url.searchParams.get('dryRun') ?? '');
        const result = await ingestHealthConnect(deps, body, { caller }, { dryRun });
        console.log(JSON.stringify({ event: 'health-connect.ingested', caller, dryRun, ingestId: result.ingestId, metrics: result.metrics, workouts: result.workouts, skipped: result.skipped }));
        return json(200, result);
      }
      if (pathname === '/ingest/capture') {
        const body = await readBody(req, MAX_CAPTURE_BODY);
        const dryRun = ['1', 'true'].includes(url.searchParams.get('dryRun') ?? '');
        const result = await ingestCapture(deps, body, caller, dryRun);
        console.log(JSON.stringify({ event: 'capture.stored', caller, dryRun, ingestId: result.ingestId, characters: result.capture.characters }));
        return json(200, result);
      }
      if (pathname === '/ingest/shortcuts/upload') {
        const q = url.searchParams;
        const result = await startShortcutsUpload(deps, caller, { metric: q.get('metric') ?? undefined, unit: q.get('unit') ?? undefined, group: q.get('group') ?? undefined });
        console.log(JSON.stringify({ event: 'shortcuts.upload-started', caller, ingestId: result.ingestId }));
        return json(200, result);
      }
      if (pathname === '/ingest/shortcuts') {
        const body = await readBody(req, MAX_HEALTH_BODY);
        const q = url.searchParams;
        const dryRun = q.get('dryRun') === '1' || q.get('dryRun') === 'true';
        const result = await ingestShortcuts(deps, body, { caller }, {
          metric: q.get('metric') ?? undefined,
          unit: q.get('unit') ?? undefined,
          group: q.get('group') ?? undefined,
          dryRun,
        });
        console.log(JSON.stringify({ event: 'shortcuts.ingested', caller, dryRun, ingestId: result.ingestId, metrics: result.metrics, skipped: result.skipped }));
        return json(200, result);
      }
      const body = await readBody(req, 64 * 1024);
      let parsed: unknown;
      try {
        parsed = JSON.parse(new TextDecoder().decode(body));
      } catch {
        return json(400, { error: 'Body is not JSON' });
      }
      let request;
      try {
        request = validateTranscriptRequest(parsed);
      } catch (err) {
        return json(400, { error: (err as Error).message });
      }
      const result = await startTranscriptUpload(deps, request, caller);
      console.log(JSON.stringify({ event: 'transcript.upload-started', caller, ingestId: result.ingestId, harness: request.harness }));
      return json(200, result);
    } catch (err) {
      if (err instanceof BodyTooLargeError) return json(413, { error: err.limit === MAX_HEALTH_BODY ? TOO_BIG : err.message });
      if (err instanceof InvalidPayloadError) return json(400, { error: err.message });
      // Never log payloads: health data stays out of CloudWatch.
      console.error(JSON.stringify({ event: 'ingest.error', path: pathname, error: (err as Error).message }));
      return json(500, { error: 'internal error' });
    }
  };
}
