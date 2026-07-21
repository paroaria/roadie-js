import { describe, expect, it } from 'vitest';

import { MAX_BUFFERED_CHARS, NDJSONDecoder, SSEDecoder, type DecodedChunk } from './decoders.js';

const encoder = new TextEncoder();

/** Feeds `text` to a decoder in chunks of `size` bytes (hostile boundary splitting). */
function feedInChunks(
  decoder: { push(chunk: Uint8Array): DecodedChunk[]; flush(): DecodedChunk[] },
  text: string,
  size: number,
): DecodedChunk[] {
  const bytes = encoder.encode(text);
  const out: DecodedChunk[] = [];
  for (let i = 0; i < bytes.length; i += size) {
    out.push(...decoder.push(bytes.subarray(i, i + size)));
  }
  out.push(...decoder.flush());
  return out;
}

function events(chunks: DecodedChunk[]): Array<Record<string, unknown>> {
  return chunks
    .filter((c) => c.kind === 'event')
    .map((c) => (c as { data: Record<string, unknown> }).data);
}

const SAMPLE_SSE =
  'data: {"type":"message_start","model":"openai/gpt-4o"}\n\n' +
  ':hb\n\n' +
  'data: {"type":"content_delta","index":0,"delta":"Hello, 世界"}\n\n' +
  'data: {"type":"content_delta","index":0,"delta":" 🌍"}\n\n' +
  'data: {"type":"message_end","finish_reason":"stop","usage":{"input_tokens":3,"output_tokens":5,"total_tokens":8,"source":"provider"},"cost":{"estimated_usd":0.001}}\n\n' +
  'data: [DONE]\n\n';

describe('SSEDecoder', () => {
  it('parses well-formed frames delivered whole', () => {
    const decoder = new SSEDecoder();
    const chunks = feedInChunks(decoder, SAMPLE_SSE, SAMPLE_SSE.length);
    const evts = events(chunks);
    expect(evts.map((e) => e.type)).toEqual([
      'message_start',
      'content_delta',
      'content_delta',
      'message_end',
    ]);
    expect(chunks.some((c) => c.kind === 'done')).toBe(true);
  });

  it.each([1, 2, 3, 5, 7, 13])(
    'is byte-split invariant at chunk size %i (mid-frame, mid-JSON, mid-UTF-8)',
    (size) => {
      const decoder = new SSEDecoder();
      const evts = events(feedInChunks(decoder, SAMPLE_SSE, size));
      expect(evts.map((e) => e.type)).toEqual([
        'message_start',
        'content_delta',
        'content_delta',
        'message_end',
      ]);
      // Multi-byte codepoints survive the split.
      expect(evts[1]?.delta).toBe('Hello, 世界');
      expect(evts[2]?.delta).toBe(' 🌍');
    },
  );

  it('ignores heartbeat comment lines', () => {
    const decoder = new SSEDecoder();
    const chunks = feedInChunks(decoder, ':hb\n\n:hb\n\ndata: {"type":"usage"}\n\n', 4);
    expect(events(chunks)).toEqual([{ type: 'usage' }]);
  });

  it('dispatches a final frame that has no trailing blank line on flush', () => {
    const decoder = new SSEDecoder();
    const chunks = [
      ...decoder.push(encoder.encode('data: {"type":"message_end"}')),
      ...decoder.flush(),
    ];
    expect(events(chunks)).toEqual([{ type: 'message_end' }]);
  });

  it('joins multi-line data fields with newlines', () => {
    const decoder = new SSEDecoder();
    const chunks = feedInChunks(decoder, 'data: {"a":\ndata: 1}\n\n', 3);
    expect(events(chunks)).toEqual([{ a: 1 }]);
  });

  it('bounds the buffer: an unterminated line (no newline) throws instead of growing', () => {
    const decoder = new SSEDecoder();
    const oversized = encoder.encode('data: ' + 'x'.repeat(MAX_BUFFERED_CHARS + 1));
    expect(() => decoder.push(oversized)).toThrow(/buffer limit/);
  });

  it('bounds the buffer: an unbounded multi-line event (no blank separator) throws', () => {
    const decoder = new SSEDecoder();
    // Many complete `data:` lines but never a dispatching blank line.
    const line = 'data: ' + 'y'.repeat(1000) + '\n';
    const oversized = encoder.encode(line.repeat(Math.ceil(MAX_BUFFERED_CHARS / 1000) + 1));
    expect(() => decoder.push(oversized)).toThrow(/buffer limit/);
  });
});

describe('NDJSONDecoder', () => {
  const SAMPLE_NDJSON =
    '{"type":"message_start","model":"m"}\n' +
    '\n' + // heartbeat (blank line)
    '{"type":"content_delta","index":0,"delta":"café"}\n' +
    '{"type":"message_end","finish_reason":"stop"}\n';

  it.each([1, 2, 4, 9, 40])('is byte-split invariant at chunk size %i', (size) => {
    const decoder = new NDJSONDecoder();
    const evts = events(feedInChunks(decoder, SAMPLE_NDJSON, size));
    expect(evts.map((e) => e.type)).toEqual(['message_start', 'content_delta', 'message_end']);
    expect(evts[1]?.delta).toBe('café');
  });

  it('parses a trailing line with no newline on flush', () => {
    const decoder = new NDJSONDecoder();
    const chunks = [...decoder.push(encoder.encode('{"type":"message_end"}')), ...decoder.flush()];
    expect(events(chunks)).toEqual([{ type: 'message_end' }]);
  });

  it('bounds the buffer: an unterminated line throws instead of growing', () => {
    const decoder = new NDJSONDecoder();
    const oversized = encoder.encode('x'.repeat(MAX_BUFFERED_CHARS + 1));
    expect(() => decoder.push(oversized)).toThrow(/buffer limit/);
  });
});
