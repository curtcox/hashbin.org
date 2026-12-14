/**
 * "Sign in with devicebasedauth.org" as a sign-in provider (done/dba_only_accounts.md D1). It
 * shares the OIDC client and callback with account linking (src/auth/dba.js, src/api/dba.js).
 *
 * The state, nonce and PKCE verifier travel as an encrypted ticket the browser keeps in
 * sessionStorage, so no server-side row exists before anyone has signed in. DBA's codes are
 * single-use and live 60 seconds; the ticket lives ten minutes and is bound to the state.
 */
import { dbaIssuer, dbaOidcClient } from '../../auth/dba.js';

export const TICKET_SECONDS = 600;
const ACCOUNT_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const encoder = new TextEncoder();

const b64u = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const unb64u = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));

async function ticketKey(env) {
  if (!env.OAUTH_SIGNING_KEY) throw Object.assign(new Error('OAUTH_SIGNING_KEY is not configured'), { status: 503, code: 'sign_in_unavailable' });
  const base = await crypto.subtle.importKey('raw', encoder.encode(env.OAUTH_SIGNING_KEY), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: encoder.encode('hashbin dba sign-in ticket v1') },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Seals the OIDC state into a ticket only this server can open. */
export async function sealTicket(env, state) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = encoder.encode(JSON.stringify({ ...state, exp: Math.floor(Date.now() / 1000) + TICKET_SECONDS }));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await ticketKey(env), plain));
  return `${b64u(iv)}.${b64u(sealed)}`;
}

/** Opens a ticket, or null when it is forged, damaged or expired. */
export async function openTicket(env, ticket) {
  try {
    const [iv, sealed] = String(ticket).split('.');
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, await ticketKey(env), unb64u(sealed));
    const state = JSON.parse(new TextDecoder().decode(plain));
    return state.exp > Date.now() / 1000 ? state : null;
  } catch {
    return null;
  }
}

const failure = (status, code, message) => Object.assign(new Error(message), { status, code });

export const DBA_SIGN_IN = Object.freeze({
  id: 'dba_signin',
  name: 'devicebasedauth.org',
  configured: env => Boolean(dbaIssuer(env) && env.OAUTH_SIGNING_KEY),

  /** Where to send the browser, and the ticket to bring back. */
  async begin(env, request) {
    const oidc = dbaOidcClient(env, request);
    if (!oidc || !env.OAUTH_SIGNING_KEY) throw failure(503, 'dba_not_configured', 'Sign-in with devicebasedauth.org is not configured');
    let begun;
    try { begun = await oidc.begin({ scope: 'openid profile' }); }
    catch (error) { throw failure(502, 'dba_unavailable', `Could not reach devicebasedauth.org: ${error.message}`); }
    return { url: begun.url, ticket: await sealTicket(env, begun.state), expires_in: TICKET_SECONDS };
  },

  /**
   * Redeems the callback's code.
   * @returns {Promise<{account: string, authTime: number}>} the DBA account that signed in
   */
  async finish(env, request, { code, state, error, ticket }) {
    const oidc = dbaOidcClient(env, request);
    if (!oidc) throw failure(503, 'dba_not_configured', 'Sign-in with devicebasedauth.org is not configured');
    const saved = await openTicket(env, ticket);
    if (!saved) throw failure(400, 'sign_in_expired', 'This sign-in expired or was not started here. Start again.');
    let claims;
    try {
      claims = await oidc.finish(new URLSearchParams({ ...(code ? { code } : {}), ...(error ? { error } : {}), state: state || '' }), saved);
    } catch (err) {
      if (!err.code) throw failure(502, 'dba_unavailable', `Could not reach devicebasedauth.org: ${err.message}`);
      throw failure(400, 'sign_in_failed', err.message);
    }
    const account = claims.acct || claims.sub;
    if (typeof account !== 'string' || !ACCOUNT_PATTERN.test(account)) throw failure(400, 'sign_in_failed', 'devicebasedauth.org did not name an account');
    const authTime = Number.isSafeInteger(claims.auth_time) ? claims.auth_time : Math.floor(Date.now() / 1000);
    return { account, authTime };
  }
});
