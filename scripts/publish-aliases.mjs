/**
 * Global alias commands of scripts/publish.mjs, for a grant approved with `authorize --aliases yes`:
 *
 *   node scripts/publish.mjs alias claim <name> <cid> [--years 1]   $1.00 a year from the balance
 *   node scripts/publish.mjs alias point <name> <cid>               free
 *   node scripts/publish.mjs alias sell <name> --price 1000         list it, in dollars: anyone can buy it
 *
 * The request ID of a claim comes from what it asks for, so repeating one whose answer was lost
 * is not charged twice.
 */
import { createHash } from 'node:crypto';

export const ALIAS_SCOPES = 'aliases:purchase aliases:write aliases:sell';

const USAGE = 'Usage: node scripts/publish.mjs alias claim <name> <cid> [--years 1] | point <name> <cid> | sell <name> --price <dollars>';

/** The request an alias command makes: { method, path, body }. Throws when it is incomplete. */
export function aliasRequest({ action, name, cid, options = {} }) {
  if (!name) throw new Error(USAGE);
  const path = `/api/aliases/${encodeURIComponent(name)}`;
  if (action === 'claim' && cid) {
    const years = Number(options.years ?? 1);
    if (!Number.isInteger(years) || years < 1 || years > 10) throw new Error('--years must be a whole number from 1 to 10');
    const id = createHash('sha256').update(JSON.stringify([name, cid, years])).digest('hex').slice(0, 32);
    return { method: 'POST', path: `${path}/claim`, body: { cid, years, request_id: `claim-${id}` } };
  }
  if (action === 'point' && cid) return { method: 'PUT', path: `${path}/value`, body: { cid } };
  if (action === 'sell') {
    const cents = Math.round(Number(options.price) * 100);
    if (!(cents >= 100)) throw new Error('--price must be at least 1 (dollars)');
    return { method: 'PUT', path: `${path}/listing`, body: { price_cents: cents } };
  }
  throw new Error(USAGE);
}

/** Run one alias command and return the API's answer. */
export async function runAlias({ baseUrl, getToken, fetchImpl = fetch, ...command }) {
  const { method, path, body } = aliasRequest(command);
  const response = await fetchImpl(new URL(path, baseUrl).toString(), {
    method,
    headers: { authorization: `Bearer ${await getToken()}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`alias ${command.action} ${command.name} failed (${response.status}): ${data.error || ''} ${data.message || ''}`.trim());
  return data;
}
