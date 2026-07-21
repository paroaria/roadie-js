import { describe, expect, it } from 'vitest';

import { parseRateLimit, requestIdFrom, withResponseMetadata } from './response-metadata.js';

function headers(init: Record<string, string>): Headers {
  return new Headers(init);
}

describe('parseRateLimit', () => {
  it('reads the X-RateLimit-* snapshot', () => {
    const info = parseRateLimit(
      headers({
        'x-ratelimit-limit': '100',
        'x-ratelimit-remaining': '97',
        'x-ratelimit-reset': '1752710400',
      }),
    );
    expect(info).toEqual({ limit: 100, remaining: 97, reset: 1752710400 });
  });

  it('returns undefined when no rate-limit headers are present (current gateway)', () => {
    expect(parseRateLimit(headers({ 'x-request-id': 'req_1' }))).toBeUndefined();
  });

  it('includes only the headers that are present', () => {
    expect(parseRateLimit(headers({ 'x-ratelimit-remaining': '5' }))).toEqual({ remaining: 5 });
  });
});

describe('requestIdFrom', () => {
  it('reads X-Request-Id', () => {
    expect(requestIdFrom(headers({ 'x-request-id': 'req_abc' }))).toBe('req_abc');
    expect(requestIdFrom(headers({}))).toBeUndefined();
  });
});

describe('withResponseMetadata', () => {
  it('attaches requestId + rateLimit as non-enumerable properties', () => {
    const body = { id: 'req_1', value: 42 };
    const result = withResponseMetadata(body, headers({ 'x-request-id': 'req_1' }));
    expect(result.requestId).toBe('req_1');
    expect(result.rateLimit).toBeUndefined();
    // Non-enumerable → JSON body stays exactly the wire shape.
    expect(JSON.parse(JSON.stringify(result))).toEqual({ id: 'req_1', value: 42 });
    expect(Object.keys(result)).toEqual(['id', 'value']);
  });
});
