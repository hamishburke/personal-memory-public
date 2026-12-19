import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, NoSuchKey, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3';
import { BatchWriteCommand, DynamoDBDocumentClient, GetCommand, ScanCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { sdkStreamMixin } from '@smithy/util-stream';
import { mockClient } from 'aws-sdk-client-mock';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { DynamoFactIndex } from '../src/aws/dynamo-fact-index.ts';
import { presignClient, presignPut, S3BlobStore } from '../src/aws/s3-blob.ts';
import type { Fact } from '../src/core/types.ts';
import { collect, KeyExistsError } from '../src/storage/blob.ts';

const s3 = mockClient(S3Client);
const ddb = mockClient(DynamoDBDocumentClient);
afterEach(() => {
  s3.reset();
  ddb.reset();
});

describe('S3BlobStore', () => {
  const store = new S3BlobStore(new S3Client({ region: 'ap-southeast-6' }), 'bucket');

  it('deletes only derived series objects, and refuses raw data and the fact log without calling S3', async () => {
    s3.on(DeleteObjectCommand).resolves({});
    await store.delete('series/apple-health/metrics/day=2026-12-17/X.parquet');
    expect(s3.commandCalls(DeleteObjectCommand)[0]!.args[0].input).toEqual({ Bucket: 'bucket', Key: 'series/apple-health/metrics/day=2026-12-17/X.parquet' });
    for (const key of ['raw/apple-health/2026/12/17/X.json.gz', 'facts/log/2026/12/X.json', 'series/../raw/x', '']) {
      await expect(store.delete(key)).rejects.toThrow(/Refusing to delete/);
    }
    expect(s3.commandCalls(DeleteObjectCommand)).toHaveLength(1);
  });

  it('sends If-None-Match for append-only writes and maps 412 to KeyExistsError', async () => {
    s3.on(PutObjectCommand).resolvesOnce({}).rejectsOnce(
      new S3ServiceException({ name: 'PreconditionFailed', $fault: 'client', $metadata: { httpStatusCode: 412 }, message: 'exists' }),
    );
    await store.put('raw/a', 'x', { ifNoneMatch: true, contentType: 'application/json' });
    expect(s3.commandCalls(PutObjectCommand)[0]!.args[0].input).toMatchObject({ Bucket: 'bucket', Key: 'raw/a', IfNoneMatch: '*', ContentType: 'application/json' });
    await expect(store.put('raw/a', 'x', { ifNoneMatch: true })).rejects.toBeInstanceOf(KeyExistsError);
  });

  it('omits If-None-Match for overwritable views', async () => {
    s3.on(PutObjectCommand).resolves({});
    await store.put('series/a', 'x');
    expect(s3.commandCalls(PutObjectCommand)[0]!.args[0].input.IfNoneMatch).toBeUndefined();
  });

  it('returns null for a missing key and bytes otherwise', async () => {
    s3.on(GetObjectCommand, { Key: 'missing' }).rejects(new NoSuchKey({ message: 'no', $metadata: {} }));
    s3.on(GetObjectCommand, { Key: 'here' }).resolves({ Body: sdkStreamMixin(Readable.from([Buffer.from('hello')])) });
    expect(await store.get('missing')).toBeNull();
    expect(Buffer.from((await store.get('here'))!).toString()).toBe('hello');
  });

  it('pages through listings', async () => {
    s3.on(ListObjectsV2Command)
      .resolvesOnce({ Contents: [{ Key: 'p/1' }, { Key: 'p/2' }], IsTruncated: true, NextContinuationToken: 't' })
      .resolvesOnce({ Contents: [{ Key: 'p/3' }], IsTruncated: false });
    expect(await collect(store.list('p/'))).toEqual(['p/1', 'p/2', 'p/3']);
    expect(s3.commandCalls(ListObjectsV2Command)[1]!.args[0].input.ContinuationToken).toBe('t');
  });
});

describe('presignPut', () => {
  it('signs content-type and if-none-match, with no checksum baked into the URL', async () => {
    s3.restore(); // presigning is local; use the real client
    const client = presignClient('ap-southeast-6');
    Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: 'secret' });
    const { url, headers } = await presignPut(client, 'bucket', 'raw/transcripts/x.jsonl.gz', 'application/gzip');
    const u = new URL(url);
    expect(u.hostname).toBe('bucket.s3.ap-southeast-6.amazonaws.com');
    expect(u.searchParams.get('X-Amz-SignedHeaders')).toBe('content-type;host;if-none-match');
    expect(u.searchParams.get('X-Amz-Expires')).toBe('900');
    expect([...u.searchParams.keys()].filter((k) => /checksum/i.test(k))).toEqual([]);
    expect(headers).toEqual({ 'content-type': 'application/gzip', 'if-none-match': '*' });
  });
});

