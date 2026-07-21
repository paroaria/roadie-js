/**
 * `ChatStream` — the `AsyncIterable<ChatStreamEvent>` returned (synchronously)
 * by `roadie.chat.stream(...)`. The HTTP connection is established LAZILY on the
 * first `for await` step, so the method can return an iterable without being
 * awaited.
 *
 * It reads the SSE/NDJSON response body incrementally, yields each unified frame
 * as it is parsed, and terminates on `[DONE]` (SSE) or EOF (NDJSON). A mid-stream
 * `error` frame is yielded as a normal terminal event — nothing follows it.
 *
 * Cancellation: the shared {@link CombinedSignal} (built by the transport) covers
 * both connect and body read. Aborting the caller's signal stops iteration and
 * closes the underlying response; the timeout deadline surfaces as an
 * {@link APIConnectionTimeoutError}. Breaking out of the `for await`, or the
 * stream ending, always cancels the body reader, releasing the socket.
 */
import { APIConnectionError, APIConnectionTimeoutError } from '../errors.js';
import {
  parseRateLimit,
  requestIdFrom,
  type RateLimitInfo,
} from '../internal/response-metadata.js';
import type { StreamConnection } from '../internal/transport.js';
import type { ChatStreamEvent } from '../types.js';
import { NDJSONDecoder, SSEDecoder, type DecodedChunk } from './decoders.js';

export type StreamFraming = 'sse' | 'ndjson';

/** Establishes the streaming HTTP connection (a committed 2xx response). */
export type StreamConnector = () => Promise<StreamConnection>;

export class ChatStream implements AsyncIterable<ChatStreamEvent> {
  /** Gateway request id (`X-Request-Id`); populated once iteration connects. */
  requestId: string | undefined;
  /** Rate-limit snapshot (`X-RateLimit-*`); populated once iteration connects. */
  rateLimit: RateLimitInfo | undefined;

  #consumed = false;

  constructor(
    private readonly connect: StreamConnector,
    private readonly framing: StreamFraming,
  ) {}

  [Symbol.asyncIterator](): AsyncIterator<ChatStreamEvent> {
    if (this.#consumed) {
      throw new APIConnectionError('This stream has already been consumed.');
    }
    this.#consumed = true;
    return this.#iterate();
  }

  async *#iterate(): AsyncGenerator<ChatStreamEvent> {
    const { response, signalHandle } = await this.connect();
    this.requestId = requestIdFrom(response.headers);
    this.rateLimit = parseRateLimit(response.headers);

    const body = response.body;
    if (body === null) {
      signalHandle.cleanup();
      throw new APIConnectionError('The streaming response had no body.', {
        ...(this.requestId !== undefined && { requestId: this.requestId }),
      });
    }

    const reader = body.getReader();
    const decoder = this.framing === 'ndjson' ? new NDJSONDecoder() : new SSEDecoder();
    const { signal } = signalHandle;

    try {
      for (;;) {
        if (signal.aborted) {
          if (signalHandle.timedOut()) {
            throw this.#timeoutError();
          }
          return; // caller aborted — stop cleanly
        }

        let chunk: ReadableStreamReadResult<Uint8Array>;
        try {
          chunk = await reader.read();
        } catch (error) {
          if (signal.aborted) {
            if (signalHandle.timedOut()) {
              throw this.#timeoutError();
            }
            return; // caller aborted mid-read — stop cleanly
          }
          throw new APIConnectionError('The response stream was interrupted.', {
            cause: error,
            ...(this.requestId !== undefined && { requestId: this.requestId }),
          });
        }

        if (chunk.done) {
          break;
        }
        if (yield* this.#emit(this.#decode(() => decoder.push(chunk.value)))) {
          return; // `[DONE]` seen
        }
      }
      yield* this.#emit(this.#decode(() => decoder.flush()));
    } finally {
      await reader.cancel().catch(() => undefined);
      signalHandle.cleanup();
    }
  }

  /**
   * Runs a decode step, re-wrapping any failure (a malformed JSON frame's
   * `SyntaxError`, or a buffer-overflow guard) as an {@link APIConnectionError}
   * so the stream surface only ever throws a `RoadieError`.
   */
  #decode(step: () => DecodedChunk[]): DecodedChunk[] {
    try {
      return step();
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new APIConnectionError(`Failed to decode the response stream: ${detail}`, {
        cause: error,
        ...(this.requestId !== undefined && { requestId: this.requestId }),
      });
    }
  }

  /** Yields parsed frames; returns `true` when a terminal `[DONE]` sentinel is seen. */
  async *#emit(chunks: DecodedChunk[]): AsyncGenerator<ChatStreamEvent, boolean> {
    for (const chunk of chunks) {
      if (chunk.kind === 'done') {
        return true;
      }
      yield chunk.data as unknown as ChatStreamEvent;
    }
    return false;
  }

  #timeoutError(): APIConnectionTimeoutError {
    return new APIConnectionTimeoutError('The request exceeded its timeout.', {
      ...(this.requestId !== undefined && { requestId: this.requestId }),
    });
  }
}
