import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { parseTokenTable } from '../core/auth.ts';
import { FactService } from '../core/fact-service.ts';
import { CaptureStore } from '../storage/captures.ts';
import { FactLog } from '../storage/fact-log.ts';
import { RawStore } from '../storage/raw.ts';
import { SeriesStore } from '../storage/series.ts';
import { DynamoFactIndex } from './dynamo-fact-index.ts';
import { presignClient, presignPut, S3BlobStore } from './s3-blob.ts';

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

/** Wires the real AWS stores from the Lambda environment (set by infra/stack.ts). */
export function awsDeps() {
  const region = need('AWS_REGION');
  const bucket = need('PM_BUCKET');
  const s3 = new S3Client({ region });
  const blobs = new S3BlobStore(s3, bucket);
  const raw = new RawStore(blobs);
  const series = new SeriesStore(blobs);
  const signer = presignClient(region);
  return {
    region,
    bucket,
    blobs,
    raw,
    series,
    captures: new CaptureStore(blobs),
    timeZone: process.env.PM_TIME_ZONE || 'Pacific/Auckland',
    allowRawHealth: process.env.PM_ALLOW_RAW_HEALTH === 'true',
    uploader: {
      createUpload: (key: string, contentType: string, opts?: { signContentType?: boolean }) =>
        presignPut(signer, bucket, key, contentType, 900, opts?.signContentType ?? true),
    },
    facts: () => new FactService(new FactLog(blobs), new DynamoFactIndex(new DynamoDBClient({ region }), need('PM_FACTS_TABLE'))),
    // Empty means nobody gets in (fail closed), not "auth off".
    mcpTokens: () => parseTokenTable(process.env.PM_MCP_TOKENS),
    ingestTokens: () => parseTokenTable(process.env.PM_INGEST_TOKENS),
    ownerTokens: () => parseTokenTable(process.env.PM_OWNER_TOKENS),
  };
}
