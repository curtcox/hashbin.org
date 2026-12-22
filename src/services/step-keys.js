/**
 * devicebasedauth.org credential for an account's publish steps (DBA STATUS B17 VX10; the
 * per-job and per-topic credentials of cronly and subetha, made per HashBin account). HashBin
 * makes a P-256 key, seals it in the user's profile, and the user approves it on
 * devicebasedauth.org for exactly one model with a monthly spend limit that DBA's broker
 * enforces. The private key is opened only here to sign one request; it is never returned,
 * logged or sent anywhere.
 */
import { createProof } from '../vendor/devicebasedauth/credential.js';
import { b64u, decodeJws, exportPublicJwk, generateKeyPair, importJwk, jwkThumbprint, publicJwk, signJws, unb64u } from '../vendor/devicebasedauth/jose.js';
import { createVerifier } from '../vendor/devicebasedauth/verifier.js';
import { dbaIssuer } from '../auth/dba.js';
import { DAY_SECONDS } from '../utils/units.js';
import { microdollarsToCents } from '../utils/money.js';
import { chargeUser } from './billing.js';

export const BROKER_AUDIENCE = 'devicebasedauth.org';
export const RENEW_WITHIN_S = 7 * DAY_SECONDS;
const MODELS_ACTION = 'dba:models:invoke';
const JSON_LIMIT = 32 * 1024;
const enc = new TextEncoder();
const dec = new TextDecoder();

/** An error with an HTTP status and a stable code, turned into JSON by the routes. */
export class StepError extends Error {
  constructor(status, code, message, extra = {}) { super(message); this.status = status; this.code = code; this.extra = extra; }
}

function issuer(env) {
  const value = dbaIssuer(env);
  if (!value) throw new StepError(503, 'dba_not_configured', 'DBA_ISSUER is not a valid issuer');
  return value;
}

function sealingSecret(env) {
  const secret = env.STEPS_KEYS_SECRET || (env.ENVIRONMENT === 'local' ? 'hashbin-local-only-step-keys' : '');
  if (!secret) throw new StepError(503, 'steps_not_configured', 'Publish steps are not configured on this deployment');
  return secret;
}

/** Refuse before any charge or issuer call when this deployment cannot seal step keys. */
export function requireStepKeys(env) { sealingSecret(env); }

// `purpose` separates keys sealed for different uses (publish steps, import sources).
async function sealingKey(env, userId, purpose) {
  const base = await crypto.subtle.importKey('raw', enc.encode(sealingSecret(env)), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(purpose), info: enc.encode(userId) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Encrypt the secret half ({ private_jwk, poll_url?, credential? }) for one account. */
export async function seal(env, userId, value, purpose = 'hashbin publish steps v1') {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sealingKey(env, userId, purpose), enc.encode(JSON.stringify(value)));
  return JSON.stringify({ v: 1, iv: b64u(iv), ct: b64u(new Uint8Array(ct)) });
}

export async function unseal(env, userId, sealed, purpose = 'hashbin publish steps v1') {
  const { v, iv, ct } = JSON.parse(sealed);
  if (v !== 1) throw new StepError(500, 'steps_state', 'Unknown sealed step key format');
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(iv) }, await sealingKey(env, userId, purpose), unb64u(ct))));
}

/** A fresh key: its thumbprint (public) and the secret half to seal. */
export async function newIdentity() {
  const pair = await generateKeyPair(true);
  return { jkt: await jwkThumbprint(await exportPublicJwk(pair.publicKey)), secret: { private_jwk: await crypto.subtle.exportKey('jwk', pair.privateKey) } };
}

const keys = async secret => ({ privateKey: await importJwk(secret.private_jwk, 'sign'), publicJwk: publicJwk(secret.private_jwk) });

export const accessGrants = access => [{ actions: [MODELS_ACTION], resources: [access.resource], limits: { spend_usd_per_month: access.budget_usd_per_month } }];

