/**
 * POST /api/content/upload: hashes, prices and stores content, debiting the uploader's
 * balance (or the credential's spend limit). Re-uploading existing bytes extends them.
 */
import { admitCircle } from '../auth/circle-binding.js';
import { operationFromRequest, uploadOperationResource } from '../utils/upload-operation.js';
import { authenticate } from '../auth/middleware.js';
import { checkCaveats, spenderOf } from '../auth/scopes.js';
import { COST_POLICY, retentionWithinCap } from '../utils/cost-policy.js';
import { MAX_UPLOAD_BYTES, uploadTooLargeResponse } from '../utils/upload-limits.js';
import { centsToMicrodollars, exactBalanceCents, priceFields } from '../utils/money.js';
import { calculateRetentionCost, generateInsufficientBalanceMessage, checkBalanceSufficient } from '../utils/pricing.js';
import { generate256tHash, isInlineContent, validate256tCID } from '../utils/hash256t.js';
import { buildContentUrl } from '../utils/content-domain.js';
import { undoDebit, contentDeletedResponse } from './content.js';
import { recordNewContent } from './new-content.js';
import { debitUpload, orRefund, repeated } from './upload-charge.js';
import { runAutoSteps } from './publish-steps.js';
import { contentStore } from '../providers/storage/index.js';
import { insufficientBalanceResponse, jsonResponse } from './conventions.js';
import { recordPayment } from '../utils/platform-stats.js';
import { userProfile } from '../durable-objects/clients/user-profile.js';
import { contentMetadata } from '../durable-objects/clients/content-metadata.js';
import { paymentRecord } from '../durable-objects/clients/payment-record.js';

const missingContent = () => jsonResponse({ error: 'Missing content', message: 'Content file is required' }, 400);

/** The bytes sent, raw or as a form's `content` file: `{ response }` when there are none, or too many. */
async function readBody(request, auth) {
  // Reject oversized uploads before buffering the body. Multipart bodies carry a
  // little framing overhead, which the post-parse check below allows for.
  const declaredLength = parseInt(request.headers.get('content-length') || '', 10);
  const { max_upload_bytes: allowedBytes } = auth.user.caveats || {};
  if (Number.isFinite(declaredLength)) {
    if (declaredLength > MAX_UPLOAD_BYTES + 64 * 1024) return { response: uploadTooLargeResponse(declaredLength) };
    if (allowedBytes && declaredLength > allowedBytes + 64 * 1024) return { response: checkCaveats(auth, { bytes: declaredLength }) };
  }

  const requestContentType = request.headers.get('content-type') || '';
  const contentType = requestContentType.split(';')[0] || 'application/octet-stream';
  let body;
  if (requestContentType.includes('multipart/form-data')) {
    const formData = await request.formData();
    const file = formData.get('content');
    if (!file) return { response: missingContent() };
    if (file.size > MAX_UPLOAD_BYTES) return { response: uploadTooLargeResponse(file.size) };
    body = { contentData: await file.arrayBuffer(), size_bytes: file.size, contentType: file.type || contentType,
      formRetention: formData.get('retention_months') };
  } else {
    const contentData = await request.arrayBuffer();
    if (contentData.byteLength > MAX_UPLOAD_BYTES) return { response: uploadTooLargeResponse(contentData.byteLength) };
    body = { contentData, size_bytes: contentData.byteLength, contentType };
  }
  return body.size_bytes ? body : { response: missingContent() };
}

/** Months to keep the upload: what was asked, or for an app the account's default held to its cap. */
function requestedRetention(url, auth, isOAuthPublish, formRetention) {
  const months = Number((isOAuthPublish ? auth.user.profile?.default_retention_months : formRetention || url.searchParams.get('retention_months')) || '1');
  if (!Number.isInteger(months) || months < 1 || months > COST_POLICY.maxRetentionMonths) {
    return { response: jsonResponse({ error: 'Invalid retention', message: 'Retention must be 1–120 whole months' }, 400) };
  }
  const cap = isOAuthPublish && auth.user.caveats?.max_retention_months;
  return { retention_months: cap ? Math.min(months, cap) : months };
}

/** Whether the upload buys its 100 downloads: yes, unless `include_downloads=false`. */
function wantsDownloads(url) {
  const raw = url.searchParams.get('include_downloads') ?? 'true';
  if (raw === 'true' || raw === 'false') return { include_downloads: raw === 'true' };
  return { response: jsonResponse({ error: 'invalid_include_downloads', message: 'include_downloads must be true or false' }, 400) };
}

