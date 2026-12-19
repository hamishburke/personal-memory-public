import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Bearer tokens, stored only as SHA-256 hashes, each with a label naming the
 * device or harness that holds it ("claude-code", "iphone"). The label, not
 * anything the client says, becomes `assertedBy` and raw-object provenance.
 *
 * Config format: "label:hexsha256,label2:hexsha256". Two entries with the same
 * label allow rotation without downtime.
 *
 * This is the proof-of-concept gate. OAuth 2.1 for hosted agents replaces it
 * (docs/web-access.md); the label-per-caller idea carries over as the client id.
 */
export type TokenTable = { label: string; hash: Buffer }[];

export function sha256Hex(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function parseTokenTable(config: string | undefined): TokenTable {
  if (!config) return [];
  return config
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((entry) => {
      const i = entry.lastIndexOf(':');
      const label = entry.slice(0, i);
      const hex = entry.slice(i + 1).toLowerCase();
      if (i <= 0 || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(label) || !/^[0-9a-f]{64}$/.test(hex)) {
        throw new Error(`Bad token entry (want label:sha256hex): ${entry.slice(0, 20)}…`);
      }
      return { label, hash: Buffer.from(hex, 'hex') };
    });
}

/** Returns the caller's label, or null. Compares against every entry in constant time. */
export function authenticate(table: TokenTable, authorization: string | null | undefined): string | null {
  const m = /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '');
  if (!m) return null;
  const presented = createHash('sha256').update(m[1]!, 'utf8').digest();
  let found: string | null = null;
  for (const { label, hash } of table) {
    if (timingSafeEqual(presented, hash) && found === null) found = label;
  }
  return found;
}
