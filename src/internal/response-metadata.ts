/**
 * Response metadata surfaced on every result: the `X-Request-Id` and the
 * `X-RateLimit-*` rate-limit snapshot. The metadata is attached to the
 * returned response object as NON-ENUMERABLE properties so `JSON.stringify(result)`
 * still yields exactly the wire body.
 */

export interface RateLimitInfo {
  /** `X-RateLimit-Limit` — ceiling of the most-constrained window. */
  limit?: number;
  /** `X-RateLimit-Remaining` — requests left in that window. */
  remaining?: number;
  /** `X-RateLimit-Reset` — epoch seconds when that window resets. */
  reset?: number;
}

/** Metadata every SDK result exposes alongside the parsed body. */
export interface ResponseMetadata {
  /** The gateway request id (`X-Request-Id`); use it in support requests and feedback. */
  readonly requestId: string | undefined;
  /** Rate-limit snapshot from `X-RateLimit-*`, when the gateway emitted the headers. */
  readonly rateLimit: RateLimitInfo | undefined;
}

function numericHeader(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (raw == null || raw.trim() === '') {
    return undefined;
  }
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

/** Reads the `X-RateLimit-*` snapshot, or `undefined` if none of the headers are present. */
export function parseRateLimit(headers: Headers): RateLimitInfo | undefined {
  const limit = numericHeader(headers, 'x-ratelimit-limit');
  const remaining = numericHeader(headers, 'x-ratelimit-remaining');
  const reset = numericHeader(headers, 'x-ratelimit-reset');
  if (limit === undefined && remaining === undefined && reset === undefined) {
    return undefined;
  }
  return {
    ...(limit !== undefined && { limit }),
    ...(remaining !== undefined && { remaining }),
    ...(reset !== undefined && { reset }),
  };
}

export function requestIdFrom(headers: Headers): string | undefined {
  return headers.get('x-request-id') ?? undefined;
}

/**
 * Attaches `requestId` + `rateLimit` to a parsed body as non-enumerable
 * properties and returns it typed as `T & ResponseMetadata`.
 */
export function withResponseMetadata<T extends object>(
  body: T,
  headers: Headers,
): T & ResponseMetadata {
  return Object.defineProperties(body, {
    requestId: { value: requestIdFrom(headers), enumerable: false, writable: false },
    rateLimit: { value: parseRateLimit(headers), enumerable: false, writable: false },
  }) as T & ResponseMetadata;
}
