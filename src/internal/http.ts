/**
 * Small HTTP helpers shared by the transport and the federated-token helper:
 * the injectable `fetch` type, URL joining, and turning a non-2xx `Response`
 * into a typed {@link RoadieError}.
 */
import { errorFromEnvelope, type RoadieError } from '../errors.js';
import { parseRetryAfterMs } from './backoff.js';
import { requestIdFrom } from './response-metadata.js';

/** The default production data-plane host. */
export const DEFAULT_BASE_URL = 'https://gateway.roadie.paroaria.ai';

/**
 * A WHATWG-`fetch`-compatible function. Typed structurally so a custom fetch
 * (tests, proxies, non-standard runtimes) can be injected without depending on
 * the ambient `fetch` lib types.
 */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Resolves the ambient global `fetch`, throwing a clear error if none exists. */
export function resolveGlobalFetch(): FetchLike {
  const globalFetch = (globalThis as { fetch?: FetchLike }).fetch;
  if (typeof globalFetch !== 'function') {
    throw new Error(
      'No global `fetch` is available in this runtime. Upgrade to Node 20+, or pass a `fetch` implementation in the client options.',
    );
  }
  return (input, init) => globalFetch(input, init);
}

/** Joins a base URL and a leading-slash path, collapsing any duplicate slash. */
export function joinUrl(baseUrl: string, path: string): string {
  const trimmedBase = baseUrl.replace(/\/+$/, '');
  const trimmedPath = path.startsWith('/') ? path : `/${path}`;
  return `${trimmedBase}${trimmedPath}`;
}

/**
 * Reads a failed `Response` into a typed error: best-effort JSON envelope parse,
 * with `X-Request-Id` and `Retry-After` pulled from the headers.
 */
export async function readErrorResponse(response: Response): Promise<RoadieError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  const requestId = requestIdFrom(response.headers);
  const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'));
  return errorFromEnvelope(response.status, body, {
    ...(requestId !== undefined && { requestId }),
    ...(retryAfter !== undefined && { retryAfter: retryAfter / 1000 }),
  });
}
