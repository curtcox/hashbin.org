/**
 * Shared Web Crypto & base64url encoding helpers.
 */

const encoder = new TextEncoder();

/** Encode raw bytes as unpadded base64url. */
export function base64UrlEncodeBytes(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Decode unpadded or padded base64url text into bytes. */
export function base64UrlDecodeBytes(text) {
  return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
}

/** Derive a 256-bit AES-GCM key from `secret` via HKDF-SHA256 with domain separation `info`. */
export async function deriveAesGcmKey(secret, info) {
  const base = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Compute the lowercase hex SHA-256 digest of a UTF-8 string. */
export async function sha256Hex(value) {
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
}
