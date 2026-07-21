import { describe, expect, it, vi } from 'vitest';

import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIUserAbortError,
  InvalidRequestError,
  RateLimitError,
} from '../errors.js';
import { HttpClient, type HttpClientConfig } from './transport.js';
import type { FetchLike } from './http.js';

interface RecordedCall {
  url: string;
  headers: Record<string, string>;
  body: string;
}

/** A fetch stub driven by a queue of per-call response factories, recording each call. */
function stubFetch(responses: Array<() => Response>): { fetch: FetchLike; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  let index = 0;
  const fetch: FetchLike = (url, init) => {
    calls.push({
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: String(init?.body ?? ''),
    });
    const factory = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (factory === undefined) {
      throw new Error('stubFetch: no response configured');
    }
    return Promise.resolve(factory());
  };
  return { fetch, calls };
}

function jsonResponse(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function client(fetch: FetchLike, overrides: Partial<HttpClientConfig> = {}): HttpClient {
  return new HttpClient({
    baseUrl: 'https://gw.test',
    auth: () => Promise.resolve('rd_sk_test'),
    maxRetries: 2,
    fetch,
    sleep: () => Promise.resolve(), // no real backoff delay
    random: () => 0,
    ...overrides,
  });
}

const OK_BODY = { id: 'req_1', message: { role: 'assistant', content: [] } };

describe('HttpClient.requestJson', () => {
  it('sends the expected headers, including a ULID Idempotency-Key and User-Agent', async () => {
    const { fetch, calls } = stubFetch([
      () => jsonResponse(200, OK_BODY, { 'x-request-id': 'req_1' }),
    ]);
    await client(fetch).requestJson({ path: '/v1/chat', body: { model: 'm' }, idempotent: true });

    const headers = calls[0]?.headers ?? {};
    expect(headers.authorization).toBe('Bearer rd_sk_test');
    expect(headers['content-type']).toBe('application/json');
    expect(headers['user-agent']).toMatch(/^roadie-sdk-ts\/\d+\.\d+\.\d+$/);
    expect(headers['idempotency-key']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(calls[0]?.url).toBe('https://gw.test/v1/chat');
  });

  it('surfaces requestId + rateLimit from response headers', async () => {
    const { fetch } = stubFetch([
      () =>
        jsonResponse(200, OK_BODY, {
          'x-request-id': 'req_meta',
          'x-ratelimit-limit': '100',
          'x-ratelimit-remaining': '42',
          'x-ratelimit-reset': '1752710400',
        }),
    ]);
    const result = await client(fetch).requestJson<typeof OK_BODY>({
      path: '/v1/chat',
      body: {},
      idempotent: true,
    });
    expect(result.requestId).toBe('req_meta');
    expect(result.rateLimit).toEqual({ limit: 100, remaining: 42, reset: 1752710400 });
  });

  it('retries a transient 5xx then succeeds, reusing a STABLE Idempotency-Key', async () => {
    const { fetch, calls } = stubFetch([
      () => jsonResponse(503, { error: { type: 'provider_error', code: 'x', message: 'down' } }),
      () => jsonResponse(200, OK_BODY, { 'x-request-id': 'req_ok' }),
    ]);
    const result = await client(fetch).requestJson<typeof OK_BODY>({
      path: '/v1/chat',
      body: {},
      idempotent: true,
    });

    expect(calls).toHaveLength(2);
    expect(result.requestId).toBe('req_ok');
    // The auto Idempotency-Key is generated once and reused across the retry.
    expect(calls[0]?.headers['idempotency-key']).toBe(calls[1]?.headers['idempotency-key']);
    expect(calls[0]?.headers['idempotency-key']).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it('retries on a network error then succeeds', async () => {
    let first = true;
    const fetch: FetchLike = () => {
      if (first) {
        first = false;
        return Promise.reject(new TypeError('network down'));
      }
      return Promise.resolve(jsonResponse(200, OK_BODY, { 'x-request-id': 'req_net' }));
    };
    const calls = vi.fn(fetch);
    const result = await client(calls).requestJson<typeof OK_BODY>({
      path: '/v1/chat',
      body: {},
      idempotent: true,
    });
    expect(calls).toHaveBeenCalledTimes(2);
    expect(result.requestId).toBe('req_net');
  });

  it('honors Retry-After on a 429 and eventually throws the typed error after maxRetries', async () => {
    const sleep = vi.fn(() => Promise.resolve());
    const { fetch, calls } = stubFetch([
      () =>
        jsonResponse(
          429,
          {
            error: { type: 'rate_limit_error', code: 'rpm', message: 'slow', request_id: 'req_rl' },
          },
          { 'retry-after': '1', 'x-request-id': 'req_rl' },
        ),
    ]);
    const promise = client(fetch, { sleep, maxRetries: 2 }).requestJson({
      path: '/v1/chat',
      body: {},
      idempotent: true,
    });
    const error = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RateLimitError);
    expect((error as RateLimitError).retryAfter).toBe(1);
    expect((error as RateLimitError).requestId).toBe('req_rl');
    // Two retries → three attempts total; Retry-After (1s → 1000ms) drives the sleep.
    expect(calls).toHaveLength(3);
    expect(sleep).toHaveBeenNthCalledWith(1, 1000, expect.anything());
  });

  it('does NOT retry a non-retryable 4xx', async () => {
    const { fetch, calls } = stubFetch([
      () =>
        jsonResponse(400, {
          error: { type: 'invalid_request_error', code: 'bad', message: 'nope' },
        }),
    ]);
    await expect(
      client(fetch).requestJson({ path: '/v1/chat', body: {}, idempotent: true }),
    ).rejects.toBeInstanceOf(InvalidRequestError);
    expect(calls).toHaveLength(1);
  });

  it('throws APIConnectionError on a persistent network failure', async () => {
    const fetch: FetchLike = () => Promise.reject(new TypeError('offline'));
    await expect(
      client(fetch).requestJson({ path: '/v1/chat', body: {}, idempotent: true }),
    ).rejects.toBeInstanceOf(APIConnectionError);
  });
});

describe('HttpClient timeouts and cancellation', () => {
  /** A fetch that never resolves but rejects when its signal aborts (like real fetch). */
  const hangingFetch: FetchLike = (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener(
        'abort',
        () => reject(new DOMException('Aborted', 'AbortError')),
        { once: true },
      );
    });

  it('throws APIConnectionTimeoutError when timeoutMs elapses', async () => {
    const error = await client(hangingFetch)
      .requestJson({ path: '/v1/chat', body: {}, idempotent: true, timeoutMs: 20 })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(APIConnectionTimeoutError);
    expect((error as APIConnectionTimeoutError).type).toBe('timeout_error');
  });

  it('throws APIUserAbortError when the caller aborts', async () => {
    const controller = new AbortController();
    const promise = client(hangingFetch)
      .requestJson({ path: '/v1/chat', body: {}, idempotent: true, signal: controller.signal })
      .catch((e: unknown) => e);
    controller.abort();
    expect(await promise).toBeInstanceOf(APIUserAbortError);
  });

  it('rejects immediately when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      client(hangingFetch).requestJson({
        path: '/v1/chat',
        body: {},
        idempotent: true,
        signal: controller.signal,
      }),
    ).rejects.toBeInstanceOf(APIUserAbortError);
  });
});
