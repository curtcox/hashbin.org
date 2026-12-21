/**
 * Dispute messages (task B1, Decision #19; threads in src/durable-objects/dispute-messages.js).
 *
 * - The uploader, signed in: GET/POST /api/content/{cid}/disputes/{dispute_id}/messages. Each
 *   message costs PRICE_MICRODOLLARS.dispute_message, refunded if it cannot be kept.
 * - The reporter, with the dispute's `appeal_token`: POST /api/disputes/messages, free.
 *   `{ cid, dispute_id, appeal_token }` lists the thread; adding `text` sends.
 * - The owner: GET /api/admin/disputes/{cid}/messages?dispute_id=… (reads without marking read).
 *
 * No email: a reporter's message raises an in-app notice on the uploader's account
 * (GET /api/account/dispute-messages, shown on the dashboard).
 */
import { spenderOf } from '../auth/scopes.js';
import { PRICE_MICRODOLLARS } from '../pricing/skus.js';
import { microdollarsToCents } from '../utils/money.js';

export const DISPUTE_MESSAGE_MICRODOLLARS = PRICE_MICRODOLLARS.dispute_message;

const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const record = (env, cid) => env.DISPUTE_RECORD.get(env.DISPUTE_RECORD.idFromName(`dispute:${cid}`));
const profile = (env, userId) => env.USER_PROFILES.get(env.USER_PROFILES.idFromName(userId));
const thread = (env, cid, body) => record(env, cid).fetch(new Request('http://internal/messages', post(body)));
const validId = value => typeof value === 'string' && /^disp_[A-Za-z0-9-]{1,64}$/.test(value);
const validCid = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);

async function metadataOf(env, cid) {
  const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid)).fetch(new Request('http://internal/content'));
  return response.ok ? response.json() : null;
}

async function notice(env, userId, path, body) {
  try {
    await profile(env, userId).fetch(new Request(`http://internal/dispute-messages/${path}`, post(body)));
  } catch (error) {
    console.error('Dispute message notice failed:', error?.message);
  }
}

/**
 * GET or POST /api/content/{cid}/disputes/{dispute_id}/messages (the signed-in uploader).
 * POST body: { text }.
 */
export async function handleUploaderMessages(request, env, cid, disputeId) {
  if (!validCid(cid) || !validId(disputeId)) return Response.json({ error: 'DISPUTE_NOT_FOUND' }, { status: 404 });
  const userId = request.user?.userId;
  const metadata = await metadataOf(env, cid);
  if (!metadata) return Response.json({ error: 'CID_NOT_FOUND' }, { status: 404 });
  if (!userId || metadata.uploader_id !== userId) return Response.json({ error: 'NOT_UPLOADER' }, { status: 403 });

  if (request.method === 'GET') {
    const response = await thread(env, cid, { dispute_id: disputeId, party: 'uploader', action: 'list' });
    if (response.ok) await notice(env, userId, 'read', { cid, dispute_id: disputeId });
    return response;
  }

  const input = await request.json().catch(() => null);
  const text = input?.text;
  const checked = await thread(env, cid, { dispute_id: disputeId, party: 'uploader', action: 'check', text });
  if (!checked.ok) return checked;
  const requestId = `dispute-message:${disputeId}:${crypto.randomUUID()}`;
  const spender = spenderOf(request.auth);
  const charged = await profile(env, userId).fetch(new Request('http://internal/balance/debit', post({
    amount_microdollars: DISPUTE_MESSAGE_MICRODOLLARS, request_id: requestId, request_created_at: Date.now(), spender
  })));
  if (!charged.ok) {
    const error = await charged.json().catch(() => ({}));
    return Response.json({ error: error.error || 'payment_failed', message: error.message }, { status: charged.status === 402 ? 402 : charged.status });
  }
  const sent = await thread(env, cid, { dispute_id: disputeId, party: 'uploader', action: 'send', text });
  if (!sent.ok) {
    // Refused between the check and the send (another message used the last slot, or it closed)
    await profile(env, userId).fetch(new Request('http://internal/balance/deposit', post({ amount_microdollars: DISPUTE_MESSAGE_MICRODOLLARS, spender })));
    return sent;
  }
  const body = await sent.json();
  return Response.json({ ...body, cost_microdollars: DISPUTE_MESSAGE_MICRODOLLARS, cost_cents: microdollarsToCents(DISPUTE_MESSAGE_MICRODOLLARS) }, { status: 201 });
}

/**
 * POST /api/disputes/messages (the reporter): { cid, dispute_id, appeal_token, text? }.
 * Without `text` it lists the thread; with it, it sends (free).
 */
export async function handleReporterMessages(request, env) {
  const input = await request.json().catch(() => null);
  if (!input || !validCid(input.cid) || !validId(input.dispute_id) || typeof input.appeal_token !== 'string') {
    return Response.json({ error: 'CID_DISPUTE_AND_APPEAL_TOKEN_REQUIRED' }, { status: 400 });
  }
  const sending = input.text !== undefined;
  const response = await thread(env, input.cid, {
    dispute_id: input.dispute_id, party: 'reporter', appeal_token: input.appeal_token,
    action: sending ? 'send' : 'list', text: input.text
  });
  if (sending && response.ok) {
    const metadata = await metadataOf(env, input.cid);
    if (metadata?.uploader_id) await notice(env, metadata.uploader_id, 'notify', { cid: input.cid, dispute_id: input.dispute_id });
  }
  return response;
}

/** GET /api/admin/disputes/{cid}/messages?dispute_id=… (owner; nothing is marked read). */
export async function handleAdminDisputeMessages(request, env, cid) {
  const disputeId = new URL(request.url).searchParams.get('dispute_id');
  if (!validCid(cid) || !validId(disputeId)) return Response.json({ error: 'DISPUTE_NOT_FOUND' }, { status: 404 });
  return thread(env, cid, { dispute_id: disputeId, party: 'admin', action: 'list' });
}

/** GET /api/account/dispute-messages: disputes on the user's content with unread reporter messages. */
export async function handleDisputeNotices(request, env) {
  return profile(env, request.user.userId).fetch(new Request('http://internal/dispute-messages'));
}
