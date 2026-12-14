/**
 * Living documents (devicebasedauth.org STATUS B17 VX12; src/services/living.js): a template the
 * publisher wrote, rewritten by a model from fresh data and published as a new version under one
 * of their personal aliases each time it runs.
 *
 *   GET    /api/living              the account's living documents
 *   POST   /api/living              { alias, template_cid, prompt?, data?, retention_months? }; 1 cent
 *   DELETE /api/living/:id          stop one
 *   POST   /api/living/:id/run      `content:write`: 1 cent, 1 cent more with data, plus the upload
 *
 * A run reads `data` (a GitHub file at a ref, a OneDrive/SharePoint item, a Drive file or a Sheet
 * as CSV) through the account's import source, has the model write the new document through
 * devicebasedauth.org's broker with the publish-step credential (its model and monthly budget),
 * uploads it and points the alias at it. The upload's `content.published` event names the alias,
 * so subscribers hear of each version through subetha. A cronly job (DBA job credential with
 * `hashbin:content:write`) calls /run on a schedule; the create answer includes one.
 */
import { authenticate } from '../auth/middleware.js';
import { dbaIssuer } from '../auth/dba.js';
import { normalizeAliasName } from '../utils/alias-names.js';
import { StepError, signedFetch } from '../services/step-keys.js';
import { answerText, isText } from '../services/publish-steps.js';
import { LIVING_ID, LIVING_PRICE_MICRODOLLARS, MAX_DATA_BYTES, MAX_LIVING, SETUP_PRICE_MICRODOLLARS, brokerPath, cronlyJob, livingDocument, livingRequest, newLivingId, outputType, readTemplate } from '../services/living.js';
import { IMPORT_PRICE_MICRODOLLARS, call, charge, fetchImport, getConfig, guarded, usable as usableImport } from './imports.js';
import { validateSyncSource } from './import-syncs.js';
import { contentBytes, getConfig as getStepsConfig, usable as usableSteps } from './publish-steps.js';
import { handleUploadContent } from './content-upload.js';

// A run that has not finished in this long (a Worker killed mid-run) no longer blocks the next.
const RUN_HOLD_MS = 120000;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function view(record) {
  const { running_until: runningUntil, ...rest } = record;
  return { ...rest, running: (runningUntil || 0) > Date.now() };
}

async function metadataOf(env, cid) {
  const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid)).fetch(new Request('http://internal/content'));
  return response.ok ? response.json() : null;
}

