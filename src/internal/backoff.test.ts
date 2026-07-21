import { describe, expect, it } from 'vitest';

import { isRetryableStatus, parseRetryAfterMs, retryDelayMs } from './backoff.js';

describe('isRetryableStatus', () => {
  it('retries 429, 408, and 5xx only', () => {
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(408)).toBe(true);
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(599)).toBe(true);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(401)).toBe(false);
    expect(isRetryableStatus(404)).toBe(false);
    expect(isRetryableStatus(200)).toBe(false);
  });
});

describe('parseRetryAfterMs', () => {
  it('parses a delta-seconds value', () => {
    expect(parseRetryAfterMs('2')).toBe(2000);
    expect(parseRetryAfterMs('0')).toBe(0);
  });

  it('parses an HTTP-date value relative to now', () => {
    const now = Date.parse('2026-07-17T00:00:00Z');
    expect(parseRetryAfterMs('Fri, 17 Jul 2026 00:00:05 GMT', now)).toBe(5000);
  });

  it('returns undefined for absent or unparseable values', () => {
    expect(parseRetryAfterMs(null)).toBeUndefined();
    expect(parseRetryAfterMs(undefined)).toBeUndefined();
    expect(parseRetryAfterMs('   ')).toBeUndefined();
    expect(parseRetryAfterMs('not-a-date')).toBeUndefined();
  });
});

describe('retryDelayMs', () => {
  it('honors Retry-After (capped) when provided', () => {
    expect(retryDelayMs(1, 3000, () => 0.5)).toBe(3000);
    expect(retryDelayMs(1, 999_999, () => 0.5)).toBe(8000); // capped
  });

  it('grows exponentially with equal jitter and stays within bounds', () => {
    // With random()=0 → the fixed half; random()=1 → the full window.
    expect(retryDelayMs(1, undefined, () => 0)).toBe(200); // 400/2
    expect(retryDelayMs(1, undefined, () => 1)).toBe(400); // 400/2 + 400/2
    expect(retryDelayMs(2, undefined, () => 0)).toBe(400); // 800/2
    expect(retryDelayMs(3, undefined, () => 0)).toBe(800); // 1600/2
    // Cap holds at high attempts.
    expect(retryDelayMs(20, undefined, () => 1)).toBe(8000);
  });
});
