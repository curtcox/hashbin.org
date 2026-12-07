/** Authenticated operator calls only to the configured, pinned DBA issuer. */
import { dbaIssuer } from '../auth/dba.js';

export class CircleProviderError extends Error {
  constructor(code, status = 503) { super(code); this.code = code; this.status = status; }
}

export async function circleProvider(env, path, body, issuer = dbaIssuer(env)) {
  if (!issuer || issuer !== dbaIssuer(env) || !env.DBA_API_KEY) throw new CircleProviderError('circle_provider_unavailable');
  let response, value;
  try {
    response = await fetch(`${issuer}/api/v1/service-circles/${path}`, { method: 'POST', headers: { Authorization: `ApiKey ${env.DBA_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(15000) });
    const reader = response.body.getReader(), chunks = []; let size = 0;
    for (;;) {
      const { done, value: bytes } = await reader.read(); if (done) break;
      size += bytes.length; if (size > 16384) { await reader.cancel(); throw new Error('too large'); } chunks.push(bytes);
    }
    const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder().decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
  } catch { throw new CircleProviderError('circle_provider_unavailable'); }
  if (response.status !== 200) throw new CircleProviderError(response.status === 404 ? 'circle_status_unknown' : 'circle_provider_unavailable');
  return value;
}

export async function circleQuote(env) {
  const quote = await circleProvider(env, 'bind?dry_run=1', {});
  if (quote.dry_run !== true || quote.op !== 'trust_change' || !Number.isSafeInteger(quote.price_microdollars) || quote.price_microdollars < 0) throw new CircleProviderError('circle_price_unavailable');
  return quote.price_microdollars;
}
