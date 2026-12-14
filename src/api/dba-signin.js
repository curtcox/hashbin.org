/**
 * Sign in with devicebasedauth.org, and the account's choice of sign-in methods
 * (todo/dba_only_accounts.md D1 and D3).
 *
 * POST /api/auth/dba/signin/start   public: { url, ticket, expires_in }
 * POST /api/auth/dba/signin/finish  public: { code, state, ticket } → { session, expires_in, user_id, created }
 * GET  /api/account/sign-in-methods session: { methods, current }
 * PUT  /api/account/sign-in-methods account session: { methods: { clerk?, dba_signin?, dba_step_up? } }
 *
 * A DBA account already linked to a HashBin account opens it; any other gets a new account,
 * linked at once so it can pay through tally. HashBin pays DBA's login price (owner decision
 * 2026-12-14); signing in is free.
 */
import { authenticate } from '../auth/middleware.js';
import { claimDbaLink, linkedUserId } from '../auth/dba.js';
import { startSignInSession } from '../auth/sign-in-sessions.js';
import { DBA_SIGN_IN } from '../providers/sign-in/dba.js';
import { staleOwner } from './dba.js';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = error => json({ error: error.code || 'sign_in_failed', message: error.message }, error.status || 500);

const profileCall = (env, userId, path, method = 'GET', body) => env.USER_PROFILES.get(env.USER_PROFILES.idFromName(userId)).fetch(
  new Request(`https://internal${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }));

/** A new account for a DBA account, named after it; a deleted one with that name is left alone. */
async function createAccount(env, account) {
  for (const userId of [`dba_${account}`, `dba_${account}_${Date.now().toString(36)}`]) {
    const created = await profileCall(env, userId, '/profile', 'POST', { user_id: userId, providers: ['dba'] });
    if (created.ok) return userId;
    if (created.status !== 409) throw Object.assign(new Error('Could not create the account'), { status: 500, code: 'sign_in_failed' });
    const existing = await (await profileCall(env, userId, '/profile')).json();
    // Created by an earlier attempt that failed before linking: finish that one.
    if (!existing.deleted_at && !existing.migrated_to && !existing.dba_link) return userId;
  }
  throw Object.assign(new Error('Could not create the account'), { status: 500, code: 'sign_in_failed' });
}

/** The HashBin account this DBA account signs in to, creating and linking one if needed. */
async function accountFor(env, account) {
  const owner = await linkedUserId(env, account);
  if (owner && !await staleOwner(env, account, owner)) return { userId: owner, created: false };
  const userId = await createAccount(env, account);
  const claimed = await claimDbaLink(env, account, userId, owner || undefined);
  if (claimed.status === 409) throw Object.assign(new Error('This devicebasedauth.org account was just linked to another HashBin account. Sign in again.'), { status: 409, code: 'dba_account_linked_elsewhere' });
  if (!claimed.ok) throw Object.assign(new Error('Could not record the link'), { status: 500, code: 'sign_in_failed' });
  const { linked_at: linkedAt } = await claimed.json();
  const stored = await profileCall(env, userId, '/dba/link', 'PUT', { account, linked_at: linkedAt });
  if (!stored.ok) throw Object.assign(new Error('Could not record the link'), { status: 500, code: 'sign_in_failed' });
  return { userId, created: true };
}

export async function handleStartDbaSignIn(request, env) {
  try { return json(await DBA_SIGN_IN.begin(env, request)); }
  catch (error) { return fail(error); }
}

export async function handleFinishDbaSignIn(request, env) {
  const body = await request.json().catch(() => null);
  const params = {};
  for (const name of ['code', 'state', 'error', 'ticket']) {
    if (body?.[name] === undefined) continue;
    if (typeof body[name] !== 'string' || body[name].length > 4096) return json({ error: 'invalid_request', message: `${name} must be a string` }, 400);
    params[name] = body[name];
  }
  if (!params.state || !params.ticket || (!params.code && !params.error)) return json({ error: 'invalid_request', message: 'code, state and ticket are required' }, 400);
  try {
    const { account, authTime } = await DBA_SIGN_IN.finish(env, request, params);
    const { userId, created } = await accountFor(env, account);
    const session = await startSignInSession(env, userId, 'dba_signin', authTime);
    return json({ session: session.token, expires_in: session.expires_in, user_id: userId, created, dba_account: account });
  } catch (error) {
    if (error.code === 'sign_in_method_disabled') return json({ error: error.code, message: 'This account has turned sign-in with devicebasedauth.org off' }, 403);
    return fail(error);
  }
}

export async function handleGetSignInMethods(request, env) {
  const { user } = await authenticate(request, env);
  const response = await profileCall(env, user.userId, '/sign-in/methods');
  const { methods } = await response.json();
  return json({ methods, current: user.authMethod, available: { clerk: true, dba_signin: DBA_SIGN_IN.configured(env), dba_step_up: true } });
}

export async function handlePutSignInMethods(request, env) {
  const { user } = await authenticate(request, env);
  const body = await request.json().catch(() => null);
  if (!body || typeof body.methods !== 'object' || Array.isArray(body.methods)) return json({ error: 'invalid_methods', message: 'Send { methods: { clerk?, dba_signin?, dba_step_up? } }' }, 400);
  const response = await profileCall(env, user.userId, '/sign-in/methods', 'PUT', { methods: body.methods });
  return json(await response.json(), response.status);
}
