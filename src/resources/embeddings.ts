/**
 * `roadie.embeddings` — the unified embeddings surface. `create(params)`
 * issues a non-streaming `POST /v1/embeddings` (auto `Idempotency-Key`, retried
 * on transient failures) and returns the typed {@link UnifiedEmbeddingResponse}.
 */
import type { HttpClient } from '../internal/transport.js';
import type { ResponseMetadata } from '../internal/response-metadata.js';
import type { UnifiedEmbeddingRequest, UnifiedEmbeddingResponse } from '../types.js';
import {
  applyIdentityDefaults,
  transportOptions,
  type IdentityDefaults,
  type RequestOptions,
} from './shared.js';

export type EmbeddingsParams = UnifiedEmbeddingRequest;

export class EmbeddingsResource {
  constructor(
    private readonly http: HttpClient,
    private readonly defaults: IdentityDefaults,
  ) {}

  async create(
    params: EmbeddingsParams,
    options: RequestOptions = {},
  ): Promise<UnifiedEmbeddingResponse & ResponseMetadata> {
    const body = applyIdentityDefaults(params, this.defaults);
    return this.http.requestJson<UnifiedEmbeddingResponse>({
      path: '/v1/embeddings',
      body,
      idempotent: true,
      ...transportOptions(options),
    });
  }
}
