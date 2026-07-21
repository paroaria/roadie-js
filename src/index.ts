/**
 * `@roadie/sdk` — the isomorphic TypeScript SDK for the Roadie AI gateway.
 *
 * Runs on Node 20+, browsers, and React Native / Expo over the WHATWG `fetch` +
 * streams standard, with ZERO runtime dependencies.
 *
 *   import { Roadie } from '@roadie/sdk';
 *
 *   const roadie = new Roadie({ apiKey: process.env.ROADIE_KEY });
 *   const res = await roadie.chat.create({ model: 'smart', messages });
 *   for await (const ev of roadie.chat.stream({ model: 'smart', messages }, { timeoutMs: 60_000 })) {
 *     if (ev.type === 'content_delta') process.stdout.write(ev.delta);
 *   }
 */

// Client
export {
  Roadie,
  type RoadieOptions,
  type RoadieClientOptions,
  type RoadieServerOptions,
  type RoadieAppOptions,
} from './client.js';

export { VERSION } from './version.js';

// Resources
export { ChatResource, type ChatParams } from './resources/chat.js';
export { EmbeddingsResource, type EmbeddingsParams } from './resources/embeddings.js';
export {
  FeedbackResource,
  type FeedbackParams,
  type FeedbackResult,
} from './resources/feedback.js';
export {
  type RequestOptions,
  type StreamRequestOptions,
  type IdentityDefaults,
} from './resources/shared.js';

// Streaming
export { ChatStream, type StreamFraming } from './streaming/chat-stream.js';

// Token providers (client apps)
export {
  TokenManager,
  type TokenProvider,
  type TokenManagerOptions,
} from './tokens/token-manager.js';
export { federatedTokenProvider, type FederatedTokenProviderOptions } from './tokens/federated.js';

// Response metadata
export { type ResponseMetadata, type RateLimitInfo } from './internal/response-metadata.js';

// Errors
export {
  RoadieError,
  isRoadieError,
  InvalidRequestError,
  AuthenticationError,
  PermissionError,
  NotFoundError,
  RateLimitError,
  QuotaError,
  BudgetError,
  ProviderError,
  IdempotencyError,
  InternalError,
  APIConnectionError,
  APIConnectionTimeoutError,
  APIUserAbortError,
  RoadieConfigurationError,
  type RoadieErrorType,
  type RoadieErrorMeta,
} from './errors.js';

// Wire types
export type {
  ErrorType,
  ErrorEnvelope,
  FinishReason,
  TextContentPart,
  ImageContentPart,
  ContentPart,
  ToolCall,
  ToolDefinition,
  ToolChoice,
  ResponseFormat,
  SystemMessage,
  UserMessage,
  AssistantMessage,
  ToolMessage,
  ChatMessage,
  EndUser,
  UnifiedChatRequest,
  Usage,
  Cost,
  GatewayInfo,
  AssistantResponseMessage,
  UnifiedChatResponse,
  UnifiedEmbeddingRequest,
  Embedding,
  UnifiedEmbeddingResponse,
  ChatStreamEvent,
  ChatStreamEventType,
  ChatStreamMessageStart,
  ChatStreamContentDelta,
  ChatStreamToolCallDelta,
  ChatStreamUsage,
  ChatStreamMessageEnd,
  ChatStreamError,
  FeedbackRating,
} from './types.js';
