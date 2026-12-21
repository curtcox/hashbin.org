/**
 * Import sources (devicebasedauth.org STATUS B17 VX12; its B12 GH5, B15 MS13, B16 GO12): HashBin
 * imports a file from the publisher's GitHub repository, OneDrive/SharePoint drive or Google Drive
 * through devicebasedauth.org, which reads one fixed version with the publisher's grant and signs
 * where the bytes came from (`asserted_by: "proxy"`). HashBin stores the bytes as an ordinary
 * upload and keeps the statement on the content (src/api/content-provenance.js).
 *
 *   GET    /api/imports                    the account's import sources and credential states
 *   PUT    /api/imports/:vendor            set one up (returns the DBA approval link); 1 cent
 *   POST   /api/imports/:vendor/finish     after approving on devicebasedauth.org; 1 cent
 *   DELETE /api/imports/:vendor            stop it and revoke the credential
 *   POST   /api/imports/:vendor/run        import one file: 1 cent plus the usual upload price
 *
 * Each source has its own DBA credential (P-256 key sealed in the profile with
 * STEPS_KEYS_SECRET, as publish steps), for the vendor's audience and one read action on the
 * resources the publisher chose. DBA charges its import fee to the publisher's DBA balance.
 */
import { authenticate } from '../auth/middleware.js';
import { spenderOf } from '../auth/scopes.js';
import { DBA_AUDIENCE, dbaIssuer } from '../auth/dba.js';
import { handleUploadContent } from './content-upload.js';
import { ProvenanceError, keepStatement, statementView } from './content-provenance.js';
import { StepError, credentialRequest, credentialRevoked, newIdentity, pollEnrollment, renewCredential, requireStepKeys, revokeCredential, seal, signedFetch, startEnrollment, unseal, verifyIssued } from '../services/step-keys.js';
import { PRICE_MICRODOLLARS } from '../pricing/skus.js';
import { microdollarsToCents } from '../utils/money.js';
import { jsonNoStore as json } from './conventions.js';
import { userProfile } from '../durable-objects/clients/user-profile.js';

// Generated prices in µ$ (src/pricing/skus.js, docs/business/prices.md).
export const IMPORT_PRICE_MICRODOLLARS = PRICE_MICRODOLLARS.import_run;
export const SETUP_PRICE_MICRODOLLARS = PRICE_MICRODOLLARS.import_setup;
const PURPOSE = 'hashbin import sources v1';
const RENEW_WITHIN_S = 7 * 86400;
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

/** What each vendor's credential may do: one read action, on resources of these shapes. */
export const IMPORT_VENDORS = Object.freeze({
  github: { audience: 'github.com', action: 'github:contents:read', resource: /^(?:repo:\d{1,20}|path:[^\s\0]{1,255}|ref:[^\s\0]{1,200})$/, required: 'repo:', example: 'repo:<repository id>' },
  microsoft: { audience: 'graph.microsoft.com', action: 'ms:files:read', resource: /^drive:[A-Za-z0-9!._-]{1,200}(?:\/path:[^\s\0]{1,255})?$/, required: 'drive:', example: 'drive:<drive id>' },
  google: { audience: 'googleapis.com', action: 'google:drive:read', resource: /^file:[A-Za-z0-9_-]{10,200}$/, required: 'file:', example: 'file:<file id>' }
});

export const call = async (env, userId, path, method = 'GET', body) => {
  const p = userProfile(env, userId);
  let response;
  if (path.startsWith('/imports/')) response = await p.imports(path.slice('/imports/'.length), { method, body });
  else if (path === '/aliases') response = await p.listAliases();
  else if (path.startsWith('/aliases/')) response = await p.personalAlias(path, { method, body });
  else if (path.startsWith('/dba/')) response = await p.dba(path.slice('/dba/'.length), { method, body });
  else throw new Error(`Unsupported UserProfile path: ${path}`);
  return response.json();
};
export const getConfig = async (env, userId, vendor) => (await call(env, userId, `/imports/config/${vendor}`)).config;
const putConfig = (env, userId, vendor, record) => call(env, userId, `/imports/config/${vendor}`, 'PUT', record);
export const guarded = handler => async (...args) => {
  try { return await handler(...args); }
  catch (e) { if (e instanceof StepError || e instanceof ProvenanceError) return json({ error: e.code, message: e.message, ...(e.extra || {}) }, e.status); throw e; }
};

