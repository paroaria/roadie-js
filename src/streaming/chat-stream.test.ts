import { describe, expect, it, vi } from 'vitest';

import { APIConnectionError } from '../errors.js';
import { combineSignals } from '../internal/signals.js';
import type { StreamConnection } from '../internal/transport.js';
import { ChatStream, type StreamConnector, type StreamFraming } from './chat-stream.js';
import type { ChatStreamEvent } from '../types.js';

const encoder = new TextEncoder();

/**
 * A Response whose body streams `chunks` one-per-pull, then either closes or
 * errors. Pull-based (not a synchronous enqueue-then-error in `start`, which
 * would discard the queued chunks) so the frames are delivered BEFORE any drop.
 */
function streamingResponse(chunks: string[], failWith?: Error): Response {
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[index];
      if (chunk !== undefined) {
        controller.enqueue(encoder.encode(chunk));
        index += 1;
      } else if (failWith !== undefined) {
        controller.error(failWith);
      } else {
        controller.close();
      }
    },
  });
  return new Response(body, { headers: { 'x-request-id': 'req_stream' } });
}

function connectorFor(
  response: Response,
  callerSignal?: AbortSignal,
): { connect: StreamConnector; calls: () => number } {
  const connect = vi.fn(async (): Promise<StreamConnection> => ({
    response,
    signalHandle: combineSignals(callerSignal, undefined),
  }));
  return { connect, calls: () => connect.mock.calls.length };
}

async function collect(stream: ChatStream): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  for await (const ev of stream) {
    events.push(ev);
  }
  return events;
}

const SSE_FRAMES = [
  'data: {"type":"message_start","model":"m"}\n\n',
  'data: {"type":"content_delta","index":0,"delta":"Hel"}\n\n',
  'data: {"type":"content_delta","index":0,"delta":"lo"}\n\n',
  'data: {"type":"message_end","finish_reason":"stop","usage":{"input_tokens":1,"output_tokens":2,"total_tokens":3,"source":"provider"}}\n\n',
  'data: [DONE]\n\n',
];

describe('ChatStream', () => {
  it('parses SSE frames and terminates on [DONE]', async () => {
    const { connect } = connectorFor(streamingResponse(SSE_FRAMES));
    const stream = new ChatStream(connect, 'sse');
    const events = await collect(stream);

    expect(events.map((e) => e.type)).toEqual([
      'message_start',
      'content_delta',
      'content_delta',
      'message_end',
    ]);
    expect(stream.requestId).toBe('req_stream');
  });

  it('parses NDJSON frames', async () => {
    const ndjson = [
      '{"type":"message_start","model":"m"}\n',
      '{"type":"content_delta","index":0,"delta":"hi"}\n',
      '{"type":"message_end","finish_reason":"stop"}\n',
    ];
    const { connect } = connectorFor(streamingResponse(ndjson));
    const events = await collect(new ChatStream(connect, 'ndjson' satisfies StreamFraming));
    expect(events.map((e) => e.type)).toEqual(['message_start', 'content_delta', 'message_end']);
  });

  it('throws APIConnectionError on a mid-stream socket error and does NOT reconnect', async () => {
    const { connect, calls } = connectorFor(
      streamingResponse(
        ['data: {"type":"message_start","model":"m"}\n\n'],
        new Error('socket reset'),
      ),
    );
    const stream = new ChatStream(connect, 'sse');

    const seen: string[] = [];
    const error = await (async () => {
      try {
        for await (const ev of stream) {
          seen.push(ev.type);
        }
        return undefined;
      } catch (e) {
        return e;
      }
    })();

    expect(seen).toEqual(['message_start']); // the frame before the drop was delivered
    expect(error).toBeInstanceOf(APIConnectionError);
    // Post-first-byte failures are never retried: the connector ran exactly once.
    expect(calls()).toBe(1);
  });

  it('surfaces a malformed frame as APIConnectionError (never a raw SyntaxError)', async () => {
    const { connect } = connectorFor(streamingResponse(['data: {not valid json}\n\n']));
    const stream = new ChatStream(connect, 'sse');

    const error = await (async () => {
      try {
        await collect(stream);
        return undefined;
      } catch (e) {
        return e;
      }
    })();

    expect(error).toBeInstanceOf(APIConnectionError);
    expect(error).not.toBeInstanceOf(SyntaxError);
    expect((error as APIConnectionError).requestId).toBe('req_stream');
  });

  it('stops cleanly (no throw) when the caller signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const { connect } = connectorFor(streamingResponse(SSE_FRAMES), controller.signal);
    const events = await collect(new ChatStream(connect, 'sse'));
    expect(events).toEqual([]);
  });

  it('refuses to be iterated twice', async () => {
    const { connect } = connectorFor(streamingResponse(SSE_FRAMES));
    const stream = new ChatStream(connect, 'sse');
    await collect(stream);
    expect(() => stream[Symbol.asyncIterator]()).toThrow(APIConnectionError);
  });
});
