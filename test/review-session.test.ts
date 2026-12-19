import { describe, expect, it } from 'vitest';
import { parseTokenTable, sha256Hex } from '../src/core/auth.ts';
import {
  clearSessionCookieHeader,
  readCookie,
  SESSION_COOKIE,
  sessionCookieHeader,
  signSession,
  verifySession,
} from '../src/core/review-session.ts';

const TOKEN = 'pm_owner_test-token';
const table = parseTokenTable(`phone:${sha256Hex(TOKEN)}`);

describe('the owner session', () => {
  it('verifies a session it signed, and names the token that signed it', () => {
    const value = signSession(TOKEN, 'phone', 1_000_000);
    expect(verifySession(value, table, 0)).toBe('phone');
  });

  it('expires', () => {
    const value = signSession(TOKEN, 'phone', 1_000);
    expect(verifySession(value, table, 2_000)).toBeNull();
  });

  it('rejects a signature made with a different token', () => {
    const value = signSession('pm_owner_some-other-token', 'phone', 1_000_000);
    expect(verifySession(value, table, 0)).toBeNull();
  });

  it('rejects a tampered expiry, a tampered signature and rubbish', () => {
    const value = signSession(TOKEN, 'phone', 1_000_000);
    expect(verifySession(value.replace(/^\d+/, '999999999'), table, 0)).toBeNull();
    expect(verifySession(value.replace(/.$/, '0'), table, 0)).toBeNull();
    expect(verifySession('nonsense', table, 0)).toBeNull();
    expect(verifySession('', table, 0)).toBeNull();
    expect(verifySession(undefined, table, 0)).toBeNull();
  });

  it('retires every session when the token is rotated out of the table', () => {
    const value = signSession(TOKEN, 'phone', 1_000_000);
    const rotated = parseTokenTable(`phone2:${sha256Hex('pm_owner_a-new-token')}`);
    expect(verifySession(value, rotated, 0)).toBeNull();
  });

  it('carries no token material in the cookie', () => {
    const value = signSession(TOKEN, 'phone', 1_000_000);
    expect(value).not.toContain(TOKEN);
    expect(value).not.toContain('phone');
  });

  it('sets a cookie the browser keeps to itself', () => {
    const header = sessionCookieHeader('abc');
    expect(header).toContain(`${SESSION_COOKIE}=abc`);
    expect(header).toContain('HttpOnly');
    expect(header).toContain('Secure');
    expect(header).toContain('SameSite=Strict');
    expect(clearSessionCookieHeader()).toContain('Max-Age=0');
  });

  it('reads its own cookie out of a header', () => {
    expect(readCookie(`${SESSION_COOKIE}=abc; other=1`, SESSION_COOKIE)).toBe('abc');
    expect(readCookie('other=1', SESSION_COOKIE)).toBeUndefined();
    expect(readCookie(null, SESSION_COOKIE)).toBeUndefined();
    // A malformed escape is not a reason to fail the request.
    expect(readCookie(`${SESSION_COOKIE}=%zz`, SESSION_COOKIE)).toBe('%zz');
  });
});
