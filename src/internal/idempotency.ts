/**
 * ULID generation for the auto `Idempotency-Key` on non-streaming create calls.
 * A ULID is 128 bits — 48-bit millisecond timestamp + 80 bits of
 * randomness — Crockford-base32 encoded to 26 characters. Uniqueness (not
 * cryptographic unpredictability) is what an idempotency key needs, but we use
 * `crypto.getRandomValues` when available and fall back to `Math.random`.
 */

const ENCODING = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32
const TIME_LEN = 10;
const RANDOM_LEN = 16;

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  const webCrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (webCrypto?.getRandomValues !== undefined) {
    webCrypto.getRandomValues(bytes);
    return bytes;
  }
  for (let i = 0; i < length; i++) {
    bytes[i] = Math.floor(Math.random() * 256);
  }
  return bytes;
}

function encodeTime(now: number): string {
  let time = now;
  let out = '';
  for (let i = 0; i < TIME_LEN; i++) {
    const mod = time % ENCODING.length;
    out = ENCODING[mod] + out;
    time = (time - mod) / ENCODING.length;
  }
  return out;
}

function encodeRandom(): string {
  const bytes = randomBytes(RANDOM_LEN);
  let out = '';
  for (let i = 0; i < RANDOM_LEN; i++) {
    out += ENCODING[(bytes[i] as number) % ENCODING.length];
  }
  return out;
}

/** Returns a fresh 26-character ULID string. */
export function ulid(now: number = Date.now()): string {
  return encodeTime(now) + encodeRandom();
}
