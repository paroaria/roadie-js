import { describe, expect, it, vi } from 'vitest';

import { TokenManager } from './token-manager.js';

/** Unsigned JWT whose `exp` is `expSeconds`. */
function jwtWithExp(expSeconds: number, marker = 'x'): string {
  const b64url = (obj: unknown): string => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return `${b64url({ alg: 'ES256' })}.${b64url({ sub: 'u_1', exp: expSeconds, marker })}.sig`;
}

describe('TokenManager', () => {
  it('caches the token and reuses it before 80% of TTL, refreshing after', async () => {
    let clock = 0;
    const now = (): number => clock;
    // TTL = 1000s from t=0 → refresh at t=800s.
    let mint = 0;
    const provider = vi.fn(async () => jwtWithExp(1000, `mint-${mint++}`));

    const manager = new TokenManager(provider, { now });

    const first = await manager.getToken();
    expect(provider).toHaveBeenCalledTimes(1);

    // Just before the 80% mark → still cached.
    clock = 799_000;
    expect(await manager.getToken()).toBe(first);
    expect(provider).toHaveBeenCalledTimes(1);

    // At the 80% mark → refresh.
    clock = 800_000;
    const second = await manager.getToken();
    expect(provider).toHaveBeenCalledTimes(2);
    expect(second).not.toBe(first);
  });

  it('single-flights concurrent refreshes (one provider call for N callers)', async () => {
    let resolveMint: ((token: string) => void) | undefined;
    const provider = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveMint = resolve;
        }),
    );

    const manager = new TokenManager(provider);

    // Fire five concurrent requests before the first refresh settles.
    const pending = Promise.all([
      manager.getToken(),
      manager.getToken(),
      manager.getToken(),
      manager.getToken(),
      manager.getToken(),
    ]);

    expect(provider).toHaveBeenCalledTimes(1);
    resolveMint?.(jwtWithExp(3600));
    const tokens = await pending;

    expect(provider).toHaveBeenCalledTimes(1);
    expect(new Set(tokens).size).toBe(1); // all callers saw the same token
  });

  it('does not cache tokens without a readable exp (refreshes every call)', async () => {
    const provider = vi.fn(async () => 'opaque-token');
    const manager = new TokenManager(provider);

    await manager.getToken();
    await manager.getToken();
    expect(provider).toHaveBeenCalledTimes(2);
  });

  it('starts a new single-flight after the previous refresh settles', async () => {
    const provider = vi.fn(async () => 'opaque'); // no exp → never cached
    const manager = new TokenManager(provider);

    await manager.getToken();
    await manager.getToken();
    expect(provider).toHaveBeenCalledTimes(2); // sequential, not shared
  });
});