export function vendorOf(name) {
  const vendor = IMPORT_VENDORS[name];
  if (!vendor || !Object.hasOwn(IMPORT_VENDORS, name)) throw new StepError(404, 'unknown_vendor', 'Imports come from github, microsoft or google');
  return vendor;
}

/**
 * Sources outside the vendor's resources, chosen with a flag: Gists (GitHub, read with the
 * account's GitHub user token) and photos picked in a Photos Picker session (Google). Their grant
 * names no resources.
 */
const EXTRAS = Object.freeze({ github: { flag: 'gists', action: 'github:gists:read' }, google: { flag: 'photos', action: 'google:photos:read' } });
const FLAGS = ['gists', 'photos'];

/**
 * Publish back (src/api/publish-back.js): the write actions a source may also hold, on `publish`
 * resources of these shapes.
 */
export const PUBLISH_BACK = Object.freeze({
  github: { actions: ['github:statuses:write', 'github:deployments:write'], resource: /^(?:repo:\d{1,20}|environment:[A-Za-z0-9._ -]{1,255})$/, required: 'repo:', example: 'repo:<repository id>' },
  microsoft: { actions: ['ms:files:write'], resource: /^drive:[A-Za-z0-9!._-]{1,200}(?:\/path:[^\s\0]{1,255})?$/, required: 'drive:', example: 'drive:<drive id>' },
  google: { actions: ['google:drive:write'], resource: /^(?:file:[A-Za-z0-9_-]{10,200}|folder:[A-Za-z0-9_-]{10,200})$/, required: '', example: 'file:<file id> or folder:<folder id>' }
});

