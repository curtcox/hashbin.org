/**
 * Import syncs (devicebasedauth.org STATUS B17 VX12 "sync"): a file kept current under one of the
 * publisher's personal aliases. The publisher creates a sync here, then an event route on
 * devicebasedauth.org (`POST /api/v1/<vendor>/routes` with destination
 * `{ kind: "hashbin", sync_id }`). Each routed vendor event arrives as DBA's signed
 * `site-event+jwt`; HashBin re-imports the file through the account's import source
 * (src/api/imports.js) and points the alias at the new content.
 *
 *   GET    /api/imports/syncs              the account's syncs
 *   POST   /api/imports/:vendor/syncs      { source, alias, retention_months? }; 1 cent
 *   DELETE /api/imports/syncs/:id          stop one (the DBA route is the publisher's to delete)
 *   POST   /api/imports/sync/:id           PUBLIC: DBA's signed route event; each run costs what
 *                                          POST /api/imports/:vendor/run costs
 *
 * The event route is public, as DBA's revocation webhook is: anyone may post, but only DBA can
 * sign, and the event's `acct` must be the DBA account the sync was set up with. Answers DBA
 * should not retry are 2xx or 4xx; 5xx asks for its one retry.
 */
import { authenticate } from '../auth/middleware.js';
import { dbaVerifier, linkedUserId } from '../auth/dba.js';
import { normalizeAliasName } from '../utils/alias-names.js';
import { decodeJws, verifySiteEvent } from '../vendor/devicebasedauth/index.js';
import { StepError } from '../services/step-keys.js';
import { SETUP_PRICE_MICRODOLLARS, call, charge, getConfig, guarded, runImport, vendorOf } from './imports.js';

export const MAX_SYNCS = 20;
const SYNC_ID = /^syn_[a-z0-9]{16}$/;
const MAX_EVENT_BYTES = 4096;
const SHA = /^[0-9a-f]{40}$/;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function newSyncId() {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  return `syn_${[...crypto.getRandomValues(new Uint8Array(16))].map(b => alphabet[b % 36]).join('')}`;
}

const text = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !/[\s\0]/.test(v);

/** The source a sync re-imports: what /run takes, minus a fixed version (DBA checks the rest). */
export function validateSyncSource(vendor, source) {
  vendorOf(vendor);
  const bad = message => { throw new StepError(400, 'invalid_source', message); };
  if (!source || typeof source !== 'object' || Array.isArray(source)) bad('source must name the file');
  if (vendor === 'github') {
    if (source.asset !== undefined) {
      // A release sync: each published release's asset of this name.
      if (!/^\d{1,20}$/.test(source.repository_id ?? '') || typeof source.asset !== 'string' || !/^[^\0/\\]{1,255}$/.test(source.asset) || Object.keys(source).some(k => k !== 'repository_id' && k !== 'asset')) bad('A GitHub release sync needs repository_id and asset only');
      return { repository_id: source.repository_id, asset: source.asset };
    }
    if (!/^\d{1,20}$/.test(source.repository_id ?? '') || typeof source.path !== 'string' || !source.path || source.path.length > 255 || !text(source.ref, 200)) bad('A GitHub sync needs repository_id, path and ref (a branch or tag), or repository_id and a release asset');
    if (source.sha !== undefined) bad('A sync follows a ref; leave sha out');
    return { repository_id: source.repository_id, path: source.path, ref: source.ref };
  }
  if (vendor === 'microsoft') {
    if (!text(source.drive_id, 200) || !text(source.item_id, 200)) bad('A Microsoft sync needs drive_id and item_id');
    // One worksheet of an Excel workbook, read as CSV by devicebasedauth.org (which checks the name).
    const sheet = source.format !== undefined || source.worksheet !== undefined;
    if (sheet && (source.format !== 'csv' || typeof source.worksheet !== 'string' || !/^\P{Cc}{1,31}$/u.test(source.worksheet))) bad('An Excel worksheet is read with "format": "csv" and worksheet (its name)');
    return { drive_id: source.drive_id, item_id: source.item_id, ...(sheet ? { format: 'csv', worksheet: source.worksheet } : {}) };
  }
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(source.file_id ?? '') || (source.format !== undefined && !text(source.format, 20))) bad('A Google sync needs file_id (and format for Docs, Sheets and Slides)');
  return { file_id: source.file_id, ...(source.format ? { format: source.format } : {}) };
}

