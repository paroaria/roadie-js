/**
 * Client-token caching + refresh. The SDK wraps the user-supplied
 * `tokenProvider: () => Promise<string>` so app code never touches JWTs:
 *
 * - CACHE the token and reuse it until 80% of its TTL has elapsed (computed from
 *   the JWT `exp` claim; see {@link readJwtExpiryMs}).
 * - SINGLE-FLIGHT concurrent refreshes: while one refresh is in flight, every
 *   other caller awaits the same promise, so N simultaneous requests trigger at
 *   most one `tokenProvider()` call.
 * - When a token carries no readable `exp`, it cannot be scheduled, so it is not
 *   cached — each request re-invokes the provider (still single-flighted).
 */
import { readJwtExpiryMs } from './jwt.js';

/** Fraction of a token's TTL after which it is proactively refreshed. */
const REFRESH_AT_TTL_FRACTION = 0.8;

export type TokenProvider = () => string | Promise<string>;

export interface TokenManagerOptions {
  /** Clock injection for tests; defaults to `Date.now`. */
  now?: () => number;
}

interface CachedToken {
  token: string;
  /** Epoch ms at/after which we refresh (80% of TTL). */
  refreshAtMs: number;
}

export class TokenManager {
  readonly #provider: TokenProvider;
  readonly #now: () => number;
  #cached: CachedToken | undefined;
  #inflight: Promise<string> | undefined;

  constructor(provider: TokenProvider, options: TokenManagerOptions = {}) {
    this.#provider = provider;
    this.#now = options.now ?? Date.now;
  }

  /** Returns a currently-valid token, refreshing (single-flighted) when due. */
  async getToken(): Promise<string> {
    const cached = this.#cached;
    if (cached !== undefined && this.#now() < cached.refreshAtMs) {
      return cached.token;
    }
    if (this.#inflight !== undefined) {
      return this.#inflight;
    }
    const refresh = this.#refresh();
    this.#inflight = refresh;
    try {
      return await refresh;
    } finally {
      if (this.#inflight === refresh) {
        this.#inflight = undefined;
      }
    }
  }

  async #refresh(): Promise<string> {
    const token = await this.#provider();
    const expiryMs = readJwtExpiryMs(token);
    if (expiryMs !== undefined) {
      const now = this.#now();
      const ttl = Math.max(0, expiryMs - now);
      this.#cached = { token, refreshAtMs: now + ttl * REFRESH_AT_TTL_FRACTION };
    } else {
      // No schedulable expiry — do not cache; refresh on every request.
      this.#cached = undefined;
    }
    return token;
  }
}