/** { resources, gists?, photos?, lifetime_days? } → settings, or a 400. */
export function validateImportSettings(vendor, body) {
  const v = vendorOf(vendor);
  const extra = EXTRAS[vendor];
  const resources = body?.resources ?? [];
  for (const flag of FLAGS) {
    const on = body?.[flag] ?? false;
    if (typeof on !== 'boolean' || (on && extra?.flag !== flag)) throw new StepError(400, `invalid_${flag}`, `${flag} is true or false, and only for ${flag === 'gists' ? 'github' : 'google'}`);
  }
  const chosen = extra && body?.[extra.flag] === true;
  const publish = body?.publish ?? [];
  const p = PUBLISH_BACK[vendor];
  if (!Array.isArray(publish) || publish.length > 20 || !publish.every(r => typeof r === 'string' && p.resource.test(r)) || new Set(publish).size !== publish.length || (publish.length && !publish.some(r => r.startsWith(p.required)))) {
    throw new StepError(400, 'invalid_publish', `publish must be up to 20 distinct ${vendor} resources to publish back to, at least one ${p.example}`);
  }
  const none = (chosen || publish.length > 0) && Array.isArray(resources) && resources.length === 0;
  if (!none && (!Array.isArray(resources) || !resources.length || resources.length > 20 || !resources.every(r => typeof r === 'string' && v.resource.test(r)) || new Set(resources).size !== resources.length || !resources.some(r => r.startsWith(v.required)))) {
    throw new StepError(400, 'invalid_resources', `resources must be 1–20 distinct ${vendor} resources, at least one ${v.example}${extra ? ` (or none with ${extra.flag}: true` : ' (or none'} or with publish)`);
  }
  const days = body.lifetime_days ?? 30;
  if (!Number.isInteger(days) || days < 1 || days > 30) throw new StepError(400, 'invalid_lifetime', 'lifetime_days must be 1–30');
  return { resources: [...resources].sort(), ...(chosen ? { [extra.flag]: true } : {}), ...(publish.length ? { publish: [...publish].sort() } : {}), lifetime_days: days };
}

const extraOf = (vendor, settings) => (EXTRAS[vendor] && settings[EXTRAS[vendor].flag] === true ? EXTRAS[vendor] : null);

const grantsFor = (vendor, settings) => [
  ...(settings.resources.length ? [{ actions: [IMPORT_VENDORS[vendor].action], resources: settings.resources }] : []),
  ...(extraOf(vendor, settings) ? [{ actions: [extraOf(vendor, settings).action], resources: ['*'] }] : []),
  ...(settings.publish?.length ? [{ actions: [...PUBLISH_BACK[vendor].actions], resources: settings.publish }] : [])
];

function expected(vendor, record) {
  const v = IMPORT_VENDORS[vendor];
  const asked = new Set(record.settings.resources);
  const extra = extraOf(vendor, record.settings);
  const publish = new Set(record.settings.publish ?? []);
  const writes = new Set(PUBLISH_BACK[vendor].actions);
  return { audience: v.audience, jkt: record.jkt, dbaAccount: record.dba_account, lifetimeSeconds: record.settings.lifetime_days * 86400, what: 'this import source',
    grantOk: g => Array.isArray(g.actions) && g.actions.length > 0 && Array.isArray(g.resources) && g.resources.length > 0 &&
      ((g.actions.every(a => a === v.action) && g.resources.every(r => asked.has(r))) || (extra !== null && g.actions.every(a => a === extra.action) && g.resources.every(r => r === '*'))
        || (publish.size > 0 && g.actions.every(a => writes.has(a)) && g.resources.every(r => publish.has(r)))) };
}

/**
 * Charge `microdollars` (a generated price, src/pricing/) to the caller's balance.
 * @returns {Promise<number>} what was charged, in cents (a fraction of a cent for most prices)
 */
export async function charge(env, auth, microdollars, requestId) {
  const response = await userProfile(env, auth.user.userId).debitBalance({
    amount_microdollars: microdollars, request_id: requestId, request_created_at: Date.now(), spender: spenderOf(auth)
  });
  if (!response.ok) { const error = await response.json().catch(() => ({})); throw new StepError(response.status, error.error || 'payment_failed', error.message || 'Could not charge the balance'); }
  return microdollarsToCents(microdollars);
}

/** The public view: never the key, the poll token or the credential. */
function view(vendor, record) {
  if (!record) return { vendor, state: 'none' };
  return { vendor, state: record.state, ...record.settings, ...(record.state === 'pending' ? { approval_url: record.approval_url, approval_expires_at: record.enrollment_expires } : {}),
    ...(record.cid ? { credential: { id: record.cid, expires_at: record.exp * 1000 } } : {}), ...(record.last_error ? { last_error: record.last_error } : {}), updated_at: record.updated_at };
}

async function activate(env, userId, vendor, record, credential, payload) {
  const secret = await unseal(env, userId, record.sealed, PURPOSE);
  const s = payload.status.status_list;
  const next = { ...record, state: 'active', sealed: await seal(env, userId, { private_jwk: secret.private_jwk, credential }, PURPOSE), approval_url: null, enrollment_expires: null,
    cid: payload.cid, exp: payload.exp, status_uri: s.uri, status_idx: s.idx, last_error: null, updated_at: Date.now() };
  await putConfig(env, userId, vendor, next);
  return next;
}

export const handleGetImports = guarded(async (request, env) => {
  const auth = await authenticate(request, env);
  const { configs } = await call(env, auth.user.userId, '/imports/configs');
  return json({ sources: Object.keys(IMPORT_VENDORS).map(v => view(v, configs?.[v] ?? null)) });
});

export const handlePutImport = guarded(async (request, env, vendor) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  requireStepKeys(env);
  const settings = validateImportSettings(vendor, await request.json().catch(() => null));
  const link = (await call(env, userId, '/dba/link')).link;
  if (!link?.account) throw new StepError(409, 'dba_not_linked', 'Link this account to devicebasedauth.org first: imports read your files through your own devicebasedauth.org account');
  const existing = await getConfig(env, userId, vendor);
  const now = Date.now();
  const cost = await charge(env, auth, SETUP_PRICE_MICRODOLLARS, `imports-setup:${vendor}:${crypto.randomUUID()}`);
  if (existing?.state === 'active' && existing.dba_account === link.account && JSON.stringify(existing.settings) === JSON.stringify(settings)) return json({ ...view(vendor, existing), cost_cents: cost });
  const { jkt, secret } = await newIdentity();
  const request_ = await credentialRequest(secret, { aud: IMPORT_VENDORS[vendor].audience, grants: grantsFor(vendor, settings), lifetime_seconds: settings.lifetime_days * 86400, name: `hashbin.org imports (${vendor})` }, link.account);
  const enrollment = await startEnrollment(env, request_);
  if (existing?.cid) await unseal(env, userId, existing.sealed, PURPOSE).then(s => revokeCredential(env, s)).catch(() => false);
  const record = { state: 'pending', settings, dba_account: link.account, jkt, sealed: await seal(env, userId, { ...secret, poll_url: enrollment.poll_url }, PURPOSE),
    approval_url: enrollment.approval_url, enrollment_expires: enrollment.expires_at, cid: null, exp: null, status_uri: null, status_idx: null, created_at: now, updated_at: now };
  await putConfig(env, userId, vendor, record);
  return json({ ...view(vendor, record), cost_cents: cost, next: `Approve on devicebasedauth.org (approval_url), then POST /api/imports/${vendor}/finish` }, 202);
});

