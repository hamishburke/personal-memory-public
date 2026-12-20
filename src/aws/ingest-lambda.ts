import type { APIGatewayProxyEventV2 } from 'aws-lambda';
import { createIngestApp } from '../http/ingest-app.ts';
import { InvalidPayloadError, processShortcutsUpload } from '../ingest/health.ts';
import { awsDeps } from './env.ts';
import { lambdaHandler } from './lambda-adapter.ts';
import { uploadKeysFromS3Event } from './s3-events.ts';

const env = awsDeps();
const app = createIngestApp(
  { blobs: env.blobs, raw: env.raw, series: env.series, captures: env.captures, uploader: env.uploader },
  env.ingestTokens(),
);
const http = lambdaHandler(app);

/** HTTP requests from API Gateway, and S3 notifications for Shortcuts uploads. */
export const handler = async (event: unknown) => {
  const keys = uploadKeysFromS3Event(event);
  if (keys === null) return http(event as APIGatewayProxyEventV2);
  for (const key of keys) {
    try {
      const res = await processShortcutsUpload(env, key);
      console.log(JSON.stringify({ event: 'shortcuts.upload-processed', key, ingestId: res.ingestId, metrics: res.metrics, skipped: res.skipped }));
    } catch (err) {
      // A body that can never be read is kept raw and reported; retrying won't help.
      if (err instanceof InvalidPayloadError) {
        console.error(JSON.stringify({ event: 'shortcuts.upload-rejected', key, error: err.message }));
        continue;
      }
      throw err; // anything else: Lambda retries, and processing is idempotent
    }
  }
  return { processed: keys.length };
};
