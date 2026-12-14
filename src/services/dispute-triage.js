/**
 * Dispute triage, first tier (task B23; devicebasedauth.org B17 VX10 OA8,
 * todo/content_dispute_resolution.md Tier 1): when someone disputes text content, HashBin has
 * OpenAI's free moderation screen it through devicebasedauth.org's
 * `POST /api/v1/openai/moderations`, paid from HashBin's own DBA balance (10 µ$ a screen) with the
 * `DBA_MODERATION_KEY` API key. It replaces the planned OpenRouter call.
 *
 * The verdict only orders the admin queue: it is kept on the dispute for administrators (never
 * shown publicly), flagged disputes sort first, and a child-safety flag raises a critical alert.
 * Nothing is removed or restored on a model's word; an administrator still decides.
 */
import { dbaIssuer } from '../auth/dba.js';
import { isText } from './publish-steps.js';
import { extractInlineContent, isInlineContent } from '../utils/hash256t.js';
import { contentStore } from '../providers/storage/index.js';

export const MODERATION_PATH = '/api/v1/openai/moderations';
/** Raises a critical alert whenever DBA refuses it. */
export const URGENT_CATEGORIES = ['sexual/minors'];
// DBA takes up to 32 strings of 32 768 characters in a 256 KiB body; the start of the content
// is enough to triage it.
const MAX_BYTES = 96 * 1024;
const ITEM_CHARS = 32_768;
const MAX_BODY = 240 * 1024;
const TIMEOUT_MS = 10_000;

/** The moderation request body for `text`, cut until it fits DBA's body limit. */
export function moderationBody(text) {
  let chars = text.length;
  for (;;) {
    const kept = text.slice(0, chars);
    const input = [];
    for (let i = 0; i < kept.length; i += ITEM_CHARS) input.push(kept.slice(i, i + ITEM_CHARS));
    const body = JSON.stringify({ input });
    if (new TextEncoder().encode(body).length <= MAX_BODY) return body;
    chars = Math.floor(chars / 2);
  }
}

/** The disputed content as text, or null when it is not text HashBin can screen. */
export async function disputedText(env, cid, contentType) {
  const type = String(contentType || 'application/octet-stream').split(';')[0].trim().toLowerCase();
  if (!isText(type)) return null;
  let bytes;
  if (isInlineContent(cid)) bytes = extractInlineContent(cid);
  else {
    const object = await contentStore(env).get(cid, { range: { offset: 0, length: MAX_BYTES } });
    if (!object) return null;
    bytes = new Uint8Array(await object.arrayBuffer());
  }
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes.slice(0, MAX_BYTES));
  return text.trim() ? text : null;
}

/** DBA's moderation answer for `text`, as the triage kept on the dispute. */
export async function screenText(env, text, now = Date.now()) {
  const issuer = dbaIssuer(env);
  const screened_at = new Date(now).toISOString();
  let response;
  try {
    response = await fetch(`${issuer}${MODERATION_PATH}`, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Authorization: `Bearer ${env.DBA_MODERATION_KEY}`, 'Content-Type': 'application/json' },
      body: moderationBody(text)
    });
  } catch {
    return { screened: false, reason: 'moderation_unavailable', screened_at };
  }
  const answer = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(answer?.refused)) {
    const code = typeof answer?.code === 'string' ? answer.code.slice(0, 64) : `dba_${response.status}`;
    return { screened: false, reason: code, screened_at };
  }
  const refused = answer.refused.filter(c => typeof c === 'string').map(c => c.slice(0, 64)).slice(0, 16);
  return { screened: true, model: String(answer.model || '').slice(0, 64), flagged: refused.length > 0, refused, threshold: answer.threshold, screened_at };
}

async function raiseAlert(env, cid, dispute, triage) {
  try {
    await env.ALERT_STORE.get(env.ALERT_STORE.idFromName('global')).fetch(new Request('https://dummy/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'dispute_triage', severity: 'critical',
        title: 'Disputed content flagged for child safety',
        message: `Moderation flagged disputed content ${cid} (${triage.refused.join(', ')}). Review it first at /admin/disputes.html.`,
        metadata: { cid, dispute_id: dispute.dispute_id, refused: triage.refused }
      })
    }));
  } catch (error) {
    console.error('Error raising dispute triage alert:', error);
  }
}

/**
 * Screen the content a new dispute names and keep the verdict on the dispute. Runs after the
 * answer (request.waitUntil); does nothing without DBA_MODERATION_KEY, for alias disputes, or for
 * content that is not text. Never throws.
 */
export async function triageDispute(env, cid, contentType, dispute) {
  try {
    if (!env.DBA_MODERATION_KEY || !dbaIssuer(env) || String(cid).startsWith('@')) return null;
    const text = await disputedText(env, cid, contentType);
    if (!text) return null;
    const triage = await screenText(env, text);
    const stub = env.DISPUTE_RECORD.get(env.DISPUTE_RECORD.idFromName(`dispute:${cid}`));
    await stub.fetch(new Request('http://internal/triage', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dispute_id: dispute.dispute_id, triage })
    }));
    if (triage.screened && triage.refused.some(c => URGENT_CATEGORIES.includes(c))) await raiseAlert(env, cid, dispute, triage);
    return triage;
  } catch (error) {
    console.error('Dispute triage failed:', error?.message);
    return null;
  }
}
