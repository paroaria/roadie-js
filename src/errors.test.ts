import { describe, expect, it } from 'vitest';

import {
  AuthenticationError,
  RoadieError,
  BudgetError,
  errorFromEnvelope,
  IdempotencyError,
  InternalError,
  InvalidRequestError,
  NotFoundError,
  PermissionError,
  ProviderError,
  QuotaError,
  RateLimitError,
} from './errors.js';
import type { ErrorType } from './types.js';

const CASES: Array<[ErrorType, new (...args: never[]) => RoadieError]> = [
  ['invalid_request_error', InvalidRequestError],
  ['authentication_error', AuthenticationError],
  ['permission_error', PermissionError],
  ['not_found_error', NotFoundError],
  ['rate_limit_error', RateLimitError],
  ['quota_error', QuotaError],
  ['budget_error', BudgetError],
  ['provider_error', ProviderError],
  ['idempotency_error', IdempotencyError],
  ['internal_error', InternalError],
];

describe('errorFromEnvelope', () => {
  it.each(CASES)('maps envelope type %s to the right class', (type, Ctor) => {
    const error = errorFromEnvelope(
      400,
      {
        error: { type, code: 'some_code', message: 'boom', param: 'model', request_id: 'req_env' },
      },
      { requestId: 'req_header' },
    );
    expect(error).toBeInstanceOf(Ctor);
    expect(error).toBeInstanceOf(RoadieError);
    expect(error.type).toBe(type);
    expect(error.code).toBe('some_code');
    expect(error.message).toBe('boom');
    expect(error.param).toBe('model');
    // The envelope's request_id wins over the header value.
    expect(error.requestId).toBe('req_env');
  });

  it('carries status, retryAfter, and requestId from headers on a rate-limit error', () => {
    const error = errorFromEnvelope(
      429,
      {
        error: {
          type: 'rate_limit_error',
          code: 'end_user_rpm_exceeded',
          message: 'slow down',
          request_id: null,
        },
      },
      { requestId: 'req_h', retryAfter: 12 },
    );
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error.status).toBe(429);
    expect(error.retryAfter).toBe(12);
    expect(error.requestId).toBe('req_h'); // envelope request_id was null → header used
  });

  it('falls back to the HTTP status when the body is not an envelope (malformed)', () => {
    const error = errorFromEnvelope(500, 'not json at all', { requestId: 'req_x' });
    expect(error).toBeInstanceOf(InternalError);
    expect(error.status).toBe(500);
    expect(error.requestId).toBe('req_x');
    expect(error.message).toContain('500');
  });

  it('maps status codes to classes when no envelope is present', () => {
    expect(errorFromEnvelope(401, undefined, {})).toBeInstanceOf(AuthenticationError);
    expect(errorFromEnvelope(403, undefined, {})).toBeInstanceOf(PermissionError);
    expect(errorFromEnvelope(404, undefined, {})).toBeInstanceOf(NotFoundError);
    expect(errorFromEnvelope(402, undefined, {})).toBeInstanceOf(BudgetError);
    expect(errorFromEnvelope(409, undefined, {})).toBeInstanceOf(IdempotencyError);
    expect(errorFromEnvelope(429, undefined, {})).toBeInstanceOf(RateLimitError);
    expect(errorFromEnvelope(418, undefined, {})).toBeInstanceOf(InvalidRequestError);
  });

  it('preserves the standard Error contract (name, instanceof Error, cause)', () => {
    const error = errorFromEnvelope(500, undefined, {});
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('InternalError');
  });

  it('never throws on an UNRECOGNIZED envelope type — maps by status, keeps message/code/requestId', () => {
    // A future 11th gateway error type must not crash an older SDK (additive-only).
    const error = errorFromEnvelope(
      429,
      {
        error: {
          type: 'some_future_error',
          code: 'brand_new_code',
          message: 'a new kind of failure',
          request_id: 'req_future',
        },
      },
      { requestId: 'req_h', retryAfter: 7 },
    );
    expect(error).toBeInstanceOf(RoadieError);
    expect(error).toBeInstanceOf(RateLimitError); // fell back to the 429 status class
    expect(error.status).toBe(429);
    expect(error.code).toBe('brand_new_code'); // envelope detail preserved
    expect(error.message).toBe('a new kind of failure');
    expect(error.requestId).toBe('req_future');
    expect(error.retryAfter).toBe(7);
  });

  it('never throws on an empty-string envelope type — maps by status', () => {
    const build = (): RoadieError =>
      errorFromEnvelope(
        500,
        { error: { type: '', code: 'weird', message: 'malformed type' } },
        { requestId: 'req_empty' },
      );
    expect(build).not.toThrow();
    const error = build();
    expect(error).toBeInstanceOf(InternalError);
    expect(error.code).toBe('weird');
    expect(error.requestId).toBe('req_empty');
  });
});