export const handleFinishImport = guarded(async (request, env, vendor) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  vendorOf(vendor);
  const record = await getConfig(env, userId, vendor);
  if (!record) throw new StepError(404, 'import_not_found', `No ${vendor} import source is set up`);
  if (record.state !== 'pending') return json({ ...view(vendor, record), cost_cents: 0 });
  const cost = await charge(env, auth, SETUP_PRICE_MICRODOLLARS, `imports-finish:${vendor}:${crypto.randomUUID()}`);
  const polled = await pollEnrollment(env, (await unseal(env, userId, record.sealed, PURPOSE)).poll_url);
  if (polled.status === 'pending') return json({ ...view(vendor, record), cost_cents: cost });
  if (polled.status !== 'approved') {
    const next = { ...record, state: polled.status, updated_at: Date.now() };
    await putConfig(env, userId, vendor, next);
    return json({ ...view(vendor, next), cost_cents: cost });
  }
  const payload = await verifyIssued(env, polled.credential, expected(vendor, record));
  return json({ ...view(vendor, await activate(env, userId, vendor, record, polled.credential, payload)), cost_cents: cost });
});

export const handleDeleteImport = guarded(async (request, env, vendor) => {
  const auth = await authenticate(request, env);
  vendorOf(vendor);
  const { config } = await call(env, auth.user.userId, `/imports/config/${vendor}`, 'DELETE');
  if (!config) throw new StepError(404, 'import_not_found', `No ${vendor} import source is set up`);
  if (config.cid) await unseal(env, auth.user.userId, config.sealed, PURPOSE).then(s => revokeCredential(env, s)).catch(() => false);
  return json({ deleted: true });
});

/** An active credential, renewed inside its last week; null with the reason when unusable. */
export async function usable(env, userId, vendor, record) {
  if (record?.state !== 'active') return { reason: 'import_not_active' };
  const now = Math.floor(Date.now() / 1000);
  const stop = async (state, error) => { await putConfig(env, userId, vendor, { ...record, state, last_error: error, updated_at: Date.now() }); return { reason: state === 'revoked' ? 'credential_revoked' : 'credential_expired' }; };
  if (record.exp <= now) return stop('expired', 'The credential ended; set the import source up again');
  if (await credentialRevoked(env, record.status_uri, record.status_idx)) return stop('revoked', 'The credential was revoked on devicebasedauth.org');
  let secret = await unseal(env, userId, record.sealed, PURPOSE);
  if (record.exp - now < RENEW_WITHIN_S) {
    const renewed = await renewCredential(env, secret, record.cid);
    if (renewed.status === 'renewed') {
      try {
        const payload = await verifyIssued(env, renewed.credential, expected(vendor, record), { cid: record.cid, exp: record.exp });
        record = await activate(env, userId, vendor, record, renewed.credential, payload);
        secret = await unseal(env, userId, record.sealed, PURPOSE);
      } catch { /* keep the current credential until it ends */ }
    }
  }
  return { record, secret };
}