/** The template's bytes and type, when it is the caller's content and still stored. */
async function template(env, userId, cid) {
  const metadata = typeof cid === 'string' && cid.length <= 200 ? await metadataOf(env, cid) : null;
  if (!metadata) throw new StepError(404, 'template_not_found', 'No such content');
  if (metadata.uploader_id !== userId) throw new StepError(403, 'not_publisher', 'The template must be content you published');
  const contentType = String(metadata.content_type || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  return { contentType, bytes: await contentBytes(env, cid) };
}

/** `data`: which import source to read and the file, as a sync names it (never a release). */
function validateData(data) {
  if (data === undefined || data === null) return null;
  if (typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(k => k !== 'vendor' && k !== 'source')) throw new StepError(400, 'invalid_data', 'data must be { vendor, source }');
  const source = validateSyncSource(data.vendor, data.source);
  if (source.asset !== undefined) throw new StepError(400, 'invalid_data', 'A living document reads a file, not a release asset');
  return { vendor: data.vendor, source };
}

export const handleGetLiving = guarded(async (request, env) => {
  const auth = await authenticate(request, env);
  return json({ living: (await call(env, auth.user.userId, '/imports/living')).living.map(view) });
});

export const handleCreateLiving = guarded(async (request, env) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') throw new StepError(400, 'invalid_body', 'Send { alias, template_cid, … } (docs/living.md)');
  const alias = normalizeAliasName(typeof body.alias === 'string' ? body.alias : '');
  if (!alias) throw new StepError(400, 'invalid_alias', 'alias must name one of your personal aliases');
  if (body.prompt !== undefined && typeof body.prompt !== 'string') throw new StepError(400, 'invalid_prompt', 'prompt must be a string');
  const retention = body.retention_months ?? 1;
  if (!Number.isInteger(retention) || retention < 1 || retention > 120) throw new StepError(400, 'invalid_retention', 'retention_months must be 1–120');
  const data = validateData(body.data);
  const { prompt } = readTemplate({ ...(await template(env, userId, body.template_cid)), override: body.prompt });
  if ((await getStepsConfig(env, userId))?.state !== 'active') throw new StepError(409, 'steps_not_active', 'A living document is written with your publish-step model: set publish steps up first (PUT /api/steps)');
  if (data && (await getConfig(env, userId, data.vendor))?.state !== 'active') throw new StepError(409, 'import_not_active', `Set up the ${data.vendor} import source first (PUT /api/imports/${data.vendor})`);
  const owned = (await call(env, userId, '/aliases')).personal ?? [];
  if (!owned.some(a => a.name === alias)) throw new StepError(404, 'alias_not_found', `You have no personal alias "${alias}"; buy one first (POST /api/user/aliases/personal)`);
  if ((await call(env, userId, '/imports/living')).living.length >= MAX_LIVING) throw new StepError(409, 'living_limit', `At most ${MAX_LIVING} living documents per account`);
  const cost = await charge(env, auth, SETUP_PRICE_MICRODOLLARS, `living-create:${crypto.randomUUID()}`);
  const now = Date.now();
  const record = { id: newLivingId(), alias, template_cid: body.template_cid, ...(body.prompt !== undefined ? { prompt } : {}), ...(data ? { data } : {}), retention_months: retention,
    runs: 0, last_cid: null, last_run_at: null, last_error: null, created_at: now, updated_at: now };
  await call(env, userId, `/imports/living/${record.id}`, 'PUT', record);
  return json({ ...view(record), cost_cents: cost, cronly: cronlyJob(new URL(request.url).origin, record.id) }, 201);
});

export const handleDeleteLiving = guarded(async (request, env, id) => {
  const auth = await authenticate(request, env);
  if (!LIVING_ID.test(id)) throw new StepError(404, 'living_not_found', 'No such living document');
  const { living } = await call(env, auth.user.userId, `/imports/living/${id}`, 'DELETE');
  if (!living) throw new StepError(404, 'living_not_found', 'No such living document');
  return json({ deleted: true, id });
});

/** Read the data file through the import source: its bytes and DBA's statement about them. */
async function readData(env, userId, data) {
  const found = await usableImport(env, userId, data.vendor, await getConfig(env, userId, data.vendor));
  if (!found.record) throw new StepError(409, found.reason, `The ${data.vendor} import source is not active: set it up again (PUT /api/imports/${data.vendor})`);
  const got = await fetchImport(env, found.secret, data.vendor, data.source);
  const type = got.contentType.split(';')[0].trim().toLowerCase();
  if (!isText(type)) throw new StepError(400, 'invalid_data', `The data file is ${type}; a living document reads text (CSV, JSON, Markdown, …)`);
  if (got.bytes.byteLength > MAX_DATA_BYTES) throw new StepError(400, 'invalid_data', `The data file is over ${MAX_DATA_BYTES} bytes`);
  return got;
}

/** Ask the model for the new document. */
async function write(env, steps, request) {
  let response; let answer = null;
  try {
    response = await signedFetch(env, steps.secret, 'POST', `${dbaIssuer(env)}${brokerPath(steps.record.settings)}`, JSON.stringify(request), 60000);
    answer = await response.json().catch(() => null);
  } catch { throw new StepError(502, 'broker_unavailable', 'devicebasedauth.org’s model broker did not answer'); }
  const dbaCost = Number(response.headers.get('dba-cost-microdollars') || 0) || 0;
  if (!response.ok) throw new StepError(response.status === 402 ? 402 : 502, typeof answer?.code === 'string' ? answer.code.slice(0, 64) : `broker_${response.status}`, 'The model broker refused the request', { dba_cost_microdollars: dbaCost });
  const out = answerText(steps.record.settings.provider, answer);
  if (out.refused || out.cut) throw new StepError(502, out.refused ? 'model_refused' : 'model_cut_off', out.refused ? 'The model declined to write the document' : 'The document did not fit in the model’s answer', { dba_cost_microdollars: dbaCost });
  let value = null;
  try { value = JSON.parse(out.text); } catch { /* below */ }
  const document = livingDocument(value);
  if (!document) throw new StepError(502, 'unusable_answer', 'The model did not answer with a document', { dba_cost_microdollars: dbaCost });
  return { document, dbaCost };
}