/**
 * The enrollment request: only the user's linked DBA account can approve it. DBA does not take
 * HashBin as a revocation observer, so HashBin checks the status list before every call.
 */
export const enrollmentRequest = (secret, access, dbaAccount) =>
  credentialRequest(secret, { aud: BROKER_AUDIENCE, grants: accessGrants(access), lifetime_seconds: access.lifetime_seconds, name: 'hashbin.org publish steps' }, dbaAccount);

/** An enrollment request for one audience and these grants (publish steps, import sources). */
export async function credentialRequest(secret, { aud, grants, lifetime_seconds: lifetime, name }, dbaAccount) {
  const { privateKey, publicJwk: jwk } = await keys(secret);
  return signJws({ typ: 'dba-enroll+jwt', jwk }, {
    iat: Math.floor(Date.now() / 1000), aud: [aud], grants, lifetime_seconds: lifetime,
    requested_by: 'https://hashbin.org', requested_account: dbaAccount,
    device: { name, kind: 'server', key_protection: 'software' }
  }, privateKey);
}

/** Charge `microdollars` (a generated price) to the caller's balance; throws StepError on failure. */
export async function chargeStep(env, auth, microdollars, requestId) {
  const result = await chargeUser(env, { auth, amountMicrodollars: microdollars, requestId });
  if (!result.ok) throw new StepError(result.status, result.error.error || 'payment_failed', result.error.message || 'Could not charge the balance');
  return microdollarsToCents(microdollars);
}

/** Public view of a sealed DBA credential record (never exposes key, poll token, or credential). */
export function credentialRecordView(record, extra = {}) {
  if (!record) return { ...extra, state: 'none' };
  return {
    ...extra,
    state: record.state,
    ...record.settings,
    ...(record.state === 'pending' ? { approval_url: record.approval_url, approval_expires_at: record.enrollment_expires } : {}),
    ...(record.cid ? { credential: { id: record.cid, expires_at: record.exp * 1000 } } : {}),
    ...(record.last_error ? { last_error: record.last_error } : {}),
    updated_at: record.updated_at
  };
}

/** Build a new pending enrollment record for storage in UserProfile. */
export function pendingCredentialRecord({ settings, dbaAccount, jkt, sealed, enrollment, now }) {
  return {
    state: 'pending', settings, dba_account: dbaAccount, jkt, sealed,
    approval_url: enrollment.approval_url, enrollment_expires: enrollment.expires_at,
    cid: null, exp: null, status_uri: null, status_idx: null, created_at: now, updated_at: now
  };
}

/** Build an activated credential record after enrollment or renewal succeeds. */
export function activatedCredentialRecord(record, sealed, payload) {
  const s = payload.status.status_list;
  return {
    ...record, state: 'active', sealed, approval_url: null, enrollment_expires: null,
    cid: payload.cid, exp: payload.exp, status_uri: s.uri, status_idx: s.idx,
    last_error: null, updated_at: Date.now()
  };
}

/** Read at most `maxBytes` from a fetch Response body stream, throwing StepError if exceeded. */
export async function readBoundedBytes(response, maxBytes, errorMessage) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const parts = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new StepError(502, 'dba_response', errorMessage);
      parts.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const all = new Uint8Array(size); let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return all;
}

async function bounded(response) {
  const bytes = await readBoundedBytes(response, JSON_LIMIT, 'devicebasedauth.org returned an oversized answer');
  return bytes.byteLength ? dec.decode(bytes) : '';
}

async function issuerCall(env, url, init = {}) {
  const target = new URL(url);
  if (target.origin !== issuer(env) || target.username || target.password || target.hash) throw new StepError(502, 'dba_response', 'Credential requests must stay on devicebasedauth.org');
  let response;
  try { response = await globalThis.fetch(target.href, { ...init, redirect: 'manual', signal: AbortSignal.timeout(5000) }); }
  catch { throw new StepError(502, 'dba_unavailable', 'devicebasedauth.org could not be reached; try again shortly'); }
  let data = {};
  try { const parsed = JSON.parse(await bounded(response)); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) data = parsed; } catch (e) { if (e instanceof StepError) throw e; }
  return { response, data };
}

