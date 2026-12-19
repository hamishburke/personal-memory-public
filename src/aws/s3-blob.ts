import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { assertDeletable, type BlobStore, KeyExistsError, type PutOptions } from '../storage/blob.ts';

export class S3BlobStore implements BlobStore {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {}

  async put(key: string, body: Uint8Array | string, options: PutOptions = {}): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: options.contentType,
          Metadata: options.metadata,
          // S3 conditional write: 412 if the key already exists.
          IfNoneMatch: options.ifNoneMatch ? '*' : undefined,
        }),
      );
    } catch (err) {
      if (err instanceof S3ServiceException && err.$metadata.httpStatusCode === 412) {
        throw new KeyExistsError(key);
      }
      throw err;
    }
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      if (!res.Body) return new Uint8Array();
      return await res.Body.transformToByteArray();
    } catch (err) {
      if (err instanceof NoSuchKey) return null;
      throw err;
    }
  }

  /** Only series/ (derived data). With versioning on, S3 keeps the old version. */
  async delete(key: string): Promise<void> {
    assertDeletable(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async *list(prefix: string): AsyncIterable<string> {
    let token: string | undefined;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const obj of res.Contents ?? []) if (obj.Key) yield obj.Key;
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
  }
}

/**
 * Presigned PUT for large uploads (agent transcripts) that would not fit in an
 * API Gateway request. Metadata goes in a sidecar object written by the
 * caller, not in x-amz-meta headers, so the uploader only has to send the two
 * signed headers returned here.
 *
 * Pass a client from presignClient(): with the SDK's default checksum
 * setting, a CRC32 of the empty body is signed into the URL and every real
 * upload then fails.
 */
export async function presignPut(
  client: S3Client,
  bucket: string,
  key: string,
  contentType: string,
  expiresInSeconds = 900,
  signContentType = true,
): Promise<{ url: string; headers: Record<string, string> }> {
  // Clients such as Shortcuts add "; charset=utf-8" to the content type, so
  // for them only If-None-Match is signed (it is what keeps the key write-once).
  const command = new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    ContentType: signContentType ? contentType : undefined,
    IfNoneMatch: '*',
  });
  const url = await getSignedUrl(client, command, {
    expiresIn: expiresInSeconds,
    signableHeaders: new Set(signContentType ? ['content-type', 'if-none-match'] : ['if-none-match']),
  });
  return { url, headers: { 'content-type': contentType, 'if-none-match': '*' } };
}

export function presignClient(region: string): S3Client {
  return new S3Client({
    region,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}