async function run(request, env, auth, record) {
  const userId = auth.user.userId;
  const steps = await usableSteps(env, userId, await getStepsConfig(env, userId));
  if (!steps.record) throw new StepError(409, steps.reason, 'Publish steps are not active: set them up again (PUT /api/steps)');
  const fee = await charge(env, auth, LIVING_PRICE_MICRODOLLARS + (record.data ? IMPORT_PRICE_MICRODOLLARS : 0), `living-run:${record.id}:${crypto.randomUUID()}`);
  const source = await template(env, userId, record.template_cid);
  const { prompt, template: text } = readTemplate({ ...source, override: record.prompt });
  const data = record.data ? await readData(env, userId, record.data) : null;
  const type = outputType(source.contentType);
  const { document, dbaCost } = await write(env, steps, livingRequest(steps.record.settings, { prompt, template: text, data: data?.bytes ?? null, outputType: type }));
  const uploadUrl = new URL(`/api/content?retention_months=${record.retention_months}`, request.url);
  const uploaded = await handleUploadContent(new Request(uploadUrl, { method: 'POST', headers: { 'content-type': `${type}; charset=utf-8` }, body: new TextEncoder().encode(document) }), env, { verifiedAuth: auth, waitUntil: request.waitUntil, alias: record.alias });
  const spent = { cost_cents: fee, dba_cost_microdollars: dbaCost + (data?.dbaCost ?? 0) };
  if (!uploaded.ok) {
    const refused = await uploaded.json().catch(() => ({}));
    throw new StepError(uploaded.status, String(refused.error || 'upload_refused').slice(0, 64), String(refused.message || 'The upload was refused').slice(0, 300), spent);
  }
  const upload = await uploaded.json();
  const repointed = await call(env, userId, `/aliases/personal/${encodeURIComponent(record.alias)}`, 'PUT', { cid: upload.cid });
  if (!repointed.alias) throw new StepError(409, String(repointed.error || 'alias_failed').slice(0, 64), `Published ${upload.cid} but could not point ${record.alias} at it`, { cid: upload.cid, ...spent, cost_cents: fee + upload.cost_cents });
  return { published: true, id: record.id, alias: record.alias, cid: upload.cid, content_type: type, ...spent, cost_cents: fee + upload.cost_cents, ...(data ? { data_provenance: data.statement } : {}) };
}

export const handleRunLiving = guarded(async (request, env, id) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  if (!LIVING_ID.test(id)) throw new StepError(404, 'living_not_found', 'No such living document');
  const now = Date.now();
  const claim = await call(env, userId, `/imports/living/${id}/claim`, 'POST', { now, until: now + RUN_HOLD_MS });
  if (claim.missing) throw new StepError(404, 'living_not_found', 'No such living document');
  if (!claim.claimed) throw new StepError(409, 'living_running', 'This living document is already running', { running_until: claim.running_until });
  const { living: record } = await call(env, userId, `/imports/living/${id}`);
  // Keep going if the caller (a cronly job with a 30 s timeout) hangs up before the model is done.
  const work = run(request, env, auth, record).then(
    async result => { await call(env, userId, `/imports/living/${id}/note`, 'POST', { last_error: null, last_cid: result.cid, last_run_at: Date.now(), runs: true, running_until: 0, updated_at: Date.now() }); return result; },
    async error => {
      const known = error instanceof StepError;
      await call(env, userId, `/imports/living/${id}/note`, 'POST', { last_error: { code: known ? error.code : 'internal_error', message: known ? error.message : 'The run failed', at: Date.now() }, running_until: 0, updated_at: Date.now(),
        ...(known && error.extra?.cid ? { last_cid: error.extra.cid, last_run_at: Date.now(), runs: true } : {}) });
      throw error;
    });
  request.waitUntil?.(work.catch(() => {}));
  return json(await work, 201);
});
