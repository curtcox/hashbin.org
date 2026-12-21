/**
 * Provenance statements on content (devicebasedauth.org STATUS B17 VX12, its spec/provenance.md).
 *
 * A publisher attaches a statement devicebasedauth.org signed: that their DBA account put content
 * with this SHA-256 on hashbin.org, where it came from (a GitHub Actions run, a commit, a Claude
 * artifact, a OneDrive file at a version, …) and how DBA knows it. HashBin verifies it once, here,
 * against DBA's JWKS, this site, the stored bytes' SHA-256 and the publisher's linked DBA account,
 * and keeps the result: statements do not expire, but issuer keys leave the JWKS after rotation.
 *
 * - POST   /api/content/:cid/provenance        { statement }  (the publisher, content:write, the provenance SKU;
 *                                                 the same statement again is free)
 * - GET    /api/content/:cid/provenance        public: the kept statements, re-checkable by anyone
 * - DELETE /api/content/:cid/provenance/:jti   (the publisher)
 */
import { authenticate } from '../auth/middleware.js';
import { spenderOf } from '../auth/scopes.js';
import { DBA_AUDIENCE, dbaVerifier } from '../auth/dba.js';
import { decodeJws, verifyProvenance, provenanceMadeWith, VerificationError } from '../vendor/devicebasedauth/index.js';
import { extractInlineContent, isInlineContent } from '../utils/hash256t.js';
import { PRICE_MICRODOLLARS } from '../pricing/skus.js';
import { contentStore } from '../providers/storage/index.js';
import { microdollarsToCents } from '../utils/money.js';

// Generated price in µ$ (src/pricing/skus.js).
export const PROVENANCE_PRICE_MICRODOLLARS = PRICE_MICRODOLLARS.provenance;
const MAX_STATEMENT_CHARS = 8192;

export class ProvenanceError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const guarded = handler => async (...args) => {
  try { return await handler(...args); }
  catch (e) { if (e instanceof ProvenanceError) return json({ error: e.code, message: e.message }, e.status); throw e; }
};
const profile = (env, userId) => env.USER_PROFILES.get(env.USER_PROFILES.idFromName(userId));
const call = async (env, userId, path, method = 'GET', body) =>
  (await profile(env, userId).fetch(new Request(`https://internal${path}`, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }))).json();

async function metadataOf(env, cid) {
  const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid)).fetch(new Request('http://internal/content'));
  if (!response.ok) throw new ProvenanceError(404, 'content_not_found', 'No such content');
  return response.json();
}

const hex = buffer => [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');

/** SHA-256 of the stored bytes; streamed through DigestStream on Workers (uploads reach 90 MB). */
export async function contentSha256(env, cid) {
  if (isInlineContent(cid)) return hex(await crypto.subtle.digest('SHA-256', extractInlineContent(cid)));
  const object = await contentStore(env).get(cid);
  if (!object) throw new ProvenanceError(404, 'content_not_found', 'The content is not stored');
  if (typeof crypto.DigestStream === 'function' && object.body) {
    const digest = new crypto.DigestStream('SHA-256');
    await object.body.pipeTo(digest);
    return hex(await digest.digest);
  }
  return hex(await crypto.subtle.digest('SHA-256', await object.arrayBuffer()));
}

/** The public form of a kept statement: what the page shows, plus the JWS for anyone to check again. */
export function statementView({ statement, payload, verified_at: verifiedAt }) {
  const { kind, asserted_by: assertedBy, ...members } = payload.source;
  return {
    jti: payload.jti, kind, asserted_by: assertedBy, source: members,
    // `publisher` sources are the publisher's claim; DBA checked only their format.
    source_verified: assertedBy !== 'publisher', made_with: provenanceMadeWith(payload),
    publisher: payload.sub, signed_at: payload.iat, verified_at: verifiedAt, content: payload.content, statement
  };
}

export const handleAttachProvenance = guarded(async (request, env, cid) => {
  const auth = await authenticate(request, env);
  const userId = auth.user.userId;
  const body = await request.json().catch(() => null);
  const statement = body?.statement;
  if (typeof statement !== 'string' || !statement || statement.length > MAX_STATEMENT_CHARS) throw new ProvenanceError(400, 'invalid_statement', 'Send { "statement": "<the compact JWS from devicebasedauth.org POST /api/v1/provenance>" }');
  const metadata = await metadataOf(env, cid);
  if (metadata.uploader_id !== userId) throw new ProvenanceError(403, 'not_publisher', 'Only the content’s publisher can attach provenance to it');
  const link = (await call(env, userId, '/dba/link')).link;
  if (!link?.account) throw new ProvenanceError(409, 'dba_not_linked', 'Link this account to devicebasedauth.org first: statements name the DBA account that published');
  const { entry, added } = await keepStatement(env, userId, link.account, cid, statement, async statementId => {
    const charged = await profile(env, userId).fetch(new Request('https://internal/balance/debit', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ amount_microdollars: PROVENANCE_PRICE_MICRODOLLARS, request_id: `provenance:${cid}:${statementId}`, request_created_at: Date.now(), spender: spenderOf(auth) }) }));
    if (!charged.ok) { const error = await charged.json().catch(() => ({})); throw new ProvenanceError(charged.status === 402 ? 402 : charged.status, error.error || 'payment_failed', error.message || 'Could not charge the balance'); }
  });
  return json({ cid, ...statementView(entry), added, cost_cents: added ? microdollarsToCents(PROVENANCE_PRICE_MICRODOLLARS) : 0, cost_microdollars: added ? PROVENANCE_PRICE_MICRODOLLARS : 0 }, added ? 201 : 200);
});