/** Start the enrollment; only the public signed request leaves HashBin. */
export async function startEnrollment(env, request) {
  const origin = issuer(env);
  const { response, data } = await issuerCall(env, `${origin}/api/v1/enrollments`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ request }) });
  if (!response.ok) throw new StepError(502, 'dba_refused', `devicebasedauth.org refused the enrollment (${data.code ?? response.status})`);
  let approval, poll;
  try { approval = new URL(String(data.approval_url)); poll = new URL(String(data.poll_url)); } catch { /* refused below */ }
  const id = String(data.enrollment_id ?? '');
  if (!/^enr_[A-Za-z0-9_-]{8,100}$/.test(id) || approval?.origin !== origin || approval.pathname !== '/approve.html' || !approval.hash.startsWith('#enr_') || approval.href.length > 16384
    || poll?.origin !== origin || poll.pathname !== `/api/v1/enrollments/${id}` || !poll.searchParams.get('poll_token') || poll.href.length > 4096
    || !Number.isInteger(data.expires_in) || data.expires_in <= 0 || data.expires_in > 3600) throw new StepError(502, 'dba_response', 'devicebasedauth.org returned an invalid enrollment');
  return { id, approval_url: approval.href, poll_url: poll.href, expires_at: Date.now() + data.expires_in * 1000 };
}

/** Poll once, on an explicit finish (never a background loop). */
export async function pollEnrollment(env, pollUrl) {
  const { response, data } = await issuerCall(env, pollUrl);
  if (!response.ok || !['pending', 'denied', 'expired', 'approved'].includes(data.status)) throw new StepError(502, 'dba_response', 'devicebasedauth.org returned an invalid enrollment status');
  if (data.status === 'approved' && (typeof data.credential !== 'string' || data.credential.length > 16384)) throw new StepError(502, 'dba_response', 'devicebasedauth.org returned an invalid credential');
  return data.status === 'approved' ? { status: 'approved', credential: data.credential } : { status: data.status };
}

const verifiers = new Map();
function verifier(env, audience = BROKER_AUDIENCE) {
  const key = `${issuer(env)} ${audience}`;
  if (!verifiers.has(key)) verifiers.set(key, createVerifier({ issuer: issuer(env), audience, fetch: (...args) => globalThis.fetch(...args), ...(env.STEPS_STATUS_TTL !== undefined ? { statusTtl: Number(env.STEPS_STATUS_TTL) } : {}) }));
  return verifiers.get(key);
}

/** Forget cached verifiers (tests only). */
export function resetStepKeys() { verifiers.clear(); }

/**
 * Verify an issued or renewed credential: the issuer's signature and status, then that it is
 * this key, the user's DBA account, and no more than what was asked.
 */
export function verifyCredential(env, credential, expected, previous = null) {
  const narrow = g => Array.isArray(g.actions) && g.actions.length > 0 && g.actions.every(a => a === MODELS_ACTION) && Array.isArray(g.resources) && g.resources.length > 0
    && g.resources.every(r => r === expected.access.resource) && typeof g.limits?.spend_usd_per_month === 'number' && g.limits.spend_usd_per_month >= 0 && g.limits.spend_usd_per_month <= expected.access.budget_usd_per_month;
  return verifyIssued(env, credential, { audience: BROKER_AUDIENCE, jkt: expected.jkt, dbaAccount: expected.dbaAccount, lifetimeSeconds: expected.access.lifetime_seconds, grantOk: narrow, what: 'these publish steps' }, previous);
}

/**
 * Verify an issued or renewed credential for `audience`: the issuer's signature and status, then
 * that it is this key, the user's DBA account, one audience, every grant passing `grantOk` (no more
 * than was asked), and the lifetime asked; a renewal keeps its cid and does not end sooner.
 */
