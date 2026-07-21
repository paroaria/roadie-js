/**
 * The `Roadie` client. Two construction modes:
 *
 *   // Server (Node / trusted backend)
 *   const roadie = new Roadie({ apiKey: process.env.ROADIE_KEY });
 *
 *   // Client app (browser / React Native / Expo)
 *   const roadie = new Roadie({ tokenProvider: () => fetchShortLivedToken() });
 *
 * Exactly one of `apiKey` or `tokenProvider` must be supplied. The #1 security
 * mistake — shipping a secret key (`rd_sk_…`) in a client bundle — is actively
 * prevented: constructing with such a key in a browser-like environment throws
 * immediately, unless `dangerouslyAllowBrowser: true` is set.
 */
import { RoadieConfigurationError } from './errors.js';
import type { FetchLike } from './internal/http.js';
import { HttpClient, type AuthResolver } from './internal/transport.js';
import { ChatResource } from './resources/chat.js';
import { EmbeddingsResource } from './resources/embeddings.js';
import { FeedbackResource } from './resources/feedback.js';
import type { IdentityDefaults } from './resources/shared.js';
import { TokenManager, type TokenProvider } from './tokens/token-manager.js';
import type { EndUser } from './types.js';

// A secret key is detected by its prefix so it can be blocked in the browser.
// The current prefix is `rd_sk_`; the legacy `bp_sk_` is still recognized so a
// pre-rename key shipped to a client bundle is caught too (compat shim).
const SECRET_KEY_PREFIXES = ['rd_sk_', 'bp_sk_'] as const;
const DEFAULT_MAX_RETRIES = 2;

/** Options common to both construction modes. */
export interface RoadieClientOptions {
  /** Data-plane base URL; defaults to `https://gateway.roadie.paroaria.ai`. */
  baseUrl?: string;
  /** Max automatic retries for transient, pre-first-byte failures. Default 2. */
  maxRetries?: number;
  /** Default per-request deadline (ms); a per-call `timeoutMs` overrides it. */
  timeoutMs?: number;
  /** Default end-user identity, applied when a call omits `user`. */
  user?: EndUser;
  /** Default metadata, shallow-merged under each call's `metadata`. */
  metadata?: Record<string, string>;
  /** Custom fetch implementation (tests, proxies, non-standard runtimes). */
  fetch?: FetchLike;
  /** Opt out of the browser secret-key guard. Only for trusted server code. */
  dangerouslyAllowBrowser?: boolean;
}

/** Server mode: authenticate with a secret key (`rd_sk_…`). */
export interface RoadieServerOptions extends RoadieClientOptions {
  apiKey: string;
  tokenProvider?: never;
}

/** Client-app mode: authenticate with short-lived client tokens. */
export interface RoadieAppOptions extends RoadieClientOptions {
  tokenProvider: TokenProvider;
  apiKey?: never;
}

export type RoadieOptions = RoadieServerOptions | RoadieAppOptions;

/** True in a browser-like environment (`window` is defined). */
function isBrowserLike(): boolean {
  return typeof window !== 'undefined';
}

export class Roadie {
  readonly chat: ChatResource;
  readonly embeddings: EmbeddingsResource;
  readonly feedback: FeedbackResource;

  constructor(options: RoadieOptions) {
    const auth = buildAuthResolver(options);

    const http = new HttpClient({
      auth,
      maxRetries: options.maxRetries ?? DEFAULT_MAX_RETRIES,
      ...(options.baseUrl !== undefined && { baseUrl: options.baseUrl }),
      ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
      ...(options.fetch !== undefined && { fetch: options.fetch }),
    });

    const defaults: IdentityDefaults = {
      ...(options.user !== undefined && { user: options.user }),
      ...(options.metadata !== undefined && { metadata: options.metadata }),
    };

    this.chat = new ChatResource(http, defaults);
    this.embeddings = new EmbeddingsResource(http, defaults);
    this.feedback = new FeedbackResource(http);
  }
}

function buildAuthResolver(options: RoadieOptions): AuthResolver {
  const apiKey = (options as { apiKey?: unknown }).apiKey;
  const tokenProvider = (options as { tokenProvider?: unknown }).tokenProvider;
  const hasApiKey = typeof apiKey === 'string';
  const hasTokenProvider = typeof tokenProvider === 'function';

  if (hasApiKey === hasTokenProvider) {
    throw new RoadieConfigurationError(
      'Provide exactly one of `apiKey` (server) or `tokenProvider` (client app).',
    );
  }

  if (hasApiKey) {
    assertNotBrowserSecret(apiKey, options.dangerouslyAllowBrowser === true);
    return () => Promise.resolve(apiKey);
  }

  const manager = new TokenManager(tokenProvider as TokenProvider);
  return () => manager.getToken();
}

function assertNotBrowserSecret(apiKey: string, allowBrowser: boolean): void {
  const isSecretKey = SECRET_KEY_PREFIXES.some((prefix) => apiKey.startsWith(prefix));
  if (!allowBrowser && isSecretKey && isBrowserLike()) {
    throw new RoadieConfigurationError(
      'A Roadie secret key (`rd_sk_…`) must never be used in a browser or other ' +
        'client-side environment — it grants full project access and would be exposed to ' +
        'end users. Use a `tokenProvider` (client tokens) for browser / React Native apps. ' +
        'If you are certain this code runs only in a trusted server environment, pass ' +
        '`dangerouslyAllowBrowser: true`.',
    );
  }
}