async function readBounded(response) {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array(0);
  const parts = []; let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_IMPORT_BYTES) throw new StepError(502, 'dba_response', 'devicebasedauth.org returned more than an import may hold');
      parts.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  const all = new Uint8Array(size); let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return all;
}

/** Fetch one file through DBA's import; the answer's bytes and statement. */
export async function fetchImport(env, secret, vendor, source) {
  const response = await signedFetch(env, secret, 'POST', `${dbaIssuer(env)}/api/v1/${vendor}/import`, JSON.stringify({ site: DBA_AUDIENCE, source }));
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    const code = typeof error?.code === 'string' ? error.code.slice(0, 64) : `dba_${response.status}`;
    throw new StepError(response.status >= 500 ? 502 : response.status === 402 ? 402 : response.status === 409 ? 409 : 400, code, String(error?.error || error?.message || 'devicebasedauth.org refused the import').slice(0, 300));
  }
  const statement = response.headers.get('dba-provenance');
  if (!statement || statement.length > 8192) { await response.body?.cancel(); throw new StepError(502, 'dba_response', 'devicebasedauth.org did not sign where the file came from'); }
  return { bytes: await readBounded(response), statement, contentType: response.headers.get('content-type') || 'application/octet-stream', dbaCost: Number(response.headers.get('dba-cost-microdollars') || 0) || 0 };
}

/**
 * Import one file for `auth`'s user and keep DBA's statement on it: `{ body }` with the upload's
 * answer, or `{ response }` when the upload refused. Shared by /run and import syncs.
 */
export async function runImport(env, auth, vendor, source, retention, base, waitUntil, alias) {
  const userId = auth.user.userId;
  const found = await usable(env, userId, vendor, await getConfig(env, userId, vendor));
  if (!found.record) throw new StepError(409, found.reason, `The ${vendor} import source is not active: set it up and approve it on devicebasedauth.org (PUT /api/imports/${vendor})`);
  const fee = await charge(env, auth, IMPORT_PRICE_MICRODOLLARS, `imports-run:${vendor}:${crypto.randomUUID()}`);
  const got = await fetchImport(env, found.secret, vendor, source);
  if (!got.bytes.byteLength) throw new StepError(400, 'empty_file', 'The file is empty');
  // Stored as an ordinary upload by this caller, at the usual price.
  const uploadUrl = new URL(`/api/content?retention_months=${retention}`, base);
  const uploaded = await handleUploadContent(new Request(uploadUrl, { method: 'POST', headers: { 'content-type': got.contentType }, body: got.bytes }), env, { verifiedAuth: auth, waitUntil, alias });
  if (!uploaded.ok) return { response: uploaded };
  const upload = await uploaded.json();
  // The statement is part of the import: kept without the 1 cent an attach costs.
  const { entry } = await keepStatement(env, userId, found.record.dba_account, upload.cid, got.statement, async () => {});
  return { body: { ...upload, cost_cents: upload.cost_cents + fee, import_cost_cents: fee, provenance: statementView(entry), dba_cost_microdollars: got.dbaCost } };
}

export const handleRunImport = guarded(async (request, env, vendor) => {
  const auth = await authenticate(request, env);
  vendorOf(vendor);
  const body = await request.json().catch(() => null);
  if (!body?.source || typeof body.source !== 'object' || Array.isArray(body.source)) throw new StepError(400, 'invalid_source', 'Send { "source": { … } } naming the file (docs/imports.md)');
  const retention = body.retention_months ?? 1;
  if (!Number.isInteger(retention) || retention < 1 || retention > 120) throw new StepError(400, 'invalid_retention', 'retention_months must be 1–120');
  const ran = await runImport(env, auth, vendor, body.source, retention, request.url, request.waitUntil);
  return ran.response ?? json(ran.body, 201);
});
