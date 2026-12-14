/**
 * Uploads in parts, for files over the 90 MB single-request limit (B6, done/large_uploads.md).
 * Parts go straight into an R2 multipart upload at the file's CID. On complete, the stored
 * object is streamed through SHA-512 and checked against the CID before anything is charged;
 * a mismatch is deleted. ContentMetadata holds the per-CID lock, UserProfile the per-account cap.
 */
import { admitCircle } from '../auth/circle-binding.js';
import { authenticate } from '../auth/middleware.js';
import { checkCaveats, spenderOf } from '../auth/scopes.js';
import { COST_POLICY } from '../utils/cost-policy.js';
import { calculateRetentionCost, centsToMicrodollars, checkBalanceSufficient, generateInsufficientBalanceMessage } from '../utils/pricing.js';
import { getContentSize, isInlineContent, validate256tCID } from '../utils/hash256t.js';
import { MAX_MULTIPART_UPLOAD_BYTES, UPLOAD_PART_BYTES } from '../utils/upload-limits.js';
import { buildContentUrl } from '../utils/content-domain.js';
import { contentStore } from '../providers/storage/index.js';
import { recordNewContent } from './new-content.js';

/** How long an upload in parts may stay open; ContentMetadata's alarm discards it after. */
export const UPLOAD_SESSION_MS = 24 * 3600 * 1000;
const CONTENT_TYPE = /^[A-Za-z0-9!#$&^_.+-]{1,64}\/[A-Za-z0-9!#$&^_.+-]{1,64}$/;

const fail = (status, error, extra = {}) => Response.json({ error, ...extra }, { status });
const post = (path, body) => new Request(`http://internal${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
});
const metadataStub = (env, cid) => env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid));
const profileStub = (env, userId) => env.USER_PROFILES.get(env.USER_PROFILES.idFromName(userId));
const partLength = (session, n) => n < session.part_count ? session.part_size
  : session.size_bytes - session.part_size * (session.part_count - 1);

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

// Workers hash a stream natively without buffering it; elsewhere (tests) buffer and digest.
async function sha512(body) {
  if (typeof crypto.DigestStream === 'function') {
    const stream = new crypto.DigestStream('SHA-512');
    await body.pipeTo(stream);
    return new Uint8Array(await stream.digest);
  }
  return new Uint8Array(await crypto.subtle.digest('SHA-512', await new Response(body).arrayBuffer()));
}

async function balanceRefusal(profile, size, months) {
  const { balance_cents: balance } = await (await profile.fetch(new Request('http://internal/balance'))).json();
  const check = checkBalanceSufficient(balance, size, months);
  if (check.sufficient) return null;
  return fail(402, 'insufficient_balance', { message: generateInsufficientBalanceMessage(balance, check.required),
    required_cents: check.required, balance_cents: balance, shortfall_cents: check.shortfall, deposit_url: '/balance/deposit' });
}

async function openUpload(request, env, auth) {
  let body;
  try { body = await request.json(); } catch { return fail(400, 'invalid_upload', { message: 'Send a JSON body' }); }
  const { cid } = body;
  // validate256tCID also refuses sizes over 5 GiB (MAX_MULTIPART_UPLOAD_BYTES).
  if (typeof cid !== 'string' || cid.length !== 94 || !validate256tCID(cid) || isInlineContent(cid)) {
    return fail(400, 'invalid_upload', { message: 'Give the CID of a file from 65 bytes to 5 GiB',
      max_multipart_upload_bytes: MAX_MULTIPART_UPLOAD_BYTES });
  }
  const size = getContentSize(cid);
  const caveats = auth.user.caveats || {};
  // Apps publish with the account's default retention, held to their retention cap, as in content-upload.js.
  let months = auth.user.authMethod === 'oauth' ? Number(auth.user.profile?.default_retention_months || 1)
    : Number(body.retention_months ?? 1);
  if (auth.user.authMethod === 'oauth' && caveats.max_retention_months) months = Math.min(months, caveats.max_retention_months);
  if (!Number.isInteger(months) || months < 1 || months > COST_POLICY.maxRetentionMonths) {
    return fail(400, 'Invalid retention', { message: 'Retention must be 1–120 whole months' });
  }
  const contentType = body.content_type === undefined ? 'application/octet-stream' : body.content_type;
  if (typeof contentType !== 'string' || !CONTENT_TYPE.test(contentType)) return fail(400, 'invalid_upload', { message: 'content_type must be a MIME type' });
  const denied = checkCaveats(auth, { bytes: size, retention_months: months, content_type: contentType });
  if (denied) return denied;
  const cost = calculateRetentionCost(size, months);
  if (body.max_cost_cents !== undefined && !(Number.isSafeInteger(body.max_cost_cents) && body.max_cost_cents >= 0)) {
    return fail(400, 'invalid_max_cost', { message: 'max_cost_cents must be a non-negative integer' });
  }
  if (body.max_cost_cents !== undefined && cost > body.max_cost_cents) return fail(409, 'max_cost_exceeded', { cost_cents: cost, max_cost_cents: body.max_cost_cents });
  const circleDenied = await admitCircle(request, env, auth, 'content:write', undefined);
  if (circleDenied) return circleDenied;
  const userId = auth.user.userId;
  const profile = profileStub(env, userId);
  const poor = await balanceRefusal(profile, size, months);
  if (poor) return poor;

  const id = crypto.randomUUID();
  const expiresAt = Date.now() + UPLOAD_SESSION_MS;
  const slot = await profile.fetch(post('/upload-slots', { id, expires_at: expiresAt }));
  if (!slot.ok) return slot;
  const multipart = await contentStore(env).createMultipartUpload(cid, { httpMetadata: { contentType } });
  const partCount = Math.ceil(size / UPLOAD_PART_BYTES);
  const session = { id, cid, user_id: userId, upload_id: multipart.uploadId, size_bytes: size, content_type: contentType,
    retention_months: months, part_size: UPLOAD_PART_BYTES, part_count: partCount, expires_at: expiresAt };
  const opened = await metadataStub(env, cid).fetch(post('/upload-session', session));
  if (!opened.ok) {
    await multipart.abort().catch(() => {});
    await profile.fetch(post('/upload-slots/release', { id }));
    return opened;
  }
  return Response.json({ cid, upload_id: id, part_size: UPLOAD_PART_BYTES, part_count: partCount, size_bytes: size,
    retention_months: months, cost_cents: cost, expires_at: new Date(expiresAt).toISOString() }, { status: 201 });
}

async function readSession(env, cid, id, userId) {
  if (typeof id !== 'string' || !id) return { response: fail(400, 'invalid_upload', { message: 'upload_id is required' }) };
  const response = await metadataStub(env, cid).fetch(new Request(`http://internal/upload-session?id=${encodeURIComponent(id)}`));
  const session = response.ok ? await response.json() : null;
  // Someone else's upload looks the same as none.
  if (!session || session.user_id !== userId) return { response: fail(404, 'upload_not_found') };
  return { session };
}

async function close(env, session, discard) {
  await metadataStub(env, session.cid).fetch(post('/upload-session/close', { id: session.id, discard }));
  await profileStub(env, session.user_id).fetch(post('/upload-slots/release', { id: session.id }));
}

async function uploadPart(request, env, auth, cid, n) {
  const { session, response } = await readSession(env, cid, new URL(request.url).searchParams.get('upload_id'), auth.user.userId);
  if (response) return response;
  if (session.state !== 'open') return fail(409, 'upload_completed');
  if (!Number.isInteger(n) || n < 1 || n > session.part_count) return fail(400, 'invalid_part', { part_count: session.part_count });
  const expected = partLength(session, n);
  if (Number(request.headers.get('content-length')) !== expected || !request.body) {
    return fail(400, 'part_size_mismatch', { part_number: n, expected_bytes: expected });
  }
  const part = await contentStore(env).resumeMultipartUpload(cid, session.upload_id).uploadPart(n, request.body);
  return Response.json({ part_number: part.partNumber, etag: part.etag });
}

async function completeUpload(request, env, auth, cid) {
  let body;
  try { body = await request.json(); } catch { return fail(400, 'invalid_upload', { message: 'Send a JSON body' }); }
  const { session, response } = await readSession(env, cid, body.upload_id, auth.user.userId);
  if (response) return response;
  const metadata = metadataStub(env, cid);
  const store = contentStore(env);
  if (session.state === 'open') {
    const parts = Array.isArray(body.parts) ? body.parts : [];
    if (parts.length !== session.part_count || parts.some((p, i) => p?.part_number !== i + 1 || typeof p.etag !== 'string')) {
      return fail(400, 'invalid_parts', { message: `List all ${session.part_count} parts in order, with their etags` });
    }
    try { await store.resumeMultipartUpload(cid, session.upload_id).complete(parts.map(p => ({ partNumber: p.part_number, etag: p.etag }))); }
    catch (error) { return fail(400, 'invalid_parts', { message: error.message }); }
    await metadata.fetch(post('/upload-session/state', { id: session.id, state: 'completed' }));
  }
  if (session.state !== 'verified') {
    const object = await store.get(cid);
    const digest = object && object.size === session.size_bytes ? base64Url(await sha512(object.body)) : null;
    if (digest !== cid.slice(8)) {
      await close(env, session, true);
      return fail(400, 'cid_mismatch', { message: 'The uploaded bytes do not match the CID; nothing was stored or charged' });
    }
    await metadata.fetch(post('/upload-session/state', { id: session.id, state: 'verified' }));
  }

  // Verified: charge now. A refusal keeps the verified object until the session expires.
  const profile = profileStub(env, auth.user.userId);
  const cost = calculateRetentionCost(session.size_bytes, session.retention_months);
  const poor = await balanceRefusal(profile, session.size_bytes, session.retention_months);
  if (poor) return poor;
  const spender = spenderOf(auth);
  const debit = await profile.fetch(post('/balance/debit', { amount_microdollars: centsToMicrodollars(cost), spender }));
  if (!debit.ok) return Response.json(await debit.json(), { status: debit.status });
  const debitData = await debit.json();
  const recorded = await recordNewContent(env, { cid, size_bytes: session.size_bytes, retention_months: session.retention_months,
    cost_cents: cost, content_type: session.content_type, user_id: auth.user.userId, spender, debit: debitData, inline: false,
    app_id: auth.user.oauth?.appId, grant_id: auth.user.oauth?.grantId }, profile, metadata);
  if (recorded.response) return recorded.response;
  await close(env, session, false);
  return Response.json({ cid, size_bytes: session.size_bytes, expires_at: recorded.metadata.expires_at, cost_cents: cost,
    new_balance_cents: debitData.balance_after_cents, url: buildContentUrl(env, cid, null, request) }, { status: 201 });
}

/**
 * POST /api/uploads, /api/uploads/{cid}/parts/{n}?upload_id=, /api/uploads/{cid}/complete and
 * /api/uploads/{cid}/abort.
 * @param {Request} request The API request
 * @param {object} env Worker environment
 * @param {string[]} match `[, cid, action]` from the route
 * @returns {Promise<Response>}
 */
export async function handleLargeUpload(request, env, match) {
  const auth = await authenticate(request, env);
  if (!auth.authenticated) return fail(401, 'Unauthorized', { message: 'Authentication required' });
  const [, cid, action] = match;
  try {
    if (!cid) return await openUpload(request, env, auth);
    if (action === 'complete') return await completeUpload(request, env, auth, cid);
    if (action.startsWith('parts/')) return await uploadPart(request, env, auth, cid, Number(action.slice(6)));
    let body = {};
    try { body = await request.json(); } catch { /* upload_id is checked below */ }
    const { session, response } = await readSession(env, cid, body.upload_id, auth.user.userId);
    if (response) return response;
    await close(env, session, true);
    return Response.json({ aborted: true });
  } catch (error) {
    return fail(500, 'Upload failed', { message: error.message });
  }
}