describe('DynamoFactIndex', () => {
  const fact = (id: string): Fact => ({
    id,
    category: 'goals',
    statement: id,
    status: 'active',
    assertedBy: 'user',
    recordedAt: 'x',
    updatedAt: 'x',
    tags: [],
    provenance: { source: 'test', rawRefs: [] },
  });
  const index = new DynamoFactIndex(new DynamoDBClient({ region: 'ap-southeast-6' }), 'facts');

  it('writes a transition atomically', async () => {
    ddb.on(TransactWriteCommand).resolves({});
    await index.put([fact('a'), fact('b')]);
    expect(ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems).toHaveLength(2);
  });

  it('stores the lifecycle attributes as ordinary attributes, so the table needs no migration', async () => {
    // DynamoDB is schemaless: the item is written as it stands, so a fact
    // with expiresAt, confidence and scope needs no table change.
    const withMeta: Fact = { ...fact('a'), expiresAt: '2027-03-14', confidence: 'low', scope: 'seasonal' };
    ddb.on(TransactWriteCommand).resolves({});
    ddb.on(GetCommand).resolves({ Item: withMeta });
    await index.put([withMeta]);
    const written = ddb.commandCalls(TransactWriteCommand)[0]!.args[0].input.TransactItems![0]!.Put!.Item as Fact;
    expect(written).toMatchObject({ expiresAt: '2027-03-14', confidence: 'low', scope: 'seasonal' });
    expect(await index.get('a')).toMatchObject({ expiresAt: '2027-03-14', confidence: 'low', scope: 'seasonal' });
  });

  it('scans every page', async () => {
    ddb.on(ScanCommand).resolvesOnce({ Items: [fact('a')], LastEvaluatedKey: { id: 'a' } }).resolvesOnce({ Items: [fact('b')] });
    expect((await index.all()).map((f) => f.id)).toEqual(['a', 'b']);
  });

  it('replaceAll deletes stale items and retries unprocessed ones', async () => {
    ddb.on(ScanCommand).resolves({ Items: [fact('a'), fact('stale')] });
    ddb.on(BatchWriteCommand)
      .resolvesOnce({ UnprocessedItems: { facts: [{ DeleteRequest: { Key: { id: 'stale' } } }] } })
      .resolvesOnce({});
    await index.replaceAll([fact('a'), fact('b')]);
    const calls = ddb.commandCalls(BatchWriteCommand).map((c) => c.args[0].input.RequestItems!.facts);
    expect(calls[0]).toEqual([
      { PutRequest: { Item: fact('a') } },
      { PutRequest: { Item: fact('b') } },
      { DeleteRequest: { Key: { id: 'stale' } } },
    ]);
    expect(calls[1]).toEqual([{ DeleteRequest: { Key: { id: 'stale' } } }]);
  });
});

describe('S3 upload events', () => {
  it('picks out Shortcuts upload keys, URL-decoded, and ignores everything else', async () => {
    const { uploadKeysFromS3Event } = await import('../src/aws/s3-events.ts');
    const rec = (key: string) => ({ s3: { object: { key } } });
    expect(uploadKeysFromS3Event({ Records: [rec('raw/apple-health-shortcuts/2026/12/18/01ABC.upload.json'), rec('raw/apple-health-shortcuts/2026/12/18/01ABC.upload.meta.json'), rec('raw/transcripts/x.jsonl.gz'), rec('raw/apple-health-shortcuts/a+b%2Bc.upload.json')] })).toEqual([
      'raw/apple-health-shortcuts/2026/12/18/01ABC.upload.json',
      'raw/apple-health-shortcuts/a b+c.upload.json',
    ]);
    expect(uploadKeysFromS3Event({ rawPath: '/ingest/shortcuts' })).toBeNull();
  });
});