/**
 * What one routed event means for a sync: the source to import (at the pushed commit when GitHub
 * names it), or `{ skip }` when the event is about something else. Event data is untrusted.
 */
export function syncPlan(sync, data) {
  const d = data && typeof data === 'object' ? data : {};
  const src = sync.source;
  if (sync.vendor === 'github') {
    if (d.repository_id !== undefined && String(d.repository_id) !== src.repository_id) return { skip: 'other_repository' };
    if (src.asset !== undefined) {
      if (d.event !== 'release') return { skip: 'not_release' };
      if (!['published', 'released'].includes(d.action)) return { skip: 'other_action' };
      if (typeof d.tag_name !== 'string' || !/^(?!\/)[^\s\0~^:?*[\\]{1,120}$/.test(d.tag_name)) return { skip: 'no_tag' };
      return { source: { ...src, tag: d.tag_name } };
    }
    if (d.ref !== undefined) {
      const refs = src.ref.startsWith('refs/') ? [src.ref] : [src.ref, `refs/heads/${src.ref}`, `refs/tags/${src.ref}`];
      if (!refs.includes(d.ref)) return { skip: 'other_ref' };
    }
    if (d.sha === '0'.repeat(40)) return { skip: 'deleted' };
    return { source: typeof d.sha === 'string' && SHA.test(d.sha) ? { ...src, sha: d.sha } : src };
  }
  const item = d.item && typeof d.item === 'object' ? d.item : {};
  if (item.deleted || item.cancelled || ['deleted', 'not_exists', 'remove'].includes(d.event)) return { skip: 'deleted' };
  const wanted = sync.vendor === 'microsoft' ? src.item_id : src.file_id;
  if (item.id !== undefined && item.id !== wanted) return { skip: 'other_item' };
  return { source: src };
}

/** The public view of a sync: never the events it has seen. */
function view(sync) {
  const rest = { ...sync };
  delete rest.seen;
  return { ...rest, route_destination: { kind: 'hashbin', sync_id: sync.id } };
}

export const handleGetSyncs = guarded(async (request, env) => {
  const auth = await authenticate(request, env);
  return json({ syncs: (await call(env, auth.user.userId, '/imports/syncs')).syncs.map(view) });
});

export const handleCreateSync = guarded(async (request, env, vendor) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  const body = await request.json().catch(() => null);
  const source = validateSyncSource(vendor, body?.source);
  const alias = normalizeAliasName(typeof body?.alias === 'string' ? body.alias : '');
  if (!alias) throw new StepError(400, 'invalid_alias', 'alias must name one of your personal aliases');
  const retention = body.retention_months ?? 1;
  if (!Number.isInteger(retention) || retention < 1 || retention > 120) throw new StepError(400, 'invalid_retention', 'retention_months must be 1–120');
  const config = await getConfig(env, userId, vendor);
  if (config?.state !== 'active') throw new StepError(409, 'import_not_active', `Set up the ${vendor} import source first (PUT /api/imports/${vendor})`);
  const owned = (await call(env, userId, '/aliases')).personal ?? [];
  if (!owned.some(a => a.name === alias)) throw new StepError(404, 'alias_not_found', `You have no personal alias "${alias}"; buy one first (POST /api/user/aliases/personal)`);
  const { syncs } = await call(env, userId, '/imports/syncs');
  if (syncs.length >= MAX_SYNCS) throw new StepError(409, 'sync_limit', `At most ${MAX_SYNCS} syncs per account`);
  const cost = await charge(env, auth, SETUP_PRICE_MICRODOLLARS, `imports-sync:${vendor}:${crypto.randomUUID()}`);
  const now = Date.now();
  const sync = { id: newSyncId(), vendor, source, alias, retention_months: retention, dba_account: config.dba_account, runs: 0, last_cid: null, last_run_at: null, last_error: null, seen: [], created_at: now, updated_at: now };
  await call(env, userId, `/imports/sync/${sync.id}`, 'PUT', sync);
  return json({ ...view(sync), cost_cents: cost, next: `Route ${vendor} events here on devicebasedauth.org: POST /api/v1/${vendor}/routes with destination { "kind": "hashbin", "sync_id": "${sync.id}" }` }, 201);
});

