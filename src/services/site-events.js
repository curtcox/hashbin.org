import { issuerSigner, jwksFor } from '../vendor/devicebasedauth/issuer.js';
import { signSiteEvent } from '../vendor/devicebasedauth/site-events.js';

const TYPES = new Set(['balance.low', 'balance.deposited', 'account.frozen', 'account.link_removed', 'content.published', 'content.expiring', 'alias.expiring']);
let cached;
const coordinate = value => typeof value === 'string' && value.length === 43 && !/[^A-Za-z0-9_-]/.test(value);
function keyring(env) {
  const source = env.SITE_EVENT_KEYS;
  if (cached && cached.source === source) return cached;
  if (source !== undefined && typeof source !== 'string') throw new Error('Site event key configuration is invalid');
  let keys;
  try { keys = source === undefined || source === '' ? [] : JSON.parse(source); } catch { throw new Error('Site event key configuration is invalid'); }
  if (typeof source === 'string' && source.length > 8192 || !Array.isArray(keys) || keys.length > 4 || new Set(keys.map(key => key?.kid)).size !== keys.length || keys.some(key =>
    !key || typeof key.kid !== 'string' || key.kid.length < 1 || key.kid.length > 64 || /[^A-Za-z0-9_-]/.test(key.kid) || key.jwk?.kty !== 'EC' || key.jwk.crv !== 'P-256' || !coordinate(key.jwk.x) || !coordinate(key.jwk.y) ||
    (key.retired !== undefined && typeof key.retired !== 'boolean') || (key.withdrawn !== undefined && typeof key.withdrawn !== 'boolean') || (!key.retired && !key.withdrawn && !coordinate(key.jwk.d)))) throw new Error('Site event key configuration is invalid');
  cached = { source, keys, signer: null };
  return cached;
}

/** Public halves only; retired keys stay trusted, withdrawn keys do not. Missing config is off. */
export function siteEventJwks(env) { return jwksFor(keyring(env).keys.filter(key => !key.withdrawn)); }

/** Readiness never creates a key or enables event production on an unconfigured deployment. */
export function siteEventSigningReady(env) { return keyring(env).keys.some(key => !key.retired && !key.withdrawn); }

/** The producing operation must prepay before calling; only HashBin facts and fixed claims sign. */
export async function signHashbinEvent(env, event) {
  if (!TYPES.has(event?.type)) throw new Error('Unsupported HashBin event type');
  const ring = keyring(env); const active = ring.keys.find(key => !key.retired && !key.withdrawn);
  if (!active) throw new Error('Site event signing is not configured');
  ring.signer ||= issuerSigner(active);
  return signSiteEvent({ iss: 'https://hashbin.org', acct: event.acct, jti: event.jti, iat: Math.floor(Date.now() / 1000), type: event.type, data: event.data }, await ring.signer);
}

/** Public metadata route; configuration errors never print private key material. */
export function handleSiteEventJwks(_request, env) {
  try { return Response.json(siteEventJwks(env), { headers: { 'Cache-Control': 'public, max-age=60' } }); }
  catch { return Response.json({ error: 'Site event signing is unavailable', code: 'events_unavailable' }, { status: 503 }); }
}
