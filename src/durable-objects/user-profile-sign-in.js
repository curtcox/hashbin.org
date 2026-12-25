/**
 * UserProfile's routes for HashBin's own sign-in sessions (src/auth/sign-in-sessions.js) and the
 * account's sign-in methods (done/dba_only_accounts.md D3). `owner` is the Durable Object.
 *
 * A session is a row `signin:<sid>`, so logging out, turning its method off or deleting the account
 * ends it at once, whatever the bearer token says.
 */
import { jsonResponse as json } from '../api/conventions.js';
import { withBody } from './router.js';

const SESSION_PREFIX = 'signin:';
// Sessions last hours; a person signs in on a handful of browsers. Beyond this the oldest go.
const MAX_SESSIONS = 32;

/** Every method on, for accounts that never chose. */
export const DEFAULT_SIGN_IN_METHODS = Object.freeze({ clerk: true, dba_signin: true, dba_step_up: true });

/** The account's sign-in methods, with defaults for any it never set. */
export function signInMethodsOf(profile) {
  return { ...DEFAULT_SIGN_IN_METHODS, ...(profile?.sign_in_methods || {}) };
}

async function sessionRows(storage) {
  return [...(await storage.list({ prefix: SESSION_PREFIX, limit: MAX_SESSIONS * 2 })).entries()];
}

async function endSessions(storage, keep = () => false) {
  const doomed = (await sessionRows(storage)).filter(([, row]) => !keep(row)).map(([key]) => key);
  if (doomed.length) await storage.delete(doomed);
  return doomed.length;
}

async function startSession(owner, { sid, method: how, auth_time: authTime, expires_at: expiresAt }) {
  const storage = owner.state.storage;
  if (typeof sid !== 'string' || !/^sis_[A-Za-z0-9_-]{16,64}$/.test(sid) || !Object.hasOwn(DEFAULT_SIGN_IN_METHODS, how) || !Number.isSafeInteger(expiresAt)) {
    return json({ error: 'invalid_session' }, 400);
  }
  const profile = await storage.get('profile');
  if (!profile || profile.deleted_at || profile.migrated_to) return json({ error: 'account_unavailable' }, 404);
  if (!signInMethodsOf(profile)[how]) return json({ error: 'sign_in_method_disabled' }, 403);
  const rows = (await sessionRows(storage)).filter(([, row]) => row.expires_at > Date.now());
  const stale = (await sessionRows(storage)).filter(([, row]) => row.expires_at <= Date.now()).map(([key]) => key);
  rows.sort((a, b) => a[1].created_at - b[1].created_at);
  while (rows.length >= MAX_SESSIONS) stale.push(rows.shift()[0]);
  if (stale.length) await storage.delete(stale);
  await storage.put(SESSION_PREFIX + sid, { method: how, auth_time: authTime, created_at: Date.now(), expires_at: expiresAt });
  return json({ stored: true }, 201);
}

async function checkSession(owner, { sid }) {
  const storage = owner.state.storage;
  const row = typeof sid === 'string' ? await storage.get(SESSION_PREFIX + sid) : null;
  if (!row || row.expires_at <= Date.now()) return json({ error: 'session_ended' }, 401);
  const profile = await storage.get('profile');
  if (!profile || profile.deleted_at) return json({ error: 'account_deleted' }, 401);
  if (!signInMethodsOf(profile)[row.method]) return json({ error: 'sign_in_method_disabled' }, 401);
  return json({ profile, method: row.method, auth_time: row.auth_time });
}

async function endSession(owner, { sid, all }) {
  const storage = owner.state.storage;
  if (all) return json({ ended: await endSessions(storage) });
  if (typeof sid !== 'string') return json({ error: 'invalid_session' }, 400);
  await storage.delete(SESSION_PREFIX + sid);
  return json({ ended: 1 });
}

async function setMethods(owner, { request }) {
  const storage = owner.state.storage;
  const body = await request.json().catch(() => null);
  const profile = await storage.get('profile');
  if (!profile || profile.deleted_at) return json({ error: 'account_unavailable' }, 404);
  const next = signInMethodsOf(profile);
  for (const [name, value] of Object.entries(body?.methods || {})) {
    if (!Object.hasOwn(DEFAULT_SIGN_IN_METHODS, name) || typeof value !== 'boolean') return json({ error: 'invalid_methods', message: `Unknown sign-in method or value: ${name}` }, 400);
    next[name] = value;
  }
  if (!Object.values(next).some(Boolean)) return json({ error: 'last_sign_in_method', message: 'Keep at least one way to sign in' }, 400);
  profile.sign_in_methods = next;
  profile.updated_at = new Date().toISOString();
  await storage.put('profile', profile);
  // A method turned off ends its sessions now, not at their expiry.
  if (!next.dba_signin) await endSessions(storage, row => row.method !== 'dba_signin');
  if (!next.clerk) await endSessions(storage, row => row.method !== 'clerk');
  return json({ methods: next });
}

export const SIGN_IN_ROUTES = [
  ['POST', '/sign-in/sessions', withBody(startSession)],
  ['POST', '/sign-in/sessions/check', withBody(checkSession)],
  ['POST', '/sign-in/sessions/end', withBody(endSession)],
  ['GET', '/sign-in/methods', async owner => json({ methods: signInMethodsOf(await owner.state.storage.get('profile')) })],
  ['PUT', '/sign-in/methods', setMethods],
];
