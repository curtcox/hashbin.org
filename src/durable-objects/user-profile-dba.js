/**
 * UserProfile's routes for the devicebasedauth.org account link (the reverse of the DbaLink
 * index) and the pending OIDC state of a link in progress. `owner` is the Durable Object.
 */
import { stageLinkRemoved } from '../services/site-event-producer.js';
import { circleRequired, circleRefusal } from '../utils/circle-binding.js';
import { findSpender } from '../utils/credential-spend.js';
import { withBody } from './router.js';

// Storage key of a devicebasedauth.org link in progress (outside the profile; single use)
const DBA_OIDC_STATE = 'dba-oidc-state';

/** Site events (DBA B11 J7): never fail the link change the event reports. */
async function linkRemoved(object, link) {
  try { await stageLinkRemoved(object, link); } catch (error) { console.error('Site event staging skipped', error.message); }
}

/** A handler that needs the profile: `(owner, profile, call)`. */
const withProfile = handler => async (owner, call) => {
  const profile = await owner.state.storage.get('profile');
  return profile ? handler(owner, profile, call) : Response.json({ error: 'Profile not found' }, { status: 404 });
};

/** The state lives here, never in the browser, and is single use: taking it deletes it (src/api/dba.js). */
async function storeOidcState(owner, { state, ttl_seconds: ttl = 600 }) {
  if (!state || typeof state.state !== 'string' || typeof state.verifier !== 'string' || typeof state.nonce !== 'string') {
    return Response.json({ error: 'invalid_state' }, { status: 400 });
  }
  await owner.state.storage.put(DBA_OIDC_STATE, { state: state.state, nonce: state.nonce, verifier: state.verifier,
    expires_at: Date.now() + Math.min(Math.max(Number(ttl) || 0, 1), 3600) * 1000 });
  return Response.json({ stored: true });
}

async function takeOidcState(owner) {
  const saved = await owner.state.storage.get(DBA_OIDC_STATE);
  if (saved) await owner.state.storage.delete(DBA_OIDC_STATE);
  if (!saved || saved.expires_at <= Date.now()) return Response.json({ error: 'no_pending_link' }, { status: 404 });
  return Response.json({ state: saved.state, nonce: saved.nonce, verifier: saved.verifier });
}

async function linkAccount(owner, profile, data) {
  if (circleRequired(profile.circle_binding) && data.account !== profile.circle_binding.account) return circleRefusal('circle_link_locked', 409);
  if (typeof data.account !== 'string' || !data.account) return Response.json({ error: 'invalid_request' }, { status: 400 });
  if (profile.deleted_at) return Response.json({ error: 'account_closed' }, { status: 403 });
  // Spending records belong to the linked DBA account; a different account starts fresh.
  const left = profile.dba_link?.account && profile.dba_link.account !== data.account ? profile.dba_link : null;
  if (profile.dba_link?.account !== data.account) profile.dba_credentials = [];
  profile.dba_link = { account: data.account, linked_at: data.linked_at || new Date().toISOString() };
  profile.updated_at = new Date().toISOString();
  await owner.state.storage.put('profile', profile);
  if (left) await linkRemoved(owner, left);
  return Response.json({ link: profile.dba_link });
}

async function unlinkAccount(owner, profile, call) {
  const data = await call.request.json().catch(() => ({}));
  if (circleRequired(profile.circle_binding)) return circleRefusal('circle_link_locked', 409);
  const link = profile.dba_link;
  if (!link || (data.account && data.account !== link.account)) return Response.json({ unlinked: null });
  delete profile.dba_link;
  profile.dba_credentials = [];
  profile.updated_at = new Date().toISOString();
  await owner.state.storage.put('profile', profile);
  await linkRemoved(owner, link);
  return Response.json({ unlinked: link.account });
}

function listCredentials(_owner, profile) {
  // Credentials from the linked DBA account seen here, most recently used first
  const account = profile.dba_link?.account;
  const now = Date.now();
  const credentials = (profile.dba_credentials || []).filter(c => account && c.account === account)
    .sort((a, b) => String(b.last_used_at || '').localeCompare(String(a.last_used_at || '')))
    .map(c => ({
      credential_id: c.credential_id,
      last_used_at: c.last_used_at || null,
      scopes: c.scopes || [],
      monthly_spend_limit_cents: c.caveats?.monthly_spend_limit_cents ?? null,
      spend_used_cents: c.spend_reset && Date.parse(c.spend_reset) > now ? c.spend_used_cents || 0 : 0,
      expires_at: Number.isSafeInteger(c.exp) ? new Date(c.exp * 1000).toISOString() : null,
      revoked: Boolean(c.revoked_at),
      download_caps: profile.download_budget?.keys?.[c.credential_id] || null
    }));
  return Response.json({ credentials });
}

/** Remember a verified credential presented now (it may sign download links). */
async function recordCredential(owner, profile, { spender }) {
  if (spender?.kind !== 'dba' || !Array.isArray(spender.scopes)) return Response.json({ error: 'invalid_request' }, { status: 400 });
  if (profile.deleted_at) return Response.json({ error: 'account_closed' }, { status: 403 });
  const record = findSpender(profile, spender);
  if (!record) return Response.json({ error: 'invalid_credential' }, { status: 403 });
  profile.updated_at = new Date().toISOString();
  await owner.state.storage.put('profile', profile);
  return Response.json({ credential_id: record.credential_id });
}

export const DBA_ROUTES = [
  ['POST', '/dba/oidc-state', withBody(storeOidcState)],
  ['POST', '/dba/oidc-state/take', takeOidcState],
  ['GET', '/dba/link', async owner => Response.json({ link: (await owner.state.storage.get('profile'))?.dba_link || null })],
  ['PUT', '/dba/link', withProfile(async (owner, profile, { request }) => linkAccount(owner, profile, await request.json()))],
  ['DELETE', '/dba/link', withProfile(unlinkAccount)],
  ['GET', '/dba/credentials', withProfile(listCredentials)],
  ['POST', '/dba/credentials/record', withProfile(async (owner, profile, { request }) => recordCredential(owner, profile, await request.json()))],
];
