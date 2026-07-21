/**
 * Retry policy: which failures are retryable, and how long to wait.
 *
 * Only pre-first-byte, safe-to-repeat failures retry: network errors plus
 * `429` and `5xx` responses. Backoff is exponential with equal jitter, capped,
 * and a `Retry-After` header (seconds or HTTP-date) always wins.
 */

const INITIAL_DELAY_MS = 400;
const MAX_DELAY_MS = 8_000;

/** Retryable HTTP status codes (pre-first-byte): rate limiting and server faults. */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

/**
 * Parses a `Retry-After` header into milliseconds. Supports both the delta
 * form (`"12"` seconds) and the HTTP-date form. Returns `undefined` when absent
 * or unparseable.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  now: number = Date.now(),
): number | undefined {
  if (headerValue == null || headerValue.trim() === '') {
    return undefined;
  }
  const seconds = Number(headerValue);
  if (Number.isFinite(seconds)) {
    return Math.max(0, Math.round(seconds * 1000));
  }
  const dateMs = Date.parse(headerValue);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - now);
  }
  return undefined;
}

/**
 * Delay (ms) before retry attempt `attempt` (1-based). Honors `retryAfterMs`
 * when the server provided one; otherwise exponential backoff with equal jitter.
 */
export function retryDelayMs(
  attempt: number,
  retryAfterMs: number | undefined,
  random: () => number = Math.random,
): number {
  if (retryAfterMs !== undefined) {
    return Math.min(retryAfterMs, MAX_DELAY_MS);
  }
  const exponential = Math.min(INITIAL_DELAY_MS * 2 ** (attempt - 1), MAX_DELAY_MS);
  // Equal jitter: half fixed, half random — avoids thundering-herd synchronization.
  return exponential / 2 + random() * (exponential / 2);
}
