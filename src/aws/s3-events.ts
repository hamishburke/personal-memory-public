import { isShortcutsUpload } from '../ingest/health.ts';

interface S3EventLike {
  Records?: { s3?: { object?: { key?: string } } }[];
}

/**
 * Keys of Shortcuts uploads in an S3 event notification, URL-decoded as S3
 * sends them ("+" is a space). Null when the event is not from S3.
 */
export function uploadKeysFromS3Event(event: unknown): string[] | null {
  const records = (event as S3EventLike)?.Records;
  if (!Array.isArray(records)) return null;
  return records
    .map((r) => r.s3?.object?.key)
    .filter((k): k is string => typeof k === 'string')
    .map((k) => decodeURIComponent(k.replace(/\+/g, ' ')))
    .filter(isShortcutsUpload);
}
