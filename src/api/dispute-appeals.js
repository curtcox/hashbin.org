/**
 * Appeals of automated dispute decisions (task B2; src/services/dispute-tiers.js). Each tier 1
 * or tier 2 decision may be appealed once, within its window, to the next tier:
 *
 * - the uploader appeals an uphold, signed in (POST /api/content/{cid}/disputes/appeal);
 * - the reporter appeals a denial with the `appeal_token` they got when they filed
 *   (POST /api/disputes/appeal).
 *
 * The content is blocked again until the next tier decides. Owner decisions are final.
 */
import { hashIP } from '../utils/ip-hash.js';
import { runDisputeTiers, setBlocked } from '../services/dispute-tiers.js';
import { contentMetadata as contentMetadataClient } from '../durable-objects/clients/content-metadata.js';

const REASON_MAX = 1000;

async function contentMetadata(env, cid) {
  const response = await contentMetadataClient(env, cid).getContent();
  return response.ok ? response.json() : null;
}

async function appeal(request, env, cid, metadata, input) {
  if (typeof input.dispute_id !== 'string' || !input.dispute_id) return Response.json({ error: 'DISPUTE_ID_REQUIRED' }, { status: 400 });
  if (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > REASON_MAX)) {
    return Response.json({ error: 'INVALID_REASON', max_length: REASON_MAX }, { status: 400 });
  }
  const stub = env.DISPUTE_RECORD.get(env.DISPUTE_RECORD.idFromName(`dispute:${cid}`));
  const response = await stub.fetch(new Request('http://internal/appeal', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  }));
  const body = await response.json();
  if (!response.ok) return Response.json({ error: body.error }, { status: response.status });
  await setBlocked(env, cid, true, body.dispute.dispute_id);
  const next = runDisputeTiers(env, cid, metadata);
  if (request.waitUntil) request.waitUntil(next); else await next;
  return Response.json({ success: true, dispute_id: body.dispute.dispute_id, status: body.dispute.status, tier: body.dispute.tier });
}

/**
 * POST /api/content/{cid}/disputes/appeal (signed-in uploader)
 * Body: { dispute_id, reason? }
 */
export async function handleUploaderAppeal(request, env, cid) {
  const input = await request.json().catch(() => null);
  if (!input) return Response.json({ error: 'INVALID_JSON' }, { status: 400 });
  const metadata = await contentMetadata(env, cid);
  if (!metadata || metadata.deleted_at) return Response.json({ error: 'CID_NOT_FOUND' }, { status: 404 });
  if (!request.user?.userId || metadata.uploader_id !== request.user.userId) return Response.json({ error: 'NOT_UPLOADER' }, { status: 403 });
  return appeal(request, env, cid, metadata, { dispute_id: input.dispute_id, reason: input.reason, party: 'uploader' });
}

/**
 * POST /api/disputes/appeal (reporter, no account)
 * Body: { cid, dispute_id, appeal_token, reason? }
 */
export async function handleReporterAppeal(request, env) {
  const input = await request.json().catch(() => null);
  if (!input || typeof input.cid !== 'string' || !input.cid || typeof input.appeal_token !== 'string') {
    return Response.json({ error: 'CID_AND_APPEAL_TOKEN_REQUIRED' }, { status: 400 });
  }
  // Shares the filing limit, so tokens cannot be guessed quickly
  const ipHash = await hashIP(request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || 'unknown');
  const index = env.DISPUTE_INDEX.get(env.DISPUTE_INDEX.idFromName('dispute-index:global'));
  const rate = await (await index.fetch(new Request('http://internal/rate-limit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip_hash: ipHash })
  }))).json();
  if (!rate.allowed) {
    return Response.json({ error: 'RATE_LIMITED', retry_after_seconds: rate.retry_after_seconds }, { status: 429, headers: { 'Retry-After': String(rate.retry_after_seconds) } });
  }
  const metadata = await contentMetadata(env, input.cid);
  if (!metadata || metadata.deleted_at) return Response.json({ error: 'CID_NOT_FOUND' }, { status: 404 });
  return appeal(request, env, input.cid, metadata, {
    dispute_id: input.dispute_id, reason: input.reason, party: 'reporter', appeal_token: input.appeal_token
  });
}
