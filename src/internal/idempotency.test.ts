import { describe, expect, it } from 'vitest';

import { ulid } from './idempotency.js';

describe('ulid', () => {
  it('is 26 Crockford-base32 characters', () => {
    const id = ulid();
    expect(id).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('is unique across rapid generation', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => ulid()));
    expect(ids.size).toBe(1000);
  });

  it('encodes the timestamp in the first 10 chars (lexicographically sortable by time)', () => {
    const early = ulid(1_000_000_000_000);
    const late = ulid(1_700_000_000_000);
    expect(early.slice(0, 10) < late.slice(0, 10)).toBe(true);
  });
});
