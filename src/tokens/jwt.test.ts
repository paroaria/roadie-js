import { describe, expect, it } from 'vitest';

import { readJwtExpiryMs } from './jwt.js';

/** Builds an unsigned JWT with the given payload (base64url, no real signature). */
function fakeJwt(payload: Record<string, unknown>): string {
  const b64url = (obj: unknown): string => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64url({ alg: 'ES256', typ: 'JWT' })}.${b64url(payload)}.signature`;
}

describe('readJwtExpiryMs', () => {
  it('reads the exp claim and returns it in milliseconds', () => {
    expect(readJwtExpiryMs(fakeJwt({ sub: 'u_1', exp: 1_700_000_000 }))).toBe(1_700_000_000_000);
  });

  it('returns undefined when there is no exp claim', () => {
    expect(readJwtExpiryMs(fakeJwt({ sub: 'u_1' }))).toBeUndefined();
  });

  it('returns undefined for opaque (non-JWT) tokens', () => {
    expect(readJwtExpiryMs('opaque-token')).toBeUndefined();
    expect(readJwtExpiryMs('')).toBeUndefined();
    expect(readJwtExpiryMs('a.b')).toBeUndefined(); // middle segment not JSON
  });

  it('decodes UTF-8 payloads correctly', () => {
    expect(readJwtExpiryMs(fakeJwt({ name: 'José 世界', exp: 42 }))).toBe(42_000);
  });
});