/** Refuses a cost over the request's own max_cost_cents, or an unreadable one. */
function overMaxCost(url, cost_cents) {
  const raw = url.searchParams.get('max_cost_cents');
  if (raw === null) return null;
  const maxCost = Number(raw);
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(maxCost)) {
    return Response.json({ error: 'invalid_max_cost', message: 'max_cost_cents must be a non-negative integer' }, { status: 400 });
  }
  return cost_cents > maxCost ? Response.json({ error: 'max_cost_exceeded', ...priceFields(cost_cents), max_cost_cents: maxCost }, { status: 409 }) : null;
}

/** Debits the upload's cost, if it has one: `{ debit }`, or the refusal as `{ response }`. */
async function takePayment({ profile, balance_cents, cost_cents, spender }) {
  if (!cost_cents) return { debit: { balance_after_cents: balance_cents, balance_before_cents: balance_cents } };
  const response = await debitUpload(profile, cost_cents, spender);
  return response.ok ? { debit: await response.json() } : { response: jsonResponse(await response.json(), response.status) };
}

function uploadReply(upload, debit, expires_at, status, extra = {}) {
  const { env, request, cid, size_bytes, cost_cents } = upload;
  return jsonResponse({ cid, size_bytes, expires_at, cost_cents,
    new_balance_cents: Math.floor(debit.balance_after_cents), balance_microdollars: debit.balance_after_microdollars,
    url: buildContentUrl(env, cid, null, request), ...extra }, status);
}

/** The bytes are already stored: pay to keep them longer. */
async function extendExisting(upload, existing) {
  const { env, cid, size_bytes, retention_months, cost_cents, user_id, spender, profile, metadata, include_downloads } = upload;
  if (!retentionWithinCap(existing.expires_at, retention_months)) {
    return Response.json({ error: 'retention_cap', message: 'Prepaid retention cannot exceed 10 years' }, { status: 400 });
  }
  const { debit, response } = await takePayment(upload);
  if (response) return response;

  const transaction_id = crypto.randomUUID();
  const extendResponse = await metadata.extendRetention({ months_to_add: retention_months, amount_cents: cost_cents,
    amount_microdollars: centsToMicrodollars(cost_cents), payer_id: user_id, payment_id: transaction_id, include_downloads });
  if (!extendResponse.ok) {
    if (extendResponse.status < 500) await undoDebit(profile, cost_cents, spender);
    return extendResponse;
  }
  const extended = await extendResponse.json();

  if (cost_cents) {
    await paymentRecord(env, user_id).recordTransaction({ transaction_id, type: 'cid_extension', user_id,
      amount_cents: -cost_cents, amount_microdollars: -centsToMicrodollars(cost_cents),
      balance_before_cents: debit.balance_before_cents, balance_after_cents: debit.balance_after_cents, cid, retention_months });
    await recordPayment(env, 'cid_extension', cost_cents);
  }
  await profile.addUpload({ content_hash: cid, app_id: upload.app_id, grant_id: upload.grant_id, size_bytes,
    payment_id: transaction_id, alias: upload.alias });

  return uploadReply(upload, debit, extended.expires_at || existing.expires_at, 200, {
    message: `Retention extended for ${retention_months} month(s). You can add more at /content/${cid}`
  });
}

/** Pay for new bytes, store them (inline content is in its CID) and record them. */
async function storeNew(upload, contentData) {
  const { env, cid, size_bytes, retention_months, cost_cents, content_type, user_id, spender, inline, app_id, grant_id, alias, profile, metadata, include_downloads } = upload;
  const { debit, response } = await takePayment(upload);
  if (response) return response;
  if (!inline) {
    await orRefund(() => contentStore(env).put(cid, contentData, { httpMetadata: { contentType: content_type } }), profile, cost_cents, spender);
  }
  const recorded = await recordNewContent(env, { cid, size_bytes, retention_months, cost_cents, content_type, user_id, spender,
    debit, inline, app_id, grant_id, alias, include_downloads }, profile, metadata);
  if (recorded.response) return recorded.response;

  // Publish steps the account set to run on every new upload (src/api/publish-steps.js), after
  // the answer: they call a model, and the upload does not wait for them.
  upload.later?.(runAutoSteps(env, user_id, cid, { content_type, size_bytes }).catch(error => console.warn('auto publish steps failed', error?.message)));
  return uploadReply(upload, debit, recorded.metadata.expires_at, 201);
}

