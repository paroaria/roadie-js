/**
 * `federatedTokenProvider` — the Path-B client-token helper.
 *
 * The mobile/web app already authenticates its users with Firebase / Supabase /
 * Auth0 / Clerk / Cognito / generic OIDC. This helper exchanges that provider's
 * ID token, together with the project's publishable key, for a Roadie client
 * token at `POST /v1/client-tokens`. Wrap the returned function in a
 * `Roadie({ tokenProvider })` and the SDK caches + refreshes it for you.
 *
 * Wire shape (validated against the client-token endpoint): the publishable
 * key is the Bearer credential (RFC-8693 style — client auth in the header), and
 * the IdP token travels in the body. The endpoint distinguishes Path B from the
 * secret-key Path A by the credential kind on the `Authorization` header.
 *   request  → header `Authorization: Bearer <rd_pk_…>`, body `{ identity_token, ttl_seconds? }`
 *   response → { token, expires_at, end_user_id }
 */
import {
  type FetchLike,
  joinUrl,
  readErrorResponse,
  resolveGlobalFetch,
} from '../internal/http.js';
import { VERSION } from '../version.js';
import type { TokenProvider } from './token-manager.js';

export interface FederatedTokenProviderOptions {
  /** The project's publishable key (`rd_pk_…`). Safe to ship in a client binary. */
  publishableKey: string;
  /** Returns the end user's current identity-provider ID token (Firebase/Supabase/…). */
  getIdentityToken: () => string | Promise<string>;
  /** Data-plane base URL, e.g. `https://gateway.roadie.paroaria.ai`. */
  baseUrl: string;
  /** Requested client-token lifetime in seconds (server clamps to ≤3600). */
  ttlSeconds?: number;
  /** Custom fetch (tests / non-standard runtimes); defaults to the global `fetch`. */
  fetch?: FetchLike;
}

/** The Path-B response shape. */
interface ClientTokenResponse {
  token: string;
  expires_at: string;
  end_user_id: string;
}

/**
 * Builds a `tokenProvider` that performs the Path-B exchange on each refresh.
 * Caching/refresh is handled by the SDK's {@link TokenManager}, so this returns
 * a fresh token every time it is called.
 */
export function federatedTokenProvider(options: FederatedTokenProviderOptions): TokenProvider {
  const doFetch = options.fetch ?? resolveGlobalFetch();
  const url = joinUrl(options.baseUrl, '/v1/client-tokens');

  return async (): Promise<string> => {
    const identityToken = await options.getIdentityToken();
    const response = await doFetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'user-agent': `roadie-sdk-ts/${VERSION}`,
        // The publishable key is the Bearer credential; the endpoint reads it
        // from here (NOT the body) to select Path B and derive org/project/env.
        authorization: `Bearer ${options.publishableKey}`,
      },
      body: JSON.stringify({
        identity_token: identityToken,
        ...(options.ttlSeconds !== undefined && { ttl_seconds: options.ttlSeconds }),
      }),
    });

    if (!response.ok) {
      throw await readErrorResponse(response);
    }
    const data = (await response.json()) as ClientTokenResponse;
    return data.token;
  };
}
