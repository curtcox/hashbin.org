import { stageLinkRemoved } from '../services/site-event-producer.js';
/**
 * UserProfile methods for the devicebasedauth.org account link (the reverse of the DbaLink
 * index) and the pending OIDC state of a link in progress. Installed on
 * UserProfile.prototype (user-profile.js), so `this` is the Durable Object.
 */

import { circleRequired, circleRefusal } from '../utils/circle-binding.js';
import { findSpender } from '../utils/credential-spend.js';

// Storage key of a devicebasedauth.org link in progress (outside the profile; single use)
const DBA_OIDC_STATE = 'dba-oidc-state';

/** Site events (DBA B11 J7): never fail the link change the event reports. */
async function linkRemoved(object, link) {
  try { await stageLinkRemoved(object, link); } catch (error) { console.error('Site event staging skipped', error.message); }
}

export const dbaMethods = {
  /**
   * The state lives here, never in the browser, and is single use: taking it deletes it.
   * See src/api/dba.js.
   */
  async handleDba(pathname, method, request) {
    if (pathname === '/dba/oidc-state' && method === 'POST') {
      const { state, ttl_seconds: ttl = 600 } = await request.json();
      if (!state || typeof state.state !== 'string' || typeof state.verifier !== 'string' || typeof state.nonce !== 'string') {
        return Response.json({ error: 'invalid_state' }, { status: 400 });
      }
      await this.state.storage.put(DBA_OIDC_STATE, { state: state.state, nonce: state.nonce, verifier: state.verifier,
        expires_at: Date.now() + Math.min(Math.max(Number(ttl) || 0, 1), 3600) * 1000 });
      return Response.json({ stored: true });
    }
    if (pathname === '/dba/oidc-state/take' && method === 'POST') {
      const saved = await this.state.storage.get(DBA_OIDC_STATE);
      if (saved) await this.state.storage.delete(DBA_OIDC_STATE);
      if (!saved || saved.expires_at <= Date.now()) return Response.json({ error: 'no_pending_link' }, { status: 404 });
      return Response.json({ state: saved.state, nonce: saved.nonce, verifier: saved.verifier });
    }

    const profile = await this.state.storage.get('profile');
    if (pathname === '/dba/link' && method === 'GET') return Response.json({ link: profile?.dba_link || null });
    if (!profile) return Response.json({ error: 'Profile not found' }, { status: 404 });
    if (pathname === '/dba/link' && method === 'PUT') {
      const data = await request.json();
      if (circleRequired(profile.circle_binding) && data.account !== profile.circle_binding.account) return circleRefusal('circle_link_locked', 409);
      if (typeof data.account !== 'string' || !data.account) return Response.json({ error: 'invalid_request' }, { status: 400 });
      if (profile.deleted_at) return Response.json({ error: 'account_closed' }, { status: 403 });
      // Spending records belong to the linked DBA account; a different account starts fresh.
      const left = profile.dba_link?.account && profile.dba_link.account !== data.account ? profile.dba_link : null;
      if (profile.dba_link?.account !== data.account) profile.dba_credentials = [];
      profile.dba_link = { account: data.account, linked_at: data.linked_at || new Date().toISOString() };
      profile.updated_at = new Date().toISOString();
      await this.state.storage.put('profile', profile);
      if (left) await linkRemoved(this, left);
      return Response.json({ link: profile.dba_link });
    }
    if (pathname === '/dba/credentials' && method === 'GET') {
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
    if (pathname === '/dba/credentials/record' && method === 'POST') {
      // Remember a verified credential presented now (it may sign download links)
      const { spender } = await request.json();
      if (spender?.kind !== 'dba' || !Array.isArray(spender.scopes)) return Response.json({ error: 'invalid_request' }, { status: 400 });
      if (profile.deleted_at) return Response.json({ error: 'account_closed' }, { status: 403 });
      const record = findSpender(profile, spender);
      if (!record) return Response.json({ error: 'invalid_credential' }, { status: 403 });
      profile.updated_at = new Date().toISOString();
      await this.state.storage.put('profile', profile);
      return Response.json({ credential_id: record.credential_id });
    }
    if (pathname === '/dba/link' && method === 'DELETE') {
      const data = await request.json().catch(() => ({}));
      if (circleRequired(profile.circle_binding)) return circleRefusal('circle_link_locked', 409);
      const link = profile.dba_link;
      if (!link || (data.account && data.account !== link.account)) return Response.json({ unlinked: null });
      delete profile.dba_link;
      profile.dba_credentials = [];
      profile.updated_at = new Date().toISOString();
      await this.state.storage.put('profile', profile);
      await linkRemoved(this, link);
      return Response.json({ unlinked: link.account });
    }
    return new Response('Not Found', { status: 404 });
  }
};
