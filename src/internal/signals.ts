/**
 * AbortSignal composition. A single derived signal fires when either the
 * caller's signal aborts OR the per-request `timeoutMs` deadline elapses, and
 * the composed handle can report WHICH cause fired so the transport can throw
 * the right typed error (caller abort vs timeout).
 *
 * Implemented without `AbortSignal.any`/`AbortSignal.timeout` for maximum
 * isomorphic reach (older browsers, React Native): only `AbortController` and
 * `setTimeout` are required.
 */

export interface CombinedSignal {
  /** The derived signal to pass to `fetch` and to observe while reading a stream. */
  readonly signal: AbortSignal;
  /** True once the timeout (not the caller) triggered the abort. */
  timedOut(): boolean;
  /** Clears the timer and detaches listeners. Idempotent; always call it. */
  cleanup(): void;
}

/** Marker reason used when the abort was triggered by the timeout deadline. */
const TIMEOUT_REASON = Symbol('roadie.timeout');

export function combineSignals(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number | undefined,
): CombinedSignal {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onCallerAbort: (() => void) | undefined;

  const cleanup = (): void => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (callerSignal !== undefined && onCallerAbort !== undefined) {
      callerSignal.removeEventListener('abort', onCallerAbort);
      onCallerAbort = undefined;
    }
  };

  // Already-aborted caller: reflect it immediately.
  if (callerSignal?.aborted === true) {
    controller.abort(callerSignal.reason);
    return { signal: controller.signal, timedOut: () => false, cleanup };
  }

  if (callerSignal !== undefined) {
    onCallerAbort = (): void => {
      cleanup();
      controller.abort(callerSignal.reason);
    };
    callerSignal.addEventListener('abort', onCallerAbort, { once: true });
  }

  if (timeoutMs !== undefined && timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      cleanup();
      controller.abort(TIMEOUT_REASON);
    }, timeoutMs);
    // Do not keep the event loop alive purely for this timer.
    if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
      (timer as { unref: () => void }).unref();
    }
  }

  return { signal: controller.signal, timedOut: () => timedOut, cleanup };
}
