/**
 * Typed error hierarchy.
 *
 * Every failure surfaced by the SDK is a {@link RoadieError}. Server failures
 * are mapped from the uniform error envelope onto one class per `type`,
 * each carrying `code`, `requestId` (from `X-Request-Id`), `status`, and the
 * message; client-side failures (network, timeout, caller abort, misconfiguration)
 * get their own classes so callers can branch on `instanceof`.
 */
import type { ErrorEnvelope, ErrorType } from './types.js';

/** All SDK error `type` discriminators: the envelope types plus client-side ones. */
export type RoadieErrorType =
  ErrorType | 'connection_error' | 'timeout_error' | 'user_abort' | 'configuration_error';

export interface RoadieErrorMeta {
  /** HTTP status of the response that produced the error (absent for client-side errors). */
  status?: number;
  /** Stable machine-readable `code`. */
  code?: string;
  /** `X-Request-Id` of the failing request, when known. */
  requestId?: string;
  /** Offending request parameter (`param`). */
  param?: string;
  /** Documentation URL for this error (`doc_url`). */
  docUrl?: string;
  /** Seconds to wait before retrying (from the `Retry-After` header). */
  retryAfter?: number;
  cause?: unknown;
}

/** Base class for every error the SDK throws. */
export abstract class RoadieError extends Error {
  readonly type: RoadieErrorType;
  readonly status?: number;
  readonly code?: string;
  readonly requestId?: string;
  readonly param?: string;
  readonly docUrl?: string;
  readonly retryAfter?: number;

  protected constructor(type: RoadieErrorType, message: string, meta: RoadieErrorMeta = {}) {
    super(message, meta.cause !== undefined ? { cause: meta.cause } : undefined);
    this.name = new.target.name;
    this.type = type;
    this.status = meta.status;
    this.code = meta.code;
    this.requestId = meta.requestId;
    this.param = meta.param;
    this.docUrl = meta.docUrl;
    this.retryAfter = meta.retryAfter;
  }
}

export function isRoadieError(value: unknown): value is RoadieError {
  return value instanceof RoadieError;
}

// --- Envelope-mapped server errors --------------------------------------------

export class InvalidRequestError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('invalid_request_error', message, meta);
  }
}

export class AuthenticationError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('authentication_error', message, meta);
  }
}

export class PermissionError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('permission_error', message, meta);
  }
}

export class NotFoundError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('not_found_error', message, meta);
  }
}

export class RateLimitError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('rate_limit_error', message, meta);
  }
}

export class QuotaError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('quota_error', message, meta);
  }
}

export class BudgetError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('budget_error', message, meta);
  }
}

export class ProviderError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('provider_error', message, meta);
  }
}

export class IdempotencyError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('idempotency_error', message, meta);
  }
}

export class InternalError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('internal_error', message, meta);
  }
}

// --- Client-side errors -----------------------------------------------------

/** A network-level failure (DNS, connection refused, TLS, mid-stream socket drop). */
export class APIConnectionError extends RoadieError {
  constructor(message = 'Connection error.', meta?: RoadieErrorMeta) {
    super('connection_error', message, meta);
  }
}

/** The request exceeded its `timeoutMs` deadline. */
export class APIConnectionTimeoutError extends APIConnectionError {
  constructor(message = 'Request timed out.', meta?: RoadieErrorMeta) {
    super(message, meta);
    Object.defineProperty(this, 'type', { value: 'timeout_error', enumerable: true });
  }
}

/** The caller aborted the request via its own `AbortSignal`. */
export class APIUserAbortError extends RoadieError {
  constructor(message = 'Request was aborted.', meta?: RoadieErrorMeta) {
    super('user_abort', message, meta);
  }
}

/** Invalid client construction (e.g. a secret key in a browser, or missing credentials). */
export class RoadieConfigurationError extends RoadieError {
  constructor(message: string, meta?: RoadieErrorMeta) {
    super('configuration_error', message, meta);
  }
}

// --- Envelope → error mapping -----------------------------------------------

const ENVELOPE_CTORS: Record<
  ErrorType,
  new (message: string, meta?: RoadieErrorMeta) => RoadieError
> = {
  invalid_request_error: InvalidRequestError,
  authentication_error: AuthenticationError,
  permission_error: PermissionError,
  not_found_error: NotFoundError,
  rate_limit_error: RateLimitError,
  quota_error: QuotaError,
  budget_error: BudgetError,
  provider_error: ProviderError,
  idempotency_error: IdempotencyError,
  internal_error: InternalError,
};

/** Fallback class when the body carried no (recognizable) envelope, keyed by HTTP status. */
function ctorForStatus(
  status: number,
): new (message: string, meta?: RoadieErrorMeta) => RoadieError {
  switch (status) {
    case 400:
      return InvalidRequestError;
    case 401:
      return AuthenticationError;
    case 402:
      return BudgetError;
    case 403:
      return PermissionError;
    case 404:
      return NotFoundError;
    case 409:
      return IdempotencyError;
    case 429:
      return RateLimitError;
    default:
      return status >= 400 && status < 500 ? InvalidRequestError : InternalError;
  }
}

function defaultMessageForStatus(status: number): string {
  return `The gateway returned HTTP ${status}.`;
}

function isErrorEnvelope(value: unknown): value is ErrorEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    'error' in value &&
    typeof (value as { error: unknown }).error === 'object' &&
    (value as { error: unknown }).error !== null &&
    typeof (value as ErrorEnvelope).error.type === 'string'
  );
}

/**
 * Builds the typed error for a non-2xx response. Prefers the envelope's
 * `type`; falls back to the HTTP status when the body is missing or malformed.
 * `requestId`/`retryAfter` come from response headers unless the envelope
 * carries its own `request_id`.
 */
export function errorFromEnvelope(
  status: number,
  body: unknown,
  headers: { requestId?: string; retryAfter?: number },
): RoadieError {
  const envelope = isErrorEnvelope(body) ? body.error : undefined;
  const requestId = envelope?.request_id ?? headers.requestId;
  const meta: RoadieErrorMeta = {
    status,
    ...(envelope?.code !== undefined && { code: envelope.code }),
    ...(requestId != null && { requestId }),
    ...(envelope?.param != null && { param: envelope.param }),
    ...(envelope?.doc_url != null && { docUrl: envelope.doc_url }),
    ...(headers.retryAfter !== undefined && { retryAfter: headers.retryAfter }),
  };
  const message = envelope?.message ?? defaultMessageForStatus(status);
  // An unrecognized envelope `type` (a future 11th gateway error type, or a
  // malformed empty string) must still yield a RoadieError — never a
  // TypeError from `new undefined()`. Fall back to the status-based class while
  // keeping the envelope's message/code/requestId. The /v1 contract commits to
  // additive-only changes, so a new type is expected, not exceptional.
  const Ctor =
    (envelope !== undefined ? ENVELOPE_CTORS[envelope.type] : undefined) ?? ctorForStatus(status);
  return new Ctor(message, meta);
}
