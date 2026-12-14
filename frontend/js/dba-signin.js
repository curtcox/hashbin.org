/**
 * Sign in with devicebasedauth.org (todo/dba_only_accounts.md D1): an account of its own, no Clerk.
 *
 * start: the server returns DBA's sign-in URL and an encrypted ticket, kept in sessionStorage for
 * the callback page. finish: the callback posts the code, state and ticket and receives a HashBin
 * session (`hbs_…`, 12 hours), kept in localStorage and sent as a bearer token.
 */

const TICKET_KEY = 'hashbin.dbaSignInTicket';
const SESSION_KEY = 'hashbin.signInSession';

/** The current session token, or null when there is none or it has expired. */
export function signInSessionToken() {
  try {
    const saved = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (saved?.token && saved.expires_at > Date.now()) return saved.token;
  } catch {
    // An unreadable entry is no session.
  }
  localStorage.removeItem(SESSION_KEY);
  return null;
}

/** Is the callback page finishing a sign-in (rather than linking an account)? */
export function signInPending() {
  return Boolean(sessionStorage.getItem(TICKET_KEY));
}

/** Go to devicebasedauth.org to sign in. Call from a click handler. */
export async function startDbaSignIn() {
  const response = await fetch('/api/auth/dba/signin/start', { method: 'POST' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || `Could not start signing in (HTTP ${response.status})`);
  sessionStorage.setItem(TICKET_KEY, body.ticket);
  window.location.assign(body.url);
}

/**
 * Redeem the callback's parameters for a session.
 * @param {{code?: string, state?: string, error?: string}} params from the callback URL
 * @returns {Promise<{user_id: string, created: boolean}>}
 */
export async function finishDbaSignIn(params) {
  const ticket = sessionStorage.getItem(TICKET_KEY);
  sessionStorage.removeItem(TICKET_KEY);
  if (!ticket) throw new Error('This sign-in was not started in this tab. Start again.');
  const response = await fetch('/api/auth/dba/signin/finish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...params, ticket })
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.message || body.error || `Signing in failed (HTTP ${response.status})`);
  localStorage.setItem(SESSION_KEY, JSON.stringify({ token: body.session, expires_at: Date.now() + body.expires_in * 1000 }));
  return { user_id: body.user_id, created: body.created };
}

/** The auth state pages read (as auth.js gives for Clerk). */
export async function signInSessionState() {
  const token = signInSessionToken();
  if (!token) return { authenticated: false };
  const response = await fetch('/api/auth/session', { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) localStorage.removeItem(SESSION_KEY);
    return { authenticated: false };
  }
  const body = await response.json();
  return {
    authenticated: true, signInSession: true, sessionId: body.session_id,
    user: { id: body.user_id, fullName: 'devicebasedauth.org account', email: null, imageUrl: '/img/hashbin-logo.png', provider: 'devicebasedauth.org' }
  };
}

/** End the session here and at the server. */
export async function endSignInSession() {
  const token = signInSessionToken();
  localStorage.removeItem(SESSION_KEY);
  if (token) await fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
}
