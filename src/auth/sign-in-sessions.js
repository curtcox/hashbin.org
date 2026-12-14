/**
 * HashBin's own sign-in sessions, for sign-in providers that hand back an identity rather than a
 * session of their own: today "Sign in with devicebasedauth.org" (todo/dba_only_accounts.md D1).
 *
 * The bearer token is `hbs_<HS256 JWT>` signed with OAUTH_SIGNING_KEY. The token alone is never
 * enough: its `sid` must still be a row in the account's UserProfile
 * (src/durable-objects/user-profile-sign-in.js), so logout, deletion or turning the method off end
 * it at once.
 */
import { signOAuthJwt, verifyOAuthJwt } from './oauth.js';

export const SIGN_IN_TOKEN_PREFIX = 'hbs_';
export const SIGN_IN_SESSION_SECONDS = 12 * 3600;
const TOKEN_TYPE = 'hashbin_sign_in';

const profile = (env, userId) => env.USER_PROFILES.get(env.USER_PROFILES.idFromName(userId));
const call = (env, userId, path, body) => profile(env, userId).fetch(new Request(`https://internal${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
}));

function randomSid() {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return `sis_${btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}`;
}

/** Is this bearer value one of ours (rather than a Clerk session token)? */
export function isSignInToken(value) {
  return typeof value === 'string' && value.startsWith(SIGN_IN_TOKEN_PREFIX);
}

/**
 * Starts a session for `userId`, signed in by `method` at `authTime` (seconds).
 * @returns {Promise<{token: string, expires_in: number, sid: string}>} throws when the account refuses it
 */
export async function startSignInSession(env, userId, method, authTime) {
  if (!env.OAUTH_SIGNING_KEY) throw Object.assign(new Error('OAUTH_SIGNING_KEY is not configured'), { status: 503, code: 'sign_in_unavailable' });
  const sid = randomSid();
  const exp = Math.floor(Date.now() / 1000) + SIGN_IN_SESSION_SECONDS;
  const stored = await call(env, userId, '/sign-in/sessions', { sid, method, auth_time: authTime, expires_at: exp * 1000 });
  if (!stored.ok) {
    const error = await stored.json().catch(() => ({}));
    throw Object.assign(new Error(error.error || 'Could not start a session'), { status: stored.status === 403 ? 403 : 500, code: error.error || 'sign_in_failed' });
  }
  const jwt = await signOAuthJwt({ token_type: TOKEN_TYPE, user_id: userId, sid, method, auth_time: authTime, exp }, env.OAUTH_SIGNING_KEY);
  return { token: SIGN_IN_TOKEN_PREFIX + jwt, expires_in: SIGN_IN_SESSION_SECONDS, sid };
}

/**
 * Checks a bearer token: signature, expiry, and that its session row still stands.
 * @returns {Promise<{valid: true, userId: string, sessionId: string, method: string, authTime: number, profile: object} | {valid: false, error: string, message: string}>}
 */
export async function validateSignInSession(env, token) {
  const invalid = (error, message) => ({ valid: false, error, message });
  if (!env.OAUTH_SIGNING_KEY || !isSignInToken(token)) return invalid('AUTH_INVALID_FORMAT', 'Invalid session token');
  let claims;
  try {
    claims = await verifyOAuthJwt(token.slice(SIGN_IN_TOKEN_PREFIX.length), env.OAUTH_SIGNING_KEY);
  } catch (error) {
    return /expired/i.test(error.message) ? invalid('AUTH_EXPIRED', 'Session has expired') : invalid('AUTH_INVALID_FORMAT', 'Invalid session token');
  }
  if (claims.token_type !== TOKEN_TYPE || typeof claims.user_id !== 'string' || typeof claims.sid !== 'string') return invalid('AUTH_INVALID_FORMAT', 'Invalid session token');
  if (!Number.isFinite(claims.exp) || claims.exp <= Math.floor(Date.now() / 1000)) return invalid('AUTH_EXPIRED', 'Session has expired');
  const checked = await call(env, claims.user_id, '/sign-in/sessions/check', { sid: claims.sid });
  if (!checked.ok) {
    const { error } = await checked.json().catch(() => ({}));
    return error === 'account_deleted' ? invalid('AUTH_USER_DELETED', 'Account has been deleted') : invalid('AUTH_EXPIRED', 'Session has ended; sign in again');
  }
  const row = await checked.json();
  return { valid: true, userId: claims.user_id, sessionId: claims.sid, method: row.method, authTime: row.auth_time, profile: row.profile };
}

/** Ends one session, or every session of the account with `{ all: true }`. */
export async function endSignInSessions(env, userId, { sid, all = false }) {
  const response = await call(env, userId, '/sign-in/sessions/end', all ? { all: true } : { sid });
  return response.ok;
}

/** Was this session signed in within `minutes`? */
export function signedInWithin(user, minutes) {
  return Number.isFinite(user?.authTime) && Date.now() / 1000 - user.authTime <= minutes * 60;
}
