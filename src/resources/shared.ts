/**
 * Shared resource option types and the client-default merging for `user` /
 * `metadata` (accepted per-call or as client-level defaults).
 */
import type { EndUser } from '../types.js';

/** Per-call transport controls accepted by every resource method. */
export interface RequestOptions {
  /** Caller abort signal; composed with `timeoutMs`. */
  signal?: AbortSignal;
  /** Per-request deadline in milliseconds; overrides the client default. */
  timeoutMs?: number;
}

export interface StreamRequestOptions extends RequestOptions {
  /** Wire framing to negotiate; defaults to Server-Sent Events. */
  framing?: 'sse' | 'ndjson';
}

/** Client-level identity defaults applied when a call omits them. */
export interface IdentityDefaults {
  user?: EndUser;
  metadata?: Record<string, string>;
}

function mergeMetadata(
  base: Record<string, string> | undefined,
  override: Record<string, string> | undefined,
): Record<string, string> | undefined {
  if (base === undefined) {
    return override;
  }
  if (override === undefined) {
    return base;
  }
  return { ...base, ...override };
}

/**
 * Fills `user`/`metadata` from client defaults: a per-call `user` replaces the
 * default outright; per-call `metadata` is shallow-merged over the default
 * (per-call keys win).
 */
export function applyIdentityDefaults<
  T extends { user?: EndUser; metadata?: Record<string, string> },
>(params: T, defaults: IdentityDefaults): T {
  const user = params.user ?? defaults.user;
  const metadata = mergeMetadata(defaults.metadata, params.metadata);
  return {
    ...params,
    ...(user !== undefined && { user }),
    ...(metadata !== undefined && { metadata }),
  };
}

/** Narrows resource options to the transport's per-request fields. */
export function transportOptions(options: RequestOptions): {
  signal?: AbortSignal;
  timeoutMs?: number;
} {
  return {
    ...(options.signal !== undefined && { signal: options.signal }),
    ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
  };
}
