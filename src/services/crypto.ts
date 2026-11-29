/**
 * Lightweight cryptographic & hashing helpers using WebCrypto API.
 * Used for hashing staff PINs (never stored as plain text) and generating UUIDv4 client event IDs.
 */

export function generateUuidV4(): string {
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export async function hashPin(pin: string, saltScope = 'nuzum_pin_v1'): Promise<string> {
  const normalized = `${saltScope}:${String(pin ?? '').trim()}`;
  const bytes = new TextEncoder().encode(normalized);

  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Deterministic fallback in restricted non-secure environments
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fb_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export async function verifyPinHash(
  rawPin: string,
  storedHash: string,
  saltScope = 'nuzum_pin_v1'
): Promise<boolean> {
  if (!storedHash) return false;
  const computed = await hashPin(rawPin, saltScope);
  return computed === storedHash;
}
