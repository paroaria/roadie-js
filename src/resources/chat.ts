/**
 * `roadie.chat` — the unified chat surface.
 *
 * - `create(params)`  → non-streaming `POST /v1/chat`, returns the typed
 *   {@link UnifiedChatResponse} (id, message, finish_reason, usage, cost,
 *   provider_request_id, gateway metadata) with `requestId`/`rateLimit` attached.
 *   Carries an auto `Idempotency-Key` and is retried on transient failures.
 * - `stream(params, options)` → streaming `POST /v1/chat` (`stream: true`),
 *   returns a {@link ChatStream} async-iterable of unified stream events.
 */
import type { HttpClient } from '../internal/transport.js';
import type { ResponseMetadata } from '../internal/response-metadata.js';
import { ChatStream } from '../streaming/chat-stream.js';
import type { UnifiedChatRequest, UnifiedChatResponse } from '../types.js';
import {
  applyIdentityDefaults,
  transportOptions,
  type IdentityDefaults,
  type RequestOptions,
  type StreamRequestOptions,
} from './shared.js';

/** Parameters for `chat.create` / `chat.stream` — a chat request minus `stream`. */
export type ChatParams = Omit<UnifiedChatRequest, 'stream'>;

const ACCEPT: Readonly<Record<'sse' | 'ndjson', string>> = {
  sse: 'text/event-stream',
  ndjson: 'application/x-ndjson',
};

export class ChatResource {
  constructor(
    private readonly http: HttpClient,
    private readonly defaults: IdentityDefaults,
  ) {}

  /** Non-streaming completion. */
  async create(
    params: ChatParams,
    options: RequestOptions = {},
  ): Promise<UnifiedChatResponse & ResponseMetadata> {
    const body: UnifiedChatRequest = {
      ...applyIdentityDefaults(params, this.defaults),
      stream: false,
    };
    return this.http.requestJson<UnifiedChatResponse>({
      path: '/v1/chat',
      body,
      idempotent: true,
      ...transportOptions(options),
    });
  }

  /** Streaming completion — iterate the returned stream with `for await`. */
  stream(params: ChatParams, options: StreamRequestOptions = {}): ChatStream {
    const framing = options.framing ?? 'sse';
    const body: UnifiedChatRequest = {
      ...applyIdentityDefaults(params, this.defaults),
      stream: true,
    };
    return new ChatStream(
      () =>
        this.http.requestStream({
          path: '/v1/chat',
          body,
          accept: ACCEPT[framing],
          ...transportOptions(options),
        }),
      framing,
    );
  }
}