/** Checks an upload against everything that needs no account state: `{ response }` refuses it. */
async function checkedUpload(request, auth, publishContext, expectedCid) {
  const url = new URL(request.url);
  if (expectedCid !== null && (!validate256tCID(expectedCid) || (request.headers.get('content-type') || '').includes('multipart/form-data'))) {
    return { response: Response.json({ error: 'invalid_bound_upload', message: 'Use a valid CID and the exact raw file bytes' }, { status: 400 }) };
  }
  const isOAuthPublish = auth.user.authMethod === 'oauth' && !publishContext?.boundOperation;
  const body = await readBody(request, auth);
  if (body.response) return body;
  const { contentData, size_bytes, contentType: content_type } = body;
  const retention = requestedRetention(url, auth, isOAuthPublish, body.formRetention);
  if (retention.response) return retention;
  const { retention_months } = retention;
  const { include_downloads, response: unclear } = wantsDownloads(url);
  if (unclear) return { response: unclear };
  const denied = checkCaveats(auth, { bytes: size_bytes, retention_months, content_type });
  if (denied) return { response: denied };

  const cid = await generate256tHash(contentData);
  // Check before price, balance, content lookup, debit or storage. An online approval
  // may already be consumed, but substituted bytes can never become a paid effect.
  if (expectedCid !== null && cid !== expectedCid) {
    return { response: Response.json({ error: 'cid_mismatch', message: 'Upload bytes do not match the requested CID' }, { status: 400 }) };
  }
  // Inline content (≤64 bytes) is free
  const inline = isInlineContent(cid);
  const cost_cents = inline ? 0 : calculateRetentionCost(size_bytes, retention_months, { includeDownloads: include_downloads });
  const response = overMaxCost(url, cost_cents);
  return response ? { response } : { contentData, details: { cid, size_bytes, content_type, retention_months, inline, cost_cents, include_downloads } };
}

/**
 * POST /api/content
 * Upload content with payment from balance
 */
export async function handleUploadContent(request, env, publishContext = null, expectedCid = null) {
  // Only the internal publish handler supplies this context, after verifying the original
  // request and its approval. Its proof is bound to /api/publish, not this rewritten URL.
  const auth = publishContext?.verifiedAuth ?? await authenticate(request, env);
  if (!auth.authenticated) return jsonResponse({ error: 'Unauthorized', message: 'Authentication required' }, 401);

  try {
    const { details, contentData, response } = await checkedUpload(request, auth, publishContext, expectedCid);
    if (response) return response;
    const { cid, size_bytes, retention_months, inline, include_downloads } = details;
    const refused = await admitCircle(request, env, auth, 'content:write', uploadOperationResource(operationFromRequest(request))) ||
      await publishContext?.beforeMutation?.();
    if (refused) return refused;

    const user_id = auth.user.userId, profile = userProfile(env, user_id);
    if (inline) {
      const limited = await profile.recordInlineUpload();
      if (!limited.ok) return limited;
    }
    const balance_cents = exactBalanceCents(await (await repeated(() => profile.getBalance())).json());
    if (!inline) {
      const balanceCheck = checkBalanceSufficient(balance_cents, size_bytes, retention_months, { includeDownloads: include_downloads });
      if (!balanceCheck.sufficient) {
        return insufficientBalanceResponse(balance_cents, balanceCheck, generateInsufficientBalanceMessage(balance_cents, balanceCheck.required));
      }
    }

    const metadata = contentMetadata(env, cid);
    const existing = await (await repeated(() => metadata.checkExists())).json();
    // Deleted content stays deleted (it may have been taken down); don't charge for it
    if (existing.deleted) return contentDeletedResponse();
    const later = publishContext?.boundOperation ? null : publishContext?.waitUntil || request.waitUntil;
    const upload = { ...details, env, request, user_id, spender: spenderOf(auth), profile, metadata, balance_cents, later,
      app_id: auth.user.oauth?.appId || publishContext?.appId || null, grant_id: auth.user.oauth?.grantId || null, alias: publishContext?.alias };
    return existing.exists ? await extendExisting(upload, existing) : await storeNew(upload, contentData);
  } catch (error) {
    return jsonResponse({ error: 'Upload failed', message: error.message }, 500);
  }
}