export async function verifyIssued(env, credential, { audience, jkt, dbaAccount, lifetimeSeconds, grantOk, what }, previous = null) {
  let payload;
  try { decodeJws(credential, 16384); payload = (await verifier(env, audience).verify(credential)).payload; }
  catch (e) {
    if (['jwks_unavailable', 'status_unavailable'].includes(e.code)) throw new StepError(503, 'dba_unavailable', 'The credential could not be checked; try again shortly');
    throw new StepError(403, 'invalid_credential', `devicebasedauth.org returned a credential HashBin cannot use (${e.code ?? 'invalid'})`);
  }
  const ok = payload.acct === dbaAccount && payload.cnf?.jkt === jkt && payload.svc === undefined
    && Array.isArray(payload.aud) && payload.aud.length === 1 && payload.aud[0] === audience && Array.isArray(payload.grants) && payload.grants.length > 0 && payload.grants.every(grantOk)
    && payload.exp > Date.now() / 1000 && payload.exp - payload.iat <= lifetimeSeconds + 60 && (!previous || (payload.cid === previous.cid && payload.exp >= previous.exp));
  if (!ok) throw new StepError(403, 'invalid_credential', `The approved credential does not match ${what}; set them up again`);
  return payload;
}

export const credentialRevoked = (env, uri, idx) => verifier(env).isRevoked({ status: { status_list: { uri, idx } } });

/** One request to devicebasedauth.org with the credential and a DPoP proof; one nonce retry. */
export async function signedFetch(env, secret, method, url, body, timeoutMs = 25000, contentType = 'application/json') {
  if (!secret.credential) throw new StepError(409, 'steps_not_active', 'Publish steps have no approved credential');
  if (new URL(url).origin !== issuer(env)) throw new StepError(500, 'steps_state', 'Signed requests go only to devicebasedauth.org');
  const { privateKey, publicJwk: jwk } = await keys(secret);
  const signal = AbortSignal.timeout(timeoutMs);
  let nonce;
  for (let proofs = 1; ; proofs++) {
    const proof = await createProof({ privateKey, publicJwk: jwk, method, url, credential: secret.credential, ...(nonce ? { nonce } : {}) });
    let response;
    try {
      response = await globalThis.fetch(url, { method, headers: { authorization: `DBA ${secret.credential}`, dpop: proof, ...(body !== undefined ? { 'content-type': contentType } : {}) }, ...(body !== undefined ? { body } : {}), redirect: 'manual', signal });
    } catch { throw new StepError(502, 'dba_unavailable', 'devicebasedauth.org could not be reached or did not answer in time'); }
    const challenge = response.headers.get('dpop-nonce');
    if (response.status === 401 && challenge && challenge.length <= 2048 && proofs === 1) { await response.body?.cancel(); nonce = challenge; continue; }
    return response;
  }
}

/** Renew once; a 4xx means the user must approve again. */
export async function renewCredential(env, secret, cid) {
  try {
    const response = await signedFetch(env, secret, 'POST', `${issuer(env)}/api/v1/credentials/${encodeURIComponent(cid)}/renew`, '{}', 5000);
    let data = {};
    try { data = JSON.parse(await bounded(response)); } catch { /* below */ }
    if (response.status >= 400 && response.status < 500) return { status: 'refused' };
    if (!response.ok || typeof data.credential !== 'string' || data.credential.length > 16384) return { status: 'failed' };
    return { status: 'renewed', credential: data.credential };
  } catch { return { status: 'failed' }; }
}

/** Revoke only this credential; best effort. */
export async function revokeCredential(env, secret) {
  try {
    const response = await signedFetch(env, secret, 'POST', `${issuer(env)}/api/v1/self/revoke`, undefined, 5000);
    await response.body?.cancel();
    return response.ok;
  } catch { return false; }
}
