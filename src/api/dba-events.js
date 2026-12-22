/**
 * POST /api/dba/events: devicebasedauth.org's revocation webhook (spec/events.md there).
 * Registered on the hashbin.org audience as https://hashbin.org/api/dba/events.
 *
 * The body is an issuer-signed JWS checked against the same JWKS as credentials, so the route
 * is public: anyone may post, but only DBA can sign. A credentials.revoked event is applied to
 * this isolate's verifier at once and recorded in DbaRevocations for every other isolate,
 * renewal and download (src/auth/dba-auth.js). Answering anything but 2xx makes DBA retry.
 */

import { dbaVerifier } from '../auth/dba.js';
import { forgetPushedDbaRevocations } from '../auth/dba-auth.js';
import { jsonNoStore as json } from './conventions.js';
import { userProfile } from '../durable-objects/clients/user-profile.js';
import { dbaLinks } from '../durable-objects/clients/dba-links.js';
import { dbaRevocations } from '../durable-objects/clients/dba-revocations.js';
import { KIB } from '../utils/units.js';

const MAX_EVENT_BYTES = 64 * KIB;

/** Validate DBA verifier configuration and read a bounded text webhook body. */
export async function readDbaWebhookBody(request, env, maxBytes, { trim = false, checkBodyLength = false } = {}) {
  const verifier = dbaVerifier(env);
  if (!verifier) return { errorResponse: json({ error: 'AUTH_DBA_UNAVAILABLE', message: 'DBA_ISSUER is not a valid issuer' }, 503) };
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { errorResponse: json({ error: 'too_large' }, 413) };
  const raw = await request.text();
  if (checkBodyLength && raw.length > maxBytes) return { errorResponse: json({ error: 'too_large' }, 413) };
  return { verifier, body: trim ? raw.trim() : raw };
}

/**
 * Verify and apply one webhook event. Answers 204 when applied.
 */
export async function handleDbaEvent(request, env) {
  const loaded = await readDbaWebhookBody(request, env, MAX_EVENT_BYTES, { checkBodyLength: true });
  if (loaded.errorResponse) return loaded.errorResponse;
  const { verifier, body } = loaded;

  const result = await verifier.handleEvent(body);
  if (!result.ok) return json({ error: 'invalid_event', dba_code: result.code, message: result.message }, result.status);

  if (result.type === 'credentials.revoked' && !result.duplicate) {
    if (!env.DBA_REVOCATIONS) return json({ error: 'not_configured', message: 'DBA_REVOCATIONS is not bound' }, 503);
    const recorded = await dbaRevocations(env).revoke({
      credentials: result.payload.credentials.map(({ cid, exp, status }) => ({ cid, exp, status }))
    }).catch(() => null);
    if (!recorded?.ok) return json({ error: 'unavailable', message: 'Could not record the revocation; retry' }, 503);
    forgetPushedDbaRevocations();
  }
  // Site-event consent (DBA B11 J7): applied only to the HashBin user this DBA account is linked to.
  if (result.type === 'events.consent') {
    const { account, types, version } = result.payload;
    try {
      if (env.DBA_LINKS && env.USER_PROFILES) {
        const link = await dbaLinks(env, account).getLink();
        if (link.ok) {
          const { user_id: userId } = await link.json();
          const applied = await userProfile(env, userId).siteEvents('consent', { method: 'POST', body: { dba_account: account, types, version } });
          if (!applied.ok) throw new Error('not recorded');
        } else await link.body?.cancel();
      }
    } catch { return json({ error: 'unavailable', message: 'Could not record the consent; retry' }, 503); }
  }
  return new Response(null, { status: 204 });
}
