import { describe, expect, it } from 'vitest';

import type { FetchLike } from '../internal/http.js';
import { federatedTokenProvider } from './federated.js';

/** A stub fetch that records the request and returns a fixed client-token body. */
function captureFetch(): {
  fetch: FetchLike;
  calls: () => Array<{ url: string; headers: Record<string, string>; body: unknown }>;
} {
  const calls: Array<{ url: string; headers: Record<string, string>; body: unknown }> = [];
  const fetch: FetchLike = (url, init) => {
    calls.push({
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: init?.body !== undefined ? JSON.parse(String(init.body)) : undefined,
    });
    return Promise.resolve(
      new Response(
        JSON.stringify({ token: 'ct_abc', expires_at: '2099-01-01T00:00:00.000Z', end_user_id: 'u1' }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
  };
  return { fetch, calls: () => calls };
}

describe('federatedTokenProvider (Path B wire contract)', () => {
  it('sends the publishable key as the Bearer credential, not in the body', async () => {
    const { fetch, calls } = captureFetch();
    const provider = federatedTokenProvider({
      publishableKey: 'rd_pk_test_123',
      getIdentityToken: () => 'idp-token-xyz',
      baseUrl: 'https://gateway.roadie.paroaria.ai',
      fetch,
    });

    const token = await provider();

    expect(token).toBe('ct_abc');
    expect(calls()).toHaveLength(1);
    const call = calls()[0]!;
    expect(call.url).toBe('https://gateway.roadie.paroaria.ai/v1/client-tokens');
    // Publishable key rides the Authorization header (RFC-8693 client auth) ...
    expect(call.headers['authorization']).toBe('Bearer rd_pk_test_123');
    // ... and MUST NOT appear in the body: the endpoint's PathBBodySchema is a
    // z.strictObject and would reject an unknown `publishable_key` field.
    const body = call.body as Record<string, unknown>;
    expect(body).not.toHaveProperty('publishable_key');
    expect(body['identity_token']).toBe('idp-token-xyz');
    expect(body).not.toHaveProperty('ttl_seconds');
  });

  it('includes ttl_seconds only when provided, and re-reads the IdP token each call', async () => {
    const { fetch, calls } = captureFetch();
    let n = 0;
    const provider = federatedTokenProvider({
      publishableKey: 'rd_pk_test_123',
      getIdentityToken: () => `idp-${(n += 1)}`,
      baseUrl: 'https://gateway.roadie.paroaria.ai',
      ttlSeconds: 900,
      fetch,
    });

    await provider();
    await provider();

    const recorded = calls();
    expect(recorded).toHaveLength(2);
    expect((recorded[0]!.body as Record<string, unknown>)['ttl_seconds']).toBe(900);
    // A fresh IdP token is fetched on every refresh (caching is the SDK's job).
    expect((recorded[0]!.body as Record<string, unknown>)['identity_token']).toBe('idp-1');
    expect((recorded[1]!.body as Record<string, unknown>)['identity_token']).toBe('idp-2');
  });
});
