/**
 * Server-enforced anti-abuse rate limiting helpers for unconfirmed web orders.
 *
 * Contract mirrored verbatim in `firestore.rules` (/orderRateLimits/{limitId})
 * and `functions/src/index.ts` (createOrder):
 *  - Every guest authenticates via Firebase Anonymous Auth (real request.auth.uid).
 *  - Every web order atomically increments two server-validated hourly buckets:
 *      1) `uid_${uid}` (device/session identity bound to request.auth.uid)
 *      2) `phone_${sha256(normalizedBrazilPhoneDigits)}` (server-verified via hashing.sha256 in rules)
 *  - Maximum MAX_UNCONFIRMED_ORDERS_PER_HOUR (3) unconfirmed orders per rolling 1-hour window.
 *  - Store confirmation (RECEBIDO -> CONFIRMADO) atomically releases 1 slot;
 *    customer self-cancellation intentionally does NOT release the spam counter.
 */

export const MAX_UNCONFIRMED_ORDERS_PER_HOUR = 3;
export const ORDER_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
// Small client-side clock-skew margin so a fast device clock never tries to reset before server request.time + 1h
export const ORDER_RATE_LIMIT_CLIENT_RESET_SKEW_MS = 60 * 1000;

const DEVICE_ID_STORAGE_KEY = 'entregaja_device_id_v1';

/**
 * Normalizes a Brazilian phone string into digits-only without country code 55.
 * Matches `normalizePhoneDigitsRule()` in `firestore.rules` identically:
 *   raw = phone.replace(/[^0-9]/g, '')
 *   if /^55[0-9]{10,11}$/.test(raw) -> raw.slice(2)
 */
export function normalizePhoneDigitsForRateLimit(phone: string): string {
  const raw = String(phone || '').replace(/[^0-9]/g, '');
  if (/^55[0-9]{10,11}$/.test(raw)) {
    return raw.slice(2);
  }
  return raw;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Pure synchronous RFC 6234 SHA-256 (UTF-8 input -> 64-char lowercase hex).
 * Produces byte-for-byte identical output to Firestore Rules `hashing.sha256(str).toHexString().lower()`
 * and Node.js `crypto.createHash('sha256').update(str, 'utf8').digest('hex')`.
 */
export function sha256Hex(input: string): string {
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const paddedLen = Math.ceil((utf8.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(utf8);
  buf[utf8.length] = 0x80;

  const view = new DataView(buf.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

export function computePhoneRateLimitHash(phone: string): string {
  return sha256Hex(normalizePhoneDigitsForRateLimit(phone));
}

export function getUidRateLimitDocId(uid: string): string {
  return `uid_${uid}`;
}

export function getPhoneRateLimitDocId(phoneOrHash: string, alreadyHashed = false): string {
  const hash = alreadyHashed ? phoneOrHash : computePhoneRateLimitHash(phoneOrHash);
  return `phone_${hash}`;
}

export function getOrCreateStableDeviceId(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (existing && /^[a-zA-Z0-9_-]{12,64}$/.test(existing)) {
        return existing;
      }
      const generated =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `dev_${crypto.randomUUID().replace(/-/g, '')}`
          : `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, generated);
      return generated;
    }
  } catch {
    // ignore storage errors in private mode / SSR
  }
  return `dev_ephemeral_${Date.now().toString(36)}`;
}

export interface OrderRateLimitDoc {
  id: string;
  scope: 'device' | 'phone';
  windowStart: unknown;
  unconfirmedCount: number;
  lastOrderId: string;
  lastReleasedOrderId?: string;
  updatedAt: unknown;
}

export function extractTimestampMs(ts: unknown): number | null {
  if (!ts) return null;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (typeof ts === 'object' && ts !== null) {
    const obj = ts as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') return obj.toMillis();
    if (typeof obj.seconds === 'number') return obj.seconds * 1000;
  }
  return null;
}

export function evaluateRateLimitWrite(params: {
  docId: string;
  scope: 'device' | 'phone';
  existing: OrderRateLimitDoc | null;
  orderId: string;
  nowMs: number;
  timestampToken: unknown;
  maxUnconfirmed?: number;
}): {
  allowed: boolean;
  retryAfterMinutes?: number;
  operation?: 'create' | 'update';
  payload?: OrderRateLimitDoc;
} {
  const max = params.maxUnconfirmed ?? MAX_UNCONFIRMED_ORDERS_PER_HOUR;
  const { docId, scope, existing, orderId, nowMs, timestampToken } = params;

  if (!existing) {
    return {
      allowed: true,
      operation: 'create',
      payload: {
        id: docId,
        scope,
        windowStart: timestampToken,
        unconfirmedCount: 1,
        lastOrderId: orderId,
        updatedAt: timestampToken,
      },
    };
  }

  const windowStartMs = extractTimestampMs(existing.windowStart);
  const elapsedMs = windowStartMs === null ? ORDER_RATE_LIMIT_WINDOW_MS + ORDER_RATE_LIMIT_CLIENT_RESET_SKEW_MS : nowMs - windowStartMs;
  const isExpired = elapsedMs >= ORDER_RATE_LIMIT_WINDOW_MS + ORDER_RATE_LIMIT_CLIENT_RESET_SKEW_MS;

  if (isExpired) {
    return {
      allowed: true,
      operation: 'update',
      payload: {
        id: docId,
        scope,
        windowStart: timestampToken,
        unconfirmedCount: 1,
        lastOrderId: orderId,
        ...(existing.lastReleasedOrderId ? { lastReleasedOrderId: existing.lastReleasedOrderId } : {}),
        updatedAt: timestampToken,
      },
    };
  }

  const currentCount = Math.max(0, Number(existing.unconfirmedCount || 0));
  if (currentCount >= max) {
    const remainingMs = Math.max(60_000, ORDER_RATE_LIMIT_WINDOW_MS - Math.max(0, elapsedMs));
    return {
      allowed: false,
      retryAfterMinutes: Math.ceil(remainingMs / 60_000),
    };
  }

  return {
    allowed: true,
    operation: 'update',
    payload: {
      id: docId,
      scope,
      windowStart: existing.windowStart,
      unconfirmedCount: currentCount + 1,
      lastOrderId: orderId,
      ...(existing.lastReleasedOrderId ? { lastReleasedOrderId: existing.lastReleasedOrderId } : {}),
      updatedAt: timestampToken,
    },
  };
}