/**
 * Verify a statement for content `cid` published by `userId`, whose linked devicebasedauth.org
 * account is `dbaAccount`, against DBA's keys, this site and the stored bytes, and keep it.
 * `charge(jti)` runs before a statement not yet kept is stored (and may throw to refuse).
 */
export async function keepStatement(env, userId, dbaAccount, cid, statement, charge) {
  const verifier = dbaVerifier(env);
  if (!verifier) throw new ProvenanceError(503, 'dba_unavailable', 'devicebasedauth.org is not configured here');
  // The same statement again is free, so answer it from what is kept, before reading and hashing
  // the content (up to 90 MB) or fetching keys: those bytes were verified when first kept.
  let claimed;
  try { claimed = decodeJws(statement, MAX_STATEMENT_CHARS).payload?.jti; } catch { claimed = undefined; }
  const keptStatements = async () => (await call(env, userId, `/provenance/${encodeURIComponent(cid)}`)).statements || [];
  if (typeof claimed === 'string') {
    const same = (await keptStatements()).find(e => e.payload.jti === claimed && e.statement === statement && e.payload.sub === dbaAccount);
    if (same) return { entry: same, added: false };
  }
  const sha256 = await contentSha256(env, cid);
  let payload;
  const check = async force => (await verifyProvenance(statement, { jwks: await verifier.jwks(force), issuer: verifier.issuer, audience: DBA_AUDIENCE, sha256 })).payload;
  try {
    try { payload = await check(false); }
    catch (e) { if (e?.code !== 'unknown_kid') throw e; payload = await check(true); }
  } catch (e) {
    if (e?.code === 'jwks_unavailable') throw new ProvenanceError(503, 'dba_unavailable', 'devicebasedauth.org keys could not be fetched; try again shortly');
    if (e instanceof VerificationError) throw new ProvenanceError(e.code === 'wrong_content' ? 409 : 400, `provenance_${e.code}`, e.message);
    throw e;
  }
  if (payload.sub !== dbaAccount) throw new ProvenanceError(403, 'wrong_publisher', 'The statement names another devicebasedauth.org account than the one linked to yours');
  const kept = (await keptStatements()).find(e => e.payload.jti === payload.jti);
  if (kept) return { entry: kept, added: false };
  await charge(payload.jti);
  const entry = { statement, payload, verified_at: Date.now() };
  const saved = await call(env, userId, `/provenance/${encodeURIComponent(cid)}`, 'POST', entry);
  return { entry, added: saved.added };
}

export const handleGetProvenance = guarded(async (request, env, cid) => {
  const { uploader_id: uploader } = await metadataOf(env, cid);
  const statements = uploader ? (await call(env, uploader, `/provenance/${encodeURIComponent(cid)}`)).statements : [];
  return json({ cid, issuer: dbaVerifier(env)?.issuer ?? null, statements: (statements || []).map(statementView) });
});

export const handleDeleteProvenance = guarded(async (request, env, cid, jti) => {
  const auth = await authenticate(request, env);
  const metadata = await metadataOf(env, cid);
  if (metadata.uploader_id !== auth.user.userId) throw new ProvenanceError(403, 'not_publisher', 'Only the content’s publisher can remove its provenance');
  const result = await call(env, auth.user.userId, `/provenance/${encodeURIComponent(cid)}/${encodeURIComponent(jti)}`, 'DELETE');
  return result.removed ? json({ removed: true }) : json({ error: 'not_found', message: 'No such statement on this content' }, 404);
});
