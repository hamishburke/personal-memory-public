import { createHmac, timingSafeEqual } from 'node:crypto';
import { sha256Hex, type TokenTable } from './auth.ts';

/**
 * The owner session for the phone review surface.
 *
 * A session is a signed value in a cookie: `<expiresAtMs>.<hmac>`, where the
 * HMAC key is the owner token's own SHA-256 hash. Two consequences, both
 * wanted:
 *
 * - Rotating the owner token retires every session it signed, because the old
 *   hash is no longer in the table.
 * - The cookie carries no label and no token material: it is a signature, so
 *   it leaks nothing that the token file does not already hold.
 *
 * The approver identity is never taken from the cookie. It is always `user`.
 */

/** How long a signed session stays valid. Seven days: long enough to bookmark the page on a phone. */
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

export const SESSION_COOKIE = 'pm_review';

function mac(key: Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest();
}

/** Signs a session for the presented token. The label is part of the signed data, not the cookie. */
export function signSession(token: string, label: string, expiresAtMs: number): string {
  const key = Buffer.from(sha256Hex(token), 'hex');
  return `${expiresAtMs}.${mac(key, `${expiresAtMs}.${label}`).toString('hex')}`;
}

/**
 * Returns the label of the owner token that signed the session, or null.
 *
 * Every entry in the table is tried and every comparison is constant time, so
 * a wrong signature costs the same as a right one and a near-miss reveals
 * nothing about which entry it nearly matched.
 */
export function verifySession(value: string | undefined, table: TokenTable, nowMs: number): string | null {
  if (!value) return null;
  const dot = value.indexOf('.');
  if (dot <= 0) return null;
  const expiresAtMs = Number(value.slice(0, dot));
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= nowMs) return null;
  const hex = value.slice(dot + 1);
  if (!/^[0-9a-f]{64}$/.test(hex)) return null;
  const presented = Buffer.from(hex, 'hex');
  let found: string | null = null;
  for (const { label, hash } of table) {
    const expected = mac(hash, `${expiresAtMs}.${label}`);
    if (expected.length === presented.length && timingSafeEqual(expected, presented) && found === null) found = label;
  }
  return found;
}

export function sessionCookieHeader(value: string, maxAgeSeconds: number = SESSION_TTL_SECONDS): string {
  return `${SESSION_COOKIE}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}`;
}

export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0`;
}

/** Reads a cookie out of a request's Cookie header. */
export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw; // a malformed escape is not a reason to fail the request
    }
  }
  return undefined;
}
