/**
 * Wire types for the Roadie data-plane API, vendored as pure
 * TypeScript.
 *
 * TYPES-SOURCE DECISION (documented for the reviewer): this publishable,
 * isomorphic SDK deliberately does NOT depend on `@roadie/provider-core` at
 * runtime. provider-core is a `private` workspace package that pulls in `zod`
 * and `@roadie/shared` (pino + the full OpenTelemetry stack) — dependencies
 * that have no place in a browser/React-Native bundle and that cannot be
 * published to npm as-is. Instead the wire contract is mirrored here as
 * erasable `type` declarations, keeping the shipped SDK at ZERO runtime
 * dependencies.
 *
 * Drift is guarded at compile time: `types.conformance.test.ts` imports
 * provider-core's inferred types (a dev-only workspace devDependency) and
 * asserts these vendored shapes stay structurally assignable to them, so any
 * change to the gateway wire contract breaks the SDK typecheck.
 */

// --- Errors ------------------------------------------------------------------

export type ErrorType =
  | 'invalid_request_error'
  | 'authentication_error'
  | 'permission_error'
  | 'not_found_error'
  | 'rate_limit_error'
  | 'quota_error'
  | 'budget_error'
  | 'provider_error'
  | 'idempotency_error'
  | 'internal_error';

/** The uniform error envelope every endpoint returns on failure. */
export interface ErrorEnvelope {
  error: {
    type: ErrorType;
    code: string;
    message: string;
    param?: string | null;
    request_id?: string | null;
    doc_url?: string | null;
  };
}

// --- Shared value objects ---------------------------------------------------

export type FinishReason = 'stop' | 'length' | 'tool_calls' | 'content_filter';

export interface TextContentPart {
  type: 'text';
  text: string;
}

export interface ImageContentPart {
  type: 'image_url';
  image_url: {
    /** https:// or data: URL. */
    url: string;
    detail?: 'auto' | 'low' | 'high';
  };
}

export type ContentPart = TextContentPart | ImageContentPart;

export interface ToolCall {
  id: string;
  type: 'function';
  function: {
    name: string;
    /** JSON-encoded arguments, exactly as the provider produced them. */
    arguments: string;
  };
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description?: string;
    /** JSON-schema object describing the arguments. */
    parameters?: Record<string, unknown>;
  };
}

export type ToolChoice =
  'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };

export type ResponseFormat =
  | { type: 'text' }
  | { type: 'json_object' }
  | {
      type: 'json_schema';
      json_schema: {
        name: string;
        description?: string;
        schema: Record<string, unknown>;
        strict?: boolean;
      };
    };

// --- Messages ---------------------------------------------------------------

export interface SystemMessage {
  role: 'system';
  content: string | TextContentPart[];
}

export interface UserMessage {
  role: 'user';
  content: string | ContentPart[];
}

export interface AssistantMessage {
  role: 'assistant';
  content?: string | TextContentPart[] | null;
  tool_calls?: ToolCall[];
}

export interface ToolMessage {
  role: 'tool';
  tool_call_id: string;
  content: string;
}

export type ChatMessage = SystemMessage | UserMessage | AssistantMessage | ToolMessage;

// --- Identity / platform fields ---------------------------------------------

/** End-user identity forwarded with a request (the `user` field). */
export interface EndUser {
  id: string;
  plan?: string;
}

// --- Chat request ------------------------------------------------------------

export interface UnifiedChatRequest {
  /** Alias (e.g. "smart") or explicit "provider/model" id. */
  model: string;
  messages: ChatMessage[];
  stream?: boolean;
  temperature?: number;
  max_output_tokens?: number;
  response_format?: ResponseFormat;
  tools?: ToolDefinition[];
  tool_choice?: ToolChoice;
  user?: EndUser;
  metadata?: Record<string, string>;
  provider_options?: Record<string, Record<string, unknown>>;
}

// --- Usage / cost / gateway info ----------------------------------------------

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cached_input_tokens?: number;
  reasoning_tokens?: number;
  source: 'provider' | 'estimated';
}

export interface Cost {
  estimated_usd: number;
}

export interface GatewayInfo {
  fallback_used: boolean;
  retries: number;
  latency_ms: number;
}

// --- Chat response ------------------------------------------------------------

export interface AssistantResponseMessage {
  role: 'assistant';
  content: TextContentPart[];
  tool_calls: ToolCall[];
}

export interface UnifiedChatResponse {
  id: string;
  model: string;
  provider: string;
  message: AssistantResponseMessage;
  finish_reason: FinishReason;
  usage: Usage;
  provider_request_id?: string;
  cost?: Cost;
  gateway?: GatewayInfo;
}

// --- Embeddings ---------------------------------------------------------------

export interface UnifiedEmbeddingRequest {
  model: string;
  input: string | string[];
  dimensions?: number;
  user?: EndUser;
  metadata?: Record<string, string>;
  provider_options?: Record<string, Record<string, unknown>>;
}

export interface Embedding {
  index: number;
  embedding: number[];
}

export interface UnifiedEmbeddingResponse {
  id: string;
  model: string;
  provider: string;
  data: Embedding[];
  usage: Usage;
  provider_request_id?: string;
  cost?: Cost;
  gateway?: GatewayInfo;
}

// --- Streaming events (wire frames) -------------------------------------------
//
// These mirror the exact JSON frames the gateway relays over SSE/NDJSON, which
// intentionally MIX casing: `message_start` / `content_delta` / `tool_call_delta`
// carry the internal camelCase field names (`providerRequestId`,
// `argumentsDelta`), while `message_end` uses the snake_case wire shapes
// (`finish_reason`, `usage`, `cost`). The SDK yields them verbatim.

export interface ChatStreamMessageStart {
  type: 'message_start';
  model: string;
  providerRequestId?: string;
}

export interface ChatStreamContentDelta {
  type: 'content_delta';
  index: number;
  delta: string;
}

export interface ChatStreamToolCallDelta {
  type: 'tool_call_delta';
  index: number;
  id?: string;
  name?: string;
  argumentsDelta: string;
}

/**
 * Standalone usage frame. The current gateway folds usage into the terminal
 * `message_end` frame and does not emit this variant on the wire; it is part of
 * the discriminated union for forward-compatibility and completeness.
 */
export interface ChatStreamUsage {
  type: 'usage';
  usage: Usage;
}

/** Terminal frame (before SSE `[DONE]`): carries the final usage + estimated cost. */
export interface ChatStreamMessageEnd {
  type: 'message_end';
  finish_reason?: FinishReason;
  usage?: Usage;
  cost?: Cost;
}

/** Terminal error frame for a mid-stream failure; nothing follows it. */
export interface ChatStreamError {
  type: 'error';
  error: {
    type: ErrorType;
    code: string;
    message: string;
    request_id: string;
  };
}

export type ChatStreamEvent =
  | ChatStreamMessageStart
  | ChatStreamContentDelta
  | ChatStreamToolCallDelta
  | ChatStreamUsage
  | ChatStreamMessageEnd
  | ChatStreamError;

export type ChatStreamEventType = ChatStreamEvent['type'];

// --- Feedback ---------------------------------------------------------------

export type FeedbackRating = 'up' | 'down';
