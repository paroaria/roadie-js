/**
 * `roadie.feedback` — request-scoped thumbs-up/down.
 *
 * Validated against the `POST /v1/feedback` endpoint:
 *   request  → { request_id, rating: "up" | "down", comment? }
 *   response → { id, request_id, rating, comment?, created_at }
 * The endpoint also accepts a 1–5 numeric score, but the SDK deliberately
 * exposes only thumbs (the common client case); the numeric form stays an
 * API-level capability. The result is typed loosely so a future field on the
 * endpoint does not break older SDKs.
 */
import type { HttpClient } from '../internal/transport.js';
import type { ResponseMetadata } from '../internal/response-metadata.js';
import type { FeedbackRating } from '../types.js';
import { transportOptions, type RequestOptions } from './shared.js';

export interface FeedbackParams {
  /** The `id` of the chat/embeddings response being rated (its gateway request id). */
  requestId: string;
  rating: FeedbackRating;
  comment?: string;
}

/** Opaque acknowledgement — the concrete shape is defined by the feedback endpoint. */
export type FeedbackResult = Record<string, unknown> & ResponseMetadata;

export class FeedbackResource {
  constructor(private readonly http: HttpClient) {}

  async submit(params: FeedbackParams, options: RequestOptions = {}): Promise<FeedbackResult> {
    const body = {
      request_id: params.requestId,
      rating: params.rating,
      ...(params.comment !== undefined && { comment: params.comment }),
    };
    return this.http.requestJson<Record<string, unknown>>({
      path: '/v1/feedback',
      body,
      idempotent: true,
      ...transportOptions(options),
    });
  }
}
