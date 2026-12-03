/**
 * POST /api/dba/leaked-keys (PUBLIC): devicebasedauth.org forwards the HashBin keys GitHub's
 * secret scanning found in public (DBA STATUS B12 GH8; DBA spec/leaked-keys.md). The body is a
 * `leaked-keys+jwt` signed with DBA's issuer key for audience hashbin.org; each `hbk_` or `hba_`
 * key whose signed route names a stored key with the same digest is revoked and labelled
 * `true_positive`, anything else `false_positive`. A leaked admin key also raises a critical alert.
 * Tokens are never logged or stored; only their digests are compared.
 */
import { dbaVerifier } from '../auth/dba.js';
import { verifyApiKey } from '../auth/download-tokens.js';
import { hashApiKey } from '../auth/utils.js';
import { verifyLeakedKeys, LEAKED_KEYS_MAX_LENGTH } from '../vendor/devicebasedauth/index.js';

const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function judge(env, entry) {
  const kind = entry.token.startsWith('hba_') ? 'admin' : entry.token.startsWith('hbk_') ? 'user' : null;
  if (!kind || !env.DOWNLOAD_TOKEN_SECRET) return 'false_positive';
  let route;
  try { route = await verifyApiKey(entry.token, env.DOWNLOAD_TOKEN_SECRET, kind === 'admin' ? 'hba' : 'hbk'); } catch { return 'false_positive'; }
  const profile = env.USER_PROFILES.get(env.USER_PROFILES.idFromName(route.u));
  const response = await profile.fetch(new Request('http://internal/leaked-key', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: kind === 'admin' ? 'admin' : 'api', key_id: route.k, key_hash: await hashApiKey(entry.token), url: entry.url })
  }));
  if (!response.ok) return undefined;
  const done = await response.json();
  if (done.revoked && kind === 'admin') await raiseAlert(env, route, entry.url);
  return done.label;
}

async function raiseAlert(env, route, url) {
  try {
    await env.ALERT_STORE.get(env.ALERT_STORE.idFromName('global')).fetch(new Request('https://dummy/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'leaked_admin_key', severity: 'critical',
        title: 'Leaked admin key revoked',
        message: `GitHub secret scanning found admin key ${route.k} in public${typeof url === 'string' && url.startsWith('https://github.com/') ? ` at ${url.slice(0, 300)}` : ''}; it has been revoked.`,
        metadata: { key_id: route.k, user_id: route.u }
      })
    }));
  } catch (error) {
    console.error('Error raising leaked key alert:', error);
  }
}

export async function handleLeakedKeys(request, env) {
  const verifier = dbaVerifier(env);
  if (!verifier) return json({ error: 'AUTH_DBA_UNAVAILABLE', message: 'DBA_ISSUER is not a valid issuer' }, 503);
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > LEAKED_KEYS_MAX_LENGTH) return json({ error: 'too_large' }, 413);
  const jws = (await request.text()).trim();
  let notice;
  const check = async force => (await verifyLeakedKeys(jws, { jwks: await verifier.jwks(force), issuer: verifier.issuer, audience: 'hashbin.org' })).payload;
  try {
    try { notice = await check(false); } catch (e) { if (e?.code !== 'unknown_kid') throw e; notice = await check(true); }
  } catch (e) {
    if (e?.code === 'jwks_unavailable') return json({ error: 'dba_unavailable' }, 503);
    return json({ error: 'invalid_notice', dba_code: e?.code, message: e?.message }, 401);
  }
  const results = [];
  for (const entry of notice.keys) {
    const label = await judge(env, entry);
    // One unjudged key leaves the whole notice for DBA (and GitHub) to send again.
    if (!label) return json({ error: 'try_again' }, 503);
    results.push({ label });
  }
  return json({ results });
}
