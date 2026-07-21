/**
 * Incremental stream-frame decoders. Both accept raw byte chunks in the
 * arbitrary boundaries the network delivers them — mid-frame, mid-JSON, and
 * mid-UTF-8-codepoint splits are all handled — and yield parsed frame objects.
 *
 * A streaming `TextDecoder` holds partial multi-byte UTF-8 sequences across
 * chunks; a text buffer holds partial lines/frames until they complete.
 *
 * The buffer is BOUNDED (mirroring the gateway + adapter SSE parsers): a
 * never-terminating line, or an event whose accumulated `data:` payload never
 * hits a blank separator, would otherwise grow without limit — a buggy or
 * compromised upstream could OOM the client. Crossing {@link MAX_BUFFERED_CHARS}
 * throws instead of buffering further.
 */

/** Upper bound on retained (unparsed) characters, matching the adapter parsers' 4 MiB. */
export const MAX_BUFFERED_CHARS = 4 * 1024 * 1024;

/** A decoded output: either a parsed data frame or the SSE `[DONE]` sentinel. */
export type DecodedChunk =
  { readonly kind: 'event'; readonly data: Record<string, unknown> } | { readonly kind: 'done' };

const DONE: DecodedChunk = { kind: 'done' };

/**
 * Server-Sent Events decoder. Accumulates `data:` field values within an event
 * and dispatches on the blank-line separator (per the SSE spec); `:` lines are
 * comments (heartbeats) and are ignored. A data payload of `[DONE]` yields the
 * terminal sentinel.
 */
export class SSEDecoder {
  readonly #textDecoder = new TextDecoder();
  #buffer = '';
  #dataLines: string[] = [];
  #dataChars = 0;

  push(chunk: Uint8Array): DecodedChunk[] {
    this.#buffer += this.#textDecoder.decode(chunk, { stream: true });
    this.#assertWithinLimit();
    return this.#drainLines(false);
  }

  /** Flushes trailing bytes/lines at end-of-stream. */
  flush(): DecodedChunk[] {
    this.#buffer += this.#textDecoder.decode();
    this.#assertWithinLimit();
    return this.#drainLines(true);
  }

  #drainLines(atEnd: boolean): DecodedChunk[] {
    const out: DecodedChunk[] = [];
    let newlineIndex: number;
    while ((newlineIndex = this.#buffer.indexOf('\n')) !== -1) {
      const line = stripCarriageReturn(this.#buffer.slice(0, newlineIndex));
      this.#buffer = this.#buffer.slice(newlineIndex + 1);
      this.#consumeLine(line, out);
    }
    // At end-of-stream a final event may have no trailing blank line: treat any
    // buffered partial line as the last line and dispatch what we have.
    if (atEnd) {
      if (this.#buffer !== '') {
        this.#consumeLine(stripCarriageReturn(this.#buffer), out);
        this.#buffer = '';
      }
      this.#dispatch(out);
    }
    return out;
  }

  #consumeLine(line: string, out: DecodedChunk[]): void {
    if (line === '') {
      this.#dispatch(out);
      return;
    }
    if (line.startsWith(':')) {
      // Comment / heartbeat — ignored.
      return;
    }
    if (line.startsWith('data:')) {
      // A single optional leading space after the colon is stripped (SSE spec).
      const value = line.slice(5).replace(/^ /, '');
      this.#dataLines.push(value);
      this.#dataChars += value.length;
      this.#assertWithinLimit();
    }
    // Other SSE fields (event:, id:, retry:) are not used by the gateway.
  }

  #dispatch(out: DecodedChunk[]): void {
    if (this.#dataLines.length === 0) {
      return;
    }
    const payload = this.#dataLines.join('\n');
    this.#dataLines = [];
    this.#dataChars = 0;
    if (payload === '[DONE]') {
      out.push(DONE);
      return;
    }
    out.push({ kind: 'event', data: JSON.parse(payload) as Record<string, unknown> });
  }

  /** Guards against an unterminated line or an unbounded multi-line event. */
  #assertWithinLimit(): void {
    if (this.#buffer.length + this.#dataChars > MAX_BUFFERED_CHARS) {
      throw new Error(`SSE frame exceeded the ${MAX_BUFFERED_CHARS}-character buffer limit.`);
    }
  }
}

/**
 * Newline-delimited JSON decoder. Each non-empty line is one frame;
 * blank lines (NDJSON heartbeats) are skipped. EOF is the terminal signal, so
 * there is no `[DONE]` sentinel.
 */
export class NDJSONDecoder {
  readonly #textDecoder = new TextDecoder();
  #buffer = '';

  push(chunk: Uint8Array): DecodedChunk[] {
    this.#buffer += this.#textDecoder.decode(chunk, { stream: true });
    this.#assertWithinLimit();
    return this.#drainLines();
  }

  flush(): DecodedChunk[] {
    this.#buffer += this.#textDecoder.decode();
    this.#assertWithinLimit();
    const out = this.#drainLines();
    const rest = this.#buffer.trim();
    if (rest !== '') {
      out.push({ kind: 'event', data: JSON.parse(rest) as Record<string, unknown> });
    }
    this.#buffer = '';
    return out;
  }

  #drainLines(): DecodedChunk[] {
    const out: DecodedChunk[] = [];
    let newlineIndex: number;
    while ((newlineIndex = this.#buffer.indexOf('\n')) !== -1) {
      const line = stripCarriageReturn(this.#buffer.slice(0, newlineIndex)).trim();
      this.#buffer = this.#buffer.slice(newlineIndex + 1);
      if (line !== '') {
        out.push({ kind: 'event', data: JSON.parse(line) as Record<string, unknown> });
      }
    }
    return out;
  }

  /** Guards against an unterminated line growing the buffer without bound. */
  #assertWithinLimit(): void {
    if (this.#buffer.length > MAX_BUFFERED_CHARS) {
      throw new Error(`NDJSON line exceeded the ${MAX_BUFFERED_CHARS}-character buffer limit.`);
    }
  }
}

function stripCarriageReturn(line: string): string {
  return line.endsWith('\r') ? line.slice(0, -1) : line;
}
