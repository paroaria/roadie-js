/**
 * The isomorphic transport: a single `fetch`-based request path shared by
 * every resource.
 *
 * Responsibilities:
 * - Assemble headers once per logical request: `Authorization` (secret key or
 *   client token), `Content-Type`, `Accept`, `User-Agent`
 *   (`roadie-sdk-ts/<version>`), and — for non-streaming create calls — a
 *   stable `Idempotency-Key` (ULID).
 * - Retry ONLY pre-first-byte, safe-to-repeat failures (network errors, `429`,
 *   `5xx`) with exponential backoff + jitter, honoring `Retry-After`, up to
 *   `maxRetries`. The auto `Idempotency-Key` is generated once and reused across
 *   attempts, so a retried create is de-duplicated by the gateway.
 * - Compose the caller's `AbortSignal` with a per-request `timeoutMs` deadline;
 *   a fired timeout surfaces as {@link APIConnectionTimeoutError}, a caller abort
 *   as {@link APIUserAbortError}.
 * - Surface `X-Request-Id` + `X-RateLimit-*` on every result (and every error).
 */
import { APIConnectionError, APIConnectionTimeoutError, APIUserAbortError } from '../errors.js';
import { isRetryableStatus, parseRetryAfterMs, retryDelayMs } from './backoff.js';
import {
  DEFAULT_BASE_URL,
  joinUrl,
  readErrorResponse,
  resolveGlobalFetch,
  type FetchLike,
} from './http.js';
import { ulid } from './idempotency.js';
import { requestIdFrom, withResponseMetadata, type ResponseMetadata } from './response-metadata.js';
import { combineSignals, type CombinedSignal } from './signals.js';
import { VERSION } from '../version.js';

/** Resolves the current bearer credential (secret key or client token) per request. */
export type AuthResolver = () => Promise<string>;

/** Abortable delay; resolves on the timer OR when `signal` aborts (never rejects). */
export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>;

export interface HttpClientConfig {
  baseUrl?: string;
  auth: AuthResolver;
  fetch?: FetchLike;
  maxRetries: number;
  timeoutMs?: number;
  /** Injectable for deterministic tests; defaults to a `setTimeout`-based sleep. */
  sleep?: Sleep;
  /** Injectable jitter source; defaults to `Math.random`. */
  random?: () => number;
}

export interface JsonRequest {
  path: string;
  body: unknown;
  /** Send an auto `Idempotency-Key` and treat retries as de-duplicated (create calls). */
  idempotent: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface StreamRequest {
  path: string;
  body: unknown;
  /** Negotiated framing header: `text/event-stream` or `application/x-ndjson`. */
  accept: string;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** A committed 2xx streaming response plus the still-live signal handle owning cleanup. */
export interface StreamConnection {
  response: Response;
  signalHandle: CombinedSignal;
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = (): void => {
      cleanup();
      resolve();
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
      (timer as { unref: () => void }).unref();
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class HttpClient {
  readonly #baseUrl: string;
  readonly #auth: AuthResolver;
  readonly #fetch: FetchLike;
  readonly #maxRetries: number;
  readonly #timeoutMs: number | undefined;
  readonly #sleep: Sleep;
  readonly #random: () => number;

  constructor(config: HttpClientConfig) {
    this.#baseUrl = config.baseUrl ?? DEFAULT_BASE_URL;
    this.#auth = config.auth;
    this.#fetch = config.fetch ?? resolveGlobalFetch();
    this.#maxRetries = Math.max(0, config.maxRetries);
    this.#timeoutMs = config.timeoutMs;
    this.#sleep = config.sleep ?? defaultSleep;
    this.#random = config.random ?? Math.random;
  }

  /** Non-streaming POST → parsed body with `requestId`/`rateLimit` attached. */
  async requestJson<T extends object>(request: JsonRequest): Promise<T & ResponseMetadata> {
    const headers = await this.#headers(
      'application/json',
      request.idempotent ? ulid() : undefined,
    );
    const init: RequestInit = {
      method: 'POST',
      headers,
      body: JSON.stringify(request.body),
    };
    const handle = combineSignals(request.signal, request.timeoutMs ?? this.#timeoutMs);
    try {
      const response = await this.#fetchWithRetries(
        joinUrl(this.#baseUrl, request.path),
        init,
        handle,
      );
      const data = await this.#parseJson<T>(response);
      return withResponseMetadata(data, response.headers);
    } finally {
      handle.cleanup();
    }
  }

  /**
   * Streaming POST → a committed 2xx response and the live signal handle.
   * Retries apply only pre-first-byte (before the 2xx is returned); ownership of
   * the handle (and its `cleanup`) transfers to the caller on success.
   */
  async requestStream(request: StreamRequest): Promise<StreamConnection> {
    const headers = await this.#headers(request.accept, undefined);
    const init: RequestInit = {
      method: 'POST',
      headers,
      body: JSON.stringify(request.body),
    };
    const handle = combineSignals(request.signal, request.timeoutMs ?? this.#timeoutMs);
    try {
      const response = await this.#fetchWithRetries(
        joinUrl(this.#baseUrl, request.path),
        init,
        handle,
      );
      return { response, signalHandle: handle };
    } catch (error) {
      handle.cleanup();
      throw error;
    }
  }

  async #headers(
    accept: string,
    idempotencyKey: string | undefined,
  ): Promise<Record<string, string>> {
    const token = await this.#auth();
    return {
      'content-type': 'application/json',
      accept,
      authorization: `Bearer ${token}`,
      'user-agent': `roadie-sdk-ts/${VERSION}`,
      ...(idempotencyKey !== undefined && { 'idempotency-key': idempotencyKey }),
    };
  }

  /** The retry loop. Returns a committed 2xx response or throws a typed error. */
  async #fetchWithRetries(
    url: string,
    init: RequestInit,
    handle: CombinedSignal,
  ): Promise<Response> {
    let attempt = 0;
    for (;;) {
      if (handle.signal.aborted) {
        throw this.#abortError(handle);
      }

      let response: Response;
      try {
        response = await this.#fetch(url, { ...init, signal: handle.signal });
      } catch (error) {
        if (handle.signal.aborted) {
          throw this.#abortError(handle);
        }
        if (attempt < this.#maxRetries) {
          attempt += 1;
          await this.#backoff(attempt, undefined, handle.signal);
          continue;
        }
        throw new APIConnectionError('Connection error.', { cause: error });
      }

      if (response.ok) {
        return response;
      }

      if (isRetryableStatus(response.status) && attempt < this.#maxRetries) {
        const retryAfterMs = parseRetryAfterMs(response.headers.get('retry-after'));
        await response.body?.cancel().catch(() => undefined);
        attempt += 1;
        await this.#backoff(attempt, retryAfterMs, handle.signal);
        continue;
      }

      throw await readErrorResponse(response);
    }
  }

  async #backoff(
    attempt: number,
    retryAfterMs: number | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    await this.#sleep(retryDelayMs(attempt, retryAfterMs, this.#random), signal);
  }

  #abortError(handle: CombinedSignal): APIConnectionTimeoutError | APIUserAbortError {
    return handle.timedOut()
      ? new APIConnectionTimeoutError('The request exceeded its timeout.')
      : new APIUserAbortError();
  }

  async #parseJson<T>(response: Response): Promise<T> {
    try {
      return (await response.json()) as T;
    } catch (error) {
      const requestId = requestIdFrom(response.headers);
      throw new APIConnectionError('Failed to parse the response body as JSON.', {
        cause: error,
        ...(requestId !== undefined && { requestId }),
      });
    }
  }
}