export const handleDeleteSync = guarded(async (request, env, id) => {
  const auth = await authenticate(request, env);
  if (!SYNC_ID.test(id)) throw new StepError(404, 'sync_not_found', 'No such sync');
  const { sync } = await call(env, auth.user.userId, `/imports/sync/${id}`, 'DELETE');
  if (!sync) throw new StepError(404, 'sync_not_found', 'No such sync');
  return json({ deleted: true, id });
});

async function note(env, userId, id, fields) {
  await call(env, userId, `/imports/sync/${id}/note`, 'POST', { ...fields, updated_at: Date.now() });
}

/** One routed event from devicebasedauth.org: verify it, re-import and repoint the alias. */
export const handleSyncEvent = guarded(async (request, env, id) => {
  if (!SYNC_ID.test(id)) return json({ error: 'sync_not_found' }, 404);
  const verifier = dbaVerifier(env);
  if (!verifier) return json({ error: 'AUTH_DBA_UNAVAILABLE', message: 'DBA_ISSUER is not a valid issuer' }, 503);
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_EVENT_BYTES) return json({ error: 'too_large' }, 413);
  const jws = (await request.text()).trim();
  let acct;
  try { acct = decodeJws(jws, MAX_EVENT_BYTES).payload.acct; } catch { return json({ error: 'invalid_event', message: 'Expected a site-event+jwt from devicebasedauth.org' }, 400); }
  const userId = typeof acct === 'string' ? await linkedUserId(env, acct) : null;
  const sync = userId ? (await call(env, userId, `/imports/sync/${id}`)).sync : null;
  // The same answer for an unknown sync and someone else's, so ids cannot be probed by account.
  if (!sync || sync.dba_account !== acct) return json({ error: 'sync_not_found' }, 404);
  let event;
  const check = async force => (await verifySiteEvent(jws, { jwks: await verifier.jwks(force), issuer: verifier.issuer, account: acct })).payload;
  try {
    try { event = await check(false); } catch (e) { if (e?.code !== 'unknown_kid') throw e; event = await check(true); }
  } catch (e) {
    if (e?.code === 'jwks_unavailable') return json({ error: 'dba_unavailable' }, 503);
    return json({ error: 'invalid_event', dba_code: e?.code, message: e?.message }, 401);
  }
  if (event.type !== `${sync.vendor}.event`) return json({ error: 'wrong_event', message: `This sync follows ${sync.vendor} events` }, 400);
  const plan = syncPlan(sync, event.data);
  if (plan.skip) return json({ skipped: plan.skip });
  const { claimed } = await call(env, userId, `/imports/sync/${id}/claim`, 'POST', { jti: event.jti });
  if (!claimed) return json({ duplicate: true });

  const auth = { authenticated: true, user: { userId, authMethod: 'import_sync' } };
  let ran;
  try { ran = await runImport(env, auth, sync.vendor, plan.source, sync.retention_months, request.url, request.waitUntil, sync.alias); }
  catch (e) {
    if (!(e instanceof StepError)) throw e;
    await note(env, userId, id, { last_error: { code: e.code, message: e.message, at: Date.now() }, ...(e.status >= 500 ? { release: event.jti } : {}) });
    throw e;
  }
  if (ran.response) {
    const refused = await ran.response.clone().json().catch(() => ({}));
    await note(env, userId, id, { last_error: { code: String(refused.error || 'upload_refused').slice(0, 64), message: String(refused.message || '').slice(0, 300), at: Date.now() } });
    return ran.response;
  }
  const repointed = await call(env, userId, `/aliases/personal/${encodeURIComponent(sync.alias)}`, 'PUT', { cid: ran.body.cid });
  if (!repointed.alias) {
    const error = { code: String(repointed.error || 'alias_failed').slice(0, 64), message: `Imported ${ran.body.cid} but could not point ${sync.alias} at it`, at: Date.now() };
    await note(env, userId, id, { last_error: error, runs: 1, last_cid: ran.body.cid, last_run_at: Date.now() });
    return json({ error: error.code, message: error.message, cid: ran.body.cid, cost_cents: ran.body.cost_cents }, 409);
  }
  await note(env, userId, id, { last_error: null, runs: 1, last_cid: ran.body.cid, last_run_at: Date.now() });
  return json({ synced: true, alias: sync.alias, cid: ran.body.cid, cost_cents: ran.body.cost_cents, provenance: ran.body.provenance, dba_cost_microdollars: ran.body.dba_cost_microdollars });
});
