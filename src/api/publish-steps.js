/**
 * Publish-time steps through devicebasedauth.org (DBA STATUS B17 VX10; src/services/publish-steps.js).
 *
 *   GET    /api/steps                 the account's step settings and credential state
 *   PUT    /api/steps                 set up (returns the DBA approval link) or change them
 *   POST   /api/steps/finish          after approving on devicebasedauth.org
 *   DELETE /api/steps                 stop them and revoke the credential
 *   POST   /api/content/:cid/steps    run steps on content you published; 1 cent per step
 *   GET    /api/content/:cid/notes    the publisher's public notes (summary, alt text, …)
 *
 * The credential renews itself when steps run in its last week; one left unused past its
 * lifetime needs approving again.
 */
import { authenticate } from '../auth/middleware.js';
import { spenderOf } from '../auth/scopes.js';
import { dbaIssuer } from '../auth/dba.js';
import { extractInlineContent, isInlineContent } from '../utils/hash256t.js';
import { FAMILIES, SETUP_PRICE_MICRODOLLARS, STEP_PRICE_MICRODOLLARS, accessOf, answerText, stepFits, stepNote, stepRequest, validateStepSettings } from '../services/publish-steps.js';
import { StepError, credentialRevoked, enrollmentRequest, newIdentity, pollEnrollment, renewCredential, requireStepKeys, revokeCredential, seal, signedFetch, startEnrollment, unseal, verifyCredential } from '../services/step-keys.js';
import { contentStore } from '../providers/storage/index.js';
import { microdollarsToCents } from '../utils/money.js';

