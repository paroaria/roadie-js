# @roadie/sdk

The isomorphic TypeScript SDK for the Roadie AI gateway — chat, embeddings,
streaming, typed errors, and client tokens. Runs on **Node 20+**, **browsers**,
and **React Native / Expo** over the WHATWG `fetch` + streams standard, with
**zero runtime dependencies**.

> Pre-1.0 (`0.x`). The API may change while we gather feedback.

## Install

```sh
npm i @roadie/sdk
```

## Server usage (secret key)

```ts
import { Roadie } from '@roadie/sdk';

const roadie = new Roadie({ apiKey: process.env.ROADIE_KEY! });

const res = await roadie.chat.create({
  model: 'smart',
  messages: [{ role: 'user', content: 'Summarize the news.' }],
  user: { id: 'u_123', plan: 'pro' },
});
console.log(res.message.content, res.usage, res.cost, res.requestId);
```

## Streaming

```ts
for await (const ev of roadie.chat.stream({ model: 'smart', messages }, { timeoutMs: 60_000 })) {
  if (ev.type === 'content_delta') process.stdout.write(ev.delta);
  if (ev.type === 'message_end') console.log('\n', ev.usage, ev.cost);
}
```

Cancel a stream (or any call) with an `AbortSignal`:

```ts
const controller = new AbortController();
const stream = roadie.chat.stream({ model: 'smart', messages }, { signal: controller.signal });
// controller.abort() stops iteration and closes the connection.
```

NDJSON framing is available via `{ framing: 'ndjson' }`.

## Client apps (browser / React Native): client tokens

A **secret key must never ship in a client binary** — constructing the SDK with a
`rd_sk_…` key in a browser throws immediately. Client apps authenticate with
short-lived **client tokens** supplied by a `tokenProvider`, which the SDK caches
and refreshes (at 80% of the token's TTL, single-flighting concurrent refreshes):

```ts
const roadie = new Roadie({
  tokenProvider: async () => (await fetch('/api/roadie-token')).text(),
});
```

### Federated tokens (Path B, no backend)

`federatedTokenProvider` exchanges your existing auth provider's ID token
(Firebase / Supabase / Auth0 / Clerk / Cognito / OIDC) for a Roadie client
token:

```ts
import { Roadie, federatedTokenProvider } from '@roadie/sdk';

const roadie = new Roadie({
  baseUrl: 'https://gateway.roadie.paroaria.ai',
  tokenProvider: federatedTokenProvider({
    baseUrl: 'https://gateway.roadie.paroaria.ai',
    publishableKey: 'rd_pk_prod_…',
    getIdentityToken: () => firebaseAuth.currentUser!.getIdToken(),
  }),
});
```

> `federatedTokenProvider` and `roadie.feedback` target documented-but-not-yet-shipped
> endpoints (`POST /v1/client-tokens`, `POST /v1/feedback`) and are **not yet
> validated end-to-end** — treat them as preview APIs.

## Errors

Every failure is a `RoadieError` subclass carrying `code`, `requestId`,
`status`, and (where relevant) `retryAfter`:

```ts
import { RateLimitError, isRoadieError } from '@roadie/sdk';

try {
  await roadie.chat.create({ model: 'smart', messages });
} catch (err) {
  if (err instanceof RateLimitError) console.log('retry after', err.retryAfter);
  else if (isRoadieError(err)) console.log(err.type, err.code, err.requestId);
}
```

Classes: `InvalidRequestError`, `AuthenticationError`, `PermissionError`,
`NotFoundError`, `RateLimitError`, `QuotaError`, `BudgetError`, `ProviderError`,
`IdempotencyError`, `InternalError`, plus the client-side `APIConnectionError`,
`APIConnectionTimeoutError`, `APIUserAbortError`, and `RoadieConfigurationError`.

## Transport behavior

- **Retries** only pre-first-byte, safe-to-repeat failures (network errors,
  `429`, `5xx`) with exponential backoff + jitter, honoring `Retry-After`
  (`maxRetries`, default `2`).
- **Idempotency:** non-streaming `create` calls auto-send an `Idempotency-Key`
  (ULID) that stays stable across retries, so a retried create is de-duplicated.
- **Timeouts:** `timeoutMs` composes with your `AbortSignal`; a fired deadline
  throws `APIConnectionTimeoutError`.
- **Metadata:** `X-Request-Id` and `X-RateLimit-*` are surfaced as
  `result.requestId` / `result.rateLimit` (non-enumerable, so `JSON.stringify`
  stays the wire shape).
- **Identity:** `user` / `metadata` accepted per-call or as client-level defaults.
- `User-Agent: roadie-sdk-ts/<version>`.

## License

Apache-2.0 — see [LICENSE](./LICENSE).
