/**
 * Invitations to a shared personal alias (docs/shared-aliases.md). An invitation has two halves:
 * a **locator**, which says where the alias is and may travel in a link, and a one-time **code**,
 * which is the secret and never does (PRINCIPLES.md §5.7). Neither works without the other.
 *
 * The locator is sealed because it holds the owner's account ID, which is never public.
 */
const encoder = new TextEncoder();
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base 32: no I, L, O or U
const CODE_LENGTH = 10; // 50 random bits, with at most INVITE_TRIES guesses each

export const INVITE_DAYS = 7;
export const INVITE_TRIES = 5;

const b64u = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64u = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));

async function sealingKey(env) {
  if (!env.OAUTH_SIGNING_KEY) throw new Error('OAUTH_SIGNING_KEY is not configured');
  const base = await crypto.subtle.importKey('raw', encoder.encode(env.OAUTH_SIGNING_KEY), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode('hashbin alias invitation v1') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Seal { owner, name, id, expires } (expires in ms) into a locator only this server can open. */
export async function sealInvite(env, { owner, name, id, expires }) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealingKey(env), encoder.encode(JSON.stringify({ o: owner, n: name, i: id, e: expires })));
  return `${b64u(iv)}.${b64u(new Uint8Array(sealed))}`;
}

/** Open a locator, or null when it is forged, damaged or expired. */
export async function openInvite(env, locator) {
  if (typeof locator !== 'string' || !/^[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,1000}$/.test(locator)) return null;
  const key = await sealingKey(env);
  try {
    const [iv, sealed] = locator.split('.');
    const value = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, key, unb64u(sealed))));
    return value.e > Date.now() ? { owner: value.o, name: value.n, id: value.i } : null;
  } catch { return null; }
}

/** A fresh code as it is shown to people: XXXXX-XXXXX. */
export function newInviteCode() {
  const code = [...crypto.getRandomValues(new Uint8Array(CODE_LENGTH))].map(byte => ALPHABET[byte % 32]).join('');
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

/** What a person typed, as the code's characters: case, spaces, hyphens and O/I/L look-alikes forgiven. */
export function normalizeInviteCode(input) {
  if (typeof input !== 'string' || input.length > 40) return null;
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return code.length === CODE_LENGTH && [...code].every(char => ALPHABET.includes(char)) ? code : null;
}

/** The stored form of a code, bound to its invitation. */
export async function hashInviteCode(id, code) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${id}:${normalizeInviteCode(code)}`));
  return b64u(new Uint8Array(digest));
}
