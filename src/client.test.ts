import { afterEach, describe, expect, it } from 'vitest';

import { Roadie } from './client.js';
import { RoadieConfigurationError } from './errors.js';
import type { FetchLike } from './internal/http.js';

/** A stub fetch that records requests and returns a fixed 200 body. */
function captureFetch(): {
  fetch: FetchLike;
  last: () => { headers: Record<string, string>; body: unknown };
} {
  let record: { headers: Record<string, string>; body: unknown } = { headers: {}, body: undefined };
  const fetch: FetchLike = (_url, init) => {
    record = {
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body !== undefined ? JSON.parse(String(init.body)) : undefined,
    };
    return Promise.resolve(
      new Response(JSON.stringify({ id: 'req_1', message: { role: 'assistant', content: [] } }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'x-request-id': 'req_1' },
      }),
    );
  };
  return { fetch, last: () => record };
}

/** Runs `fn` with a simulated browser `window` global installed. */
function withBrowserWindow<T>(fn: () => T): T {
  const had = 'window' in globalThis;
  (globalThis as { window?: unknown }).window = { document: {} };
  try {
    return fn();
  } finally {
    if (!had) {
      delete (globalThis as { window?: unknown }).window;
    }
  }
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe('Roadie construction', () => {
  it('throws when neither apiKey nor tokenProvider is provided', () => {
    // @ts-expect-error — exercising a runtime misuse the types forbid.
    expect(() => new Roadie({})).toThrow(RoadieConfigurationError);
  });

  it('throws when both apiKey and tokenProvider are provided', () => {
    expect(
      () =>
        // @ts-expect-error — mutually exclusive by type.
        new Roadie({ apiKey: 'rd_sk_1', tokenProvider: () => 'tok' }),
    ).toThrow(RoadieConfigurationError);
  });
});

describe('browser secret-key guard', () => {
  it('THROWS when an rd_sk_ key is used with a window present', () => {
    withBrowserWindow(() => {
      expect(() => new Roadie({ apiKey: 'rd_sk_prod_secret' })).toThrow(
        RoadieConfigurationError,
      );
      expect(() => new Roadie({ apiKey: 'rd_sk_prod_secret' })).toThrow(/secret key/i);
    });
  });

  it('also THROWS for a legacy bp_sk_ key in a browser (compat shim)', () => {
    withBrowserWindow(() => {
      expect(() => new Roadie({ apiKey: 'bp_sk_prod_secret' })).toThrow(
        RoadieConfigurationError,
      );
    });
  });

  it('allows an rd_sk_ key in a browser when dangerouslyAllowBrowser is set', () => {
    withBrowserWindow(() => {
      expect(
        () => new Roadie({ apiKey: 'rd_sk_prod_secret', dangerouslyAllowBrowser: true }),
      ).not.toThrow();
    });
  });

  it('allows a tokenProvider in a browser (the sanctioned client-app path)', () => {
    withBrowserWindow(() => {
      expect(() => new Roadie({ tokenProvider: () => 'client-token' })).not.toThrow();
    });
  });

  it('allows an rd_sk_ key on the server (no window)', () => {
    expect(() => new Roadie({ apiKey: 'rd_sk_prod_secret' })).not.toThrow();
  });
});

describe('identity defaults and auth wiring', () => {
  it('applies client-level user/metadata defaults and merges per-call metadata', async () => {
    const { fetch, last } = captureFetch();
    const bp = new Roadie({
      apiKey: 'rd_sk_test',
      baseUrl: 'https://gw.test',
      fetch,
      user: { id: 'u_default', plan: 'pro' },
      metadata: { app: 'inbox', env: 'prod' },
    });

    await bp.chat.create({
      model: 'smart',
      messages: [{ role: 'user', content: 'hi' }],
      metadata: { feature: 'summary', env: 'staging' },
    });

    const body = last().body as { user: unknown; metadata: unknown; stream: boolean };
    expect(body.user).toEqual({ id: 'u_default', plan: 'pro' });
    // Per-call metadata is merged over defaults; per-call keys win.
    expect(body.metadata).toEqual({ app: 'inbox', env: 'staging', feature: 'summary' });
    expect(body.stream).toBe(false);
  });

  it('lets a per-call user override the default', async () => {
    const { fetch, last } = captureFetch();
    const bp = new Roadie({
      apiKey: 'rd_sk_test',
      baseUrl: 'https://gw.test',
      fetch,
      user: { id: 'u_default' },
    });
    await bp.chat.create({
      model: 'm',
      messages: [{ role: 'user', content: 'x' }],
      user: { id: 'u_call' },
    });
    expect((last().body as { user: unknown }).user).toEqual({ id: 'u_call' });
  });

  it('resolves the Authorization header from a tokenProvider', async () => {
    const { fetch, last } = captureFetch();
    const bp = new Roadie({
      baseUrl: 'https://gw.test',
      fetch,
      tokenProvider: () => 'client-token-abc',
    });
    await bp.chat.create({ model: 'm', messages: [{ role: 'user', content: 'x' }] });
    expect(last().headers.authorization).toBe('Bearer client-token-abc');
  });
});