const RENEW_WITHIN_S = 7 * 86400;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const profile = (env, userId) => env.USER_PROFILES.get(env.USER_PROFILES.idFromName(userId));
const call = async (env, userId, path, method = 'GET', body) => (await profile(env, userId).fetch(new Request(`https://internal${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }))).json();
export const getConfig = async (env, userId) => (await call(env, userId, '/steps/config')).config;
const putConfig = (env, userId, record) => call(env, userId, '/steps/config', 'PUT', record);
const sameAccess = (a, b) => JSON.stringify(accessOf(a)) === JSON.stringify(accessOf(b));

/** Turn StepErrors into JSON answers. */
const guarded = handler => async (...args) => {
  try { return await handler(...args); }
  catch (e) { if (e instanceof StepError) return json({ error: e.code, message: e.message, ...e.extra }, e.status); throw e; }
};

/** Charge `microdollars` (a generated price, src/pricing/); returns the charge in cents. */
async function charge(env, auth, microdollars, requestId) {
  const response = await profile(env, auth.user.userId).fetch(new Request('https://internal/balance/debit', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ amount_microdollars: microdollars, request_id: requestId, request_created_at: Date.now(), spender: spenderOf(auth) }) }));
  if (!response.ok) { const error = await response.json().catch(() => ({})); throw new StepError(response.status, error.error || 'payment_failed', error.message || 'Could not charge the balance'); }
  return microdollarsToCents(microdollars);
}

/** The public view: never the key, the poll token or the credential. */
function view(record) {
  if (!record) return { state: 'none' };
  return { state: record.state, ...record.settings, ...(record.state === 'pending' ? { approval_url: record.approval_url, approval_expires_at: record.enrollment_expires } : {}),
    ...(record.cid ? { credential: { id: record.cid, expires_at: record.exp * 1000 } } : {}), ...(record.last_error ? { last_error: record.last_error } : {}), updated_at: record.updated_at };
}

async function activate(env, userId, record, credential, payload) {
  const secret = await unseal(env, userId, record.sealed);
  const s = payload.status.status_list;
  const next = { ...record, state: 'active', sealed: await seal(env, userId, { private_jwk: secret.private_jwk, credential }), approval_url: null, enrollment_expires: null,
    cid: payload.cid, exp: payload.exp, status_uri: s.uri, status_idx: s.idx, last_error: null, updated_at: Date.now() };
  await putConfig(env, userId, next);
  return next;
}

export const handleGetSteps = guarded(async (request, env) => {
  const auth = await authenticate(request, env);
  return json(view(await getConfig(env, auth.user.userId)));
});

export const handlePutSteps = guarded(async (request, env) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  requireStepKeys(env);
  const settings = validateStepSettings(await request.json().catch(() => null));
  const link = (await call(env, userId, '/dba/link')).link;
  if (!link?.account) throw new StepError(409, 'dba_not_linked', 'Link this account to devicebasedauth.org first: publish steps run on your own devicebasedauth.org account');
  const existing = await getConfig(env, userId);
  const now = Date.now();
  const cost = await charge(env, auth, SETUP_PRICE_MICRODOLLARS, `steps-setup:${crypto.randomUUID()}`);
  if (existing?.state === 'active' && existing.dba_account === link.account && sameAccess(existing.settings, settings)) {
    const next = { ...existing, settings, updated_at: now };
    await putConfig(env, userId, next);
    return json({ ...view(next), cost_cents: cost });
  }
  const { jkt, secret } = await newIdentity();
  const enrollment = await startEnrollment(env, await enrollmentRequest(secret, accessOf(settings), link.account));
  if (existing?.cid) await unseal(env, userId, existing.sealed).then(s => revokeCredential(env, s)).catch(() => false);
  const record = { state: 'pending', settings, dba_account: link.account, jkt, sealed: await seal(env, userId, { ...secret, poll_url: enrollment.poll_url }),
    approval_url: enrollment.approval_url, enrollment_expires: enrollment.expires_at, cid: null, exp: null, status_uri: null, status_idx: null, created_at: now, updated_at: now };
  await putConfig(env, userId, record);
  return json({ ...view(record), cost_cents: cost, next: 'Approve on devicebasedauth.org (approval_url), then POST /api/steps/finish' }, 202);
});

export const handleFinishSteps = guarded(async (request, env) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  const record = await getConfig(env, userId);
  if (!record) throw new StepError(404, 'steps_not_found', 'Publish steps are not set up');
  if (record.state !== 'pending') return json({ ...view(record), cost_cents: 0 });
  const cost = await charge(env, auth, SETUP_PRICE_MICRODOLLARS, `steps-finish:${crypto.randomUUID()}`);
  const secret = await unseal(env, userId, record.sealed);
  const polled = await pollEnrollment(env, secret.poll_url);
  if (polled.status === 'pending') return json({ ...view(record), cost_cents: cost });
  if (polled.status !== 'approved') {
    const next = { ...record, state: polled.status, updated_at: Date.now() };
    await putConfig(env, userId, next);
    return json({ ...view(next), cost_cents: cost });
  }
  const payload = await verifyCredential(env, polled.credential, { jkt: record.jkt, dbaAccount: record.dba_account, access: accessOf(record.settings) });
  return json({ ...view(await activate(env, userId, record, polled.credential, payload)), cost_cents: cost });
});

export const handleDeleteSteps = guarded(async (request, env) => {
  const auth = await authenticate(request, env);
  const { config } = await call(env, auth.user.userId, '/steps/config', 'DELETE');
  if (!config) throw new StepError(404, 'steps_not_found', 'Publish steps are not set up');
  if (config.cid) await unseal(env, auth.user.userId, config.sealed).then(s => revokeCredential(env, s)).catch(() => false);
  return json({ deleted: true });
});

/** An active credential, renewed inside its last week; null with the reason when unusable. */
export async function usable(env, userId, record) {
  if (record?.state !== 'active') return { reason: 'steps_not_active' };
  const now = Math.floor(Date.now() / 1000);
  const stop = async (state, error) => { await putConfig(env, userId, { ...record, state, last_error: error, updated_at: Date.now() }); return { reason: state === 'revoked' ? 'credential_revoked' : 'credential_expired' }; };
  if (record.exp <= now) return stop('expired', 'The credential ended; set publish steps up again');
  if (await credentialRevoked(env, record.status_uri, record.status_idx)) return stop('revoked', 'The credential was revoked on devicebasedauth.org');
  let secret = await unseal(env, userId, record.sealed);
  if (record.exp - now < RENEW_WITHIN_S) {
    const renewed = await renewCredential(env, secret, record.cid);
    if (renewed.status === 'renewed') {
      try {
        const payload = await verifyCredential(env, renewed.credential, { jkt: record.jkt, dbaAccount: record.dba_account, access: accessOf(record.settings) }, { cid: record.cid, exp: record.exp });
        record = await activate(env, userId, record, renewed.credential, payload);
        secret = await unseal(env, userId, record.sealed);
      } catch { /* keep the current credential until it ends */ }
    }
  }
  return { record, secret };
}

export async function contentBytes(env, cid) {
  if (isInlineContent(cid)) return extractInlineContent(cid);
  const object = await contentStore(env).get(cid);
  if (!object) throw new StepError(404, 'content_not_found', 'The content is not stored');
  return new Uint8Array(await object.arrayBuffer());
}

export const handleRunSteps = guarded(async (request, env, cid) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  const body = await request.json().catch(() => ({}));
  const metadataResponse = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid)).fetch(new Request('http://internal/content'));
  if (!metadataResponse.ok) throw new StepError(404, 'content_not_found', 'No such content');
  const metadata = await metadataResponse.json();
  if (metadata.uploader_id !== userId) throw new StepError(403, 'not_publisher', 'Only the content’s publisher can run publish steps on it');
  const found = await usable(env, userId, await getConfig(env, userId));
  if (!found.record) throw new StepError(409, found.reason, 'Publish steps are not active: set them up and approve them on devicebasedauth.org (PUT /api/steps)');
  const settings = found.record.settings;
  const steps = body.steps ?? settings.steps;
  if (!Array.isArray(steps) || !steps.length || !steps.every(s => settings.steps.includes(s)) || new Set(steps).size !== steps.length) throw new StepError(400, 'invalid_steps', `steps must be some of your configured steps: ${settings.steps.join(', ')}`);
  const contentType = String(metadata.content_type || 'application/octet-stream').split(';')[0].toLowerCase();
  const size = metadata.size_bytes ?? 0;
  for (const kind of steps) { const why = stepFits(kind, contentType, size); if (why) throw new StepError(400, 'step_not_applicable', why, { step: kind }); }
  return json(await runSteps(env, auth, cid, found, { steps, contentType, isPublic: body.public !== false }));
});

/**
 * Run `steps` on content through the broker with the account's step credential, charging 1¢ each
 * first (a failed step is still charged: HashBin did the work), and keep the notes.
 */
async function runSteps(env, auth, cid, { record, secret }, { steps, contentType, isPublic, auto = false }) {
  const userId = auth.user.userId;
  const settings = record.settings;
  const cost = await charge(env, auth, STEP_PRICE_MICRODOLLARS * steps.length, `steps-run:${cid}:${crypto.randomUUID()}`);
  const bytes = await contentBytes(env, cid);
  const previous = (await call(env, userId, `/steps/notes/${encodeURIComponent(cid)}`)).note;
  const notes = { ...(previous?.notes || {}) }; const results = {};
  let dbaCost = 0;
  for (const kind of steps) {
    let response; let answer = null;
    try {
      response = await signedFetch(env, secret, 'POST', `${dbaIssuer(env)}${FAMILIES[settings.provider].path}`, JSON.stringify(stepRequest(settings, kind, { bytes, contentType })));
      answer = await response.json().catch(() => null);
    } catch { results[kind] = { ok: false, reason: 'broker_unavailable' }; continue; }
    dbaCost += Number(response.headers.get('dba-cost-microdollars') || 0) || 0;
    if (!response.ok) { results[kind] = { ok: false, reason: typeof answer?.code === 'string' ? answer.code.slice(0, 64) : `broker_${response.status}` }; continue; }
    const out = answerText(settings.provider, answer);
    if (out.refused || out.cut) { results[kind] = { ok: false, reason: out.refused ? 'refused' : 'cut_off' }; continue; }
    let value = null;
    try { value = JSON.parse(out.text); } catch { /* below */ }
    const note = stepNote(kind, value, settings);
    if (!note) { results[kind] = { ok: false, reason: 'unusable_answer' }; continue; }
    notes[kind] = note; results[kind] = { ok: true };
  }
  const saved = { cid, notes, public: isPublic, provider: settings.provider, model: settings.model, updated_at: Date.now(), ...(auto ? { auto: true, results } : {}) };
  if (Object.keys(notes).length || auto) await call(env, userId, `/steps/notes/${encodeURIComponent(cid)}`, 'PUT', saved);
  return { ...saved, results, cost_cents: cost, dba_cost_microdollars: dbaCost };
}

/**
 * After a new upload: when the account set `auto`, run its configured steps that fit the content
 * (none fitting costs nothing). The account pays, not the app or credential that uploaded, since
 * the account chose the steps. Returns the run, or { skipped } with why.
 */
export async function runAutoSteps(env, userId, cid, metadata) {
  const config = await getConfig(env, userId);
  if (config?.state !== 'active' || !config.settings?.auto) return { skipped: 'auto_off' };
  const contentType = String(metadata.content_type || 'application/octet-stream').split(';')[0].toLowerCase();
  const steps = config.settings.steps.filter(kind => !stepFits(kind, contentType, metadata.size_bytes ?? 0));
  if (!steps.length) return { skipped: 'no_step_fits' };
  const found = await usable(env, userId, config);
  if (!found.record) return { skipped: found.reason };
  try {
    return await runSteps(env, { user: { userId, authMethod: 'session' } }, cid, found, { steps, contentType, isPublic: config.settings.auto === 'public', auto: true });
  } catch (error) {
    if (error instanceof StepError) return { skipped: error.code };
    throw error;
  }
}

export async function handleGetNotes(request, env, cid) {
  const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid)).fetch(new Request('http://internal/content'));
  if (!response.ok) return json({ error: 'content_not_found' }, 404);
  const { uploader_id: uploader } = await response.json();
  const note = uploader ? (await call(env, uploader, `/steps/notes/${encodeURIComponent(cid)}`)).note : null;
  if (!note?.public) return json({ cid, notes: {} });
  // Written by a model the publisher chose; shown as theirs, not HashBin's.
  return json({ cid, notes: note.notes, written_by: { provider: note.provider, model: note.model, chosen_by: 'publisher' }, updated_at: note.updated_at });
}
