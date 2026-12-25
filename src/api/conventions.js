// Cross-site response conventions (devicebasedauth.org spec/conventions.md, B11 J8), applied once
// to every API response instead of in each handler. Hashbin keeps its cents fields; paid
// responses also carry µ$ (1 cent = 10,000 µ$) in fields and the standard headers, and balance
// refusals are 402 with required_microdollars and the deposit link.

import { MICRO_PER_CENT, centsToMicrodollars, priceFields } from '../utils/money.js';

const COST_FIELDS = ['charged_cents', 'cost_cents', 'price_cents'];
const BALANCE_FIELDS = ['new_balance_cents', 'balance_after_cents', 'balance_cents'];
const DEPOSIT_URL = 'https://hashbin.org/deposit.html';
export const EXPOSED_HEADERS = 'X-Cost-Microdollars, X-Balance-Microdollars';

const toHeaderObject = headers => headers instanceof Headers ? Object.fromEntries(headers) : headers;

/**
 * JSON HTTP response (`content-type: application/json`).
 * @param {unknown} body - JSON-serializable payload
 * @param {number} [status] - HTTP status code (200 when omitted)
 * @param {HeadersInit} [headers] - Optional extra response headers
 * @returns {Response}
 */
export function jsonResponse(body, status = 200, headers) {
  return Response.json(body, headers ? { status, headers } : { status });
}

/**
 * Non-cacheable JSON HTTP response (`Cache-Control: no-store`).
 * @param {unknown} body - JSON-serializable payload
 * @param {number} [status] - HTTP status code (200 when omitted)
 * @param {HeadersInit} [headers] - Optional extra response headers
 * @returns {Response}
 */
export function jsonNoStore(body, status = 200, headers) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...toHeaderObject(headers) } });
}

/**
 * Private non-cacheable JSON HTTP response (`Cache-Control: private, no-store`).
 * @param {unknown} body - JSON-serializable payload
 * @param {number} [status] - HTTP status code (200 when omitted)
 * @param {HeadersInit} [headers] - Optional extra response headers
 * @returns {Response}
 */
export function jsonPrivate(body, status = 200, headers) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', ...toHeaderObject(headers) } });
}

/**
 * Standard JSON error response `{ error, message?, ...extra }`.
 * @param {number} status - HTTP error status code
 * @param {string} error - Machine-readable error code or title
 * @param {string} [message] - Human-readable error explanation
 * @param {object} [extra] - Additional response fields
 * @returns {Response}
 */
export function jsonError(status, error, message, extra) {
  return jsonResponse({ error, ...(message !== undefined ? { message } : {}), ...extra }, status);
}

/**
 * Parse a JSON request body, returning `{ body }` or `{ errorResponse }` with 400 on invalid JSON.
 * @param {Request} request - Incoming HTTP request
 * @param {string} [message] - Optional error message
 * @returns {Promise<{ body?: unknown, errorResponse?: Response }>}
 */
export async function parseJsonBody(request, message) {
  try {
    return { body: await request.json() };
  } catch {
    return { errorResponse: jsonError(400, 'Invalid request body', message) };
  }
}

/**
 * Standard 401 JSON response for handlers requiring authentication.
 * @returns {Response}
 */
export function unauthorizedResponse() {
  return jsonError(401, 'Unauthorized', 'Authentication required');
}

/**
 * Standard insufficient-balance JSON response (upgraded to 402 by withConventions).
 * @param {number} balanceCents - Current user balance in cents
 * @param {{ required: number, shortfall: number }} balanceCheck - Result of checkBalanceSufficient
 * @param {string} message - Human-readable shortfall explanation
 * @returns {Response}
 */
export function insufficientBalanceResponse(balanceCents, balanceCheck, message) {
  return jsonResponse({
    error: 'insufficient_balance',
    message,
    required_cents: balanceCheck.required,
    balance_cents: balanceCents,
    shortfall_cents: balanceCheck.shortfall,
    deposit_url: '/balance/deposit'
  }, 400);
}

const firstNumber = (body, fields) => {
  // Cents may be fractional now that prices are whole µ$ (src/pricing/).
  for (const field of fields) if (Number.isFinite(body[field])) return body[field];
  return null;
};

/** A refusal on any route, or a success on a route declared `billable` in API_ROUTES. */
function candidate(response, billable) {
  if (!(response.headers.get('content-type') || '').includes('application/json')) return false;
  return response.status === 400 || response.status === 402 || (billable && response.ok);
}

/**
 * Add `X-Cost-Microdollars` / `X-Balance-Microdollars` and `*_microdollars` fields to a paid
 * response, and make a balance refusal a 402 with `required_microdollars` and `links.deposit`.
 * Only `billable` routes' fields are read as charges (quotes elsewhere also say `cost_cents`).
 * Responses without a charge or balance refusal pass through unchanged.
 */
export async function withConventions(response, billable = false) {
  if (!candidate(response, billable)) return response;
  let body;
  try { body = await response.clone().json(); } catch { return response; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return response;
  const refusal = body.error === 'insufficient_balance' || body.code === 'insufficient_balance';
  const cost = refusal || !billable || body.dry_run === true ? null : firstNumber(body, COST_FIELDS);
  if (!refusal && cost === null) return response;
  const headers = new Headers(response.headers);
  const balance = firstNumber(body, BALANCE_FIELDS);
  if (refusal) {
    const required = Number.isFinite(body.required_cents) ? centsToMicrodollars(body.required_cents) : null;
    if (required !== null) {
      body.required_microdollars ??= required;
      body.required_cents = Math.ceil(required / MICRO_PER_CENT);
    }
    if (Number.isFinite(body.shortfall_cents)) body.shortfall_cents = priceFields(body.shortfall_cents).cost_cents;
    body.code ??= 'insufficient_balance';
    body.links = { deposit: DEPOSIT_URL, ...(body.links && typeof body.links === 'object' ? body.links : {}) };
  } else {
    // Handlers add up exact prices, a fraction of a cent; clients get whole cents and the exact µ$.
    const price = priceFields(cost);
    body.cost_microdollars ??= price.cost_microdollars;
    if (Number.isFinite(body.cost_cents)) body.cost_cents = priceFields(body.cost_cents).cost_cents;
    headers.set('X-Cost-Microdollars', String(body.cost_microdollars));
  }
  if (balance !== null) {
    body.balance_microdollars ??= centsToMicrodollars(balance);
    // Refusals compare exact balances; the cents field stays whole, rounded down.
    if (Number.isFinite(body.balance_cents)) body.balance_cents = Math.floor(body.balance_cents);
    headers.set('X-Balance-Microdollars', String(body.balance_microdollars));
  }
  headers.delete('content-length');
  return Response.json(body, { status: refusal ? 402 : response.status, statusText: refusal ? 'Payment Required' : response.statusText, headers });
}
