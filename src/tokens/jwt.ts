/**
 * Minimal JWT reading — for SCHEDULING ONLY. The SDK never verifies client-token
 * signatures (the gateway is the verifier); it only base64url-decodes the
 * payload to read `exp` so it can refresh a token before it expires.
 */

function base64UrlDecode(segment: string): string {
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');

  const globalAtob = (globalThis as { atob?: (data: string) => string }).atob;
  if (typeof globalAtob === 'function') {
    const binary = globalAtob(padded);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  // Node fallback.
  return Buffer.from(padded, 'base64').toString('utf-8');
}

/**
 * Reads the JWT `exp` claim (seconds since epoch) and returns it in
 * milliseconds, or `undefined` if the token is not a readable JWT / has no
 * numeric `exp`.
 */
export function readJwtExpiryMs(token: string): number | undefined {
  const parts = token.split('.');
  if (parts.length < 2 || parts[1] === undefined || parts[1] === '') {
    return undefined;
  }
  try {
    const payload: unknown = JSON.parse(base64UrlDecode(parts[1]));
    if (
      typeof payload === 'object' &&
      payload !== null &&
      'exp' in payload &&
      typeof (payload as { exp: unknown }).exp === 'number' &&
      Number.isFinite((payload as { exp: number }).exp)
    ) {
      return Math.floor((payload as { exp: number }).exp * 1000);
    }
  } catch {
    // Not a JWT / not JSON — fall through.
  }
  return undefined;
}
