/**
 * Retention quotes, and what the old payment routes answer now that money is in tally.
 * HashBin no longer takes card payments: deposits are made at tally (the ledger shared with
 * devicebasedauth.org, cronly.org and subetha.us), and donations went with them (tally T11).
 */

import { COST_POLICY } from '../utils/cost-policy.js';
import { calculateRetentionCost, formatCents } from '../utils/pricing.js';
import { topupUrl } from '../durable-objects/tally.js';

/**
 * POST /api/balance/deposit and POST /api/donate/cid/{cid}: gone (410), saying where money goes in now.
 * @param {Request} _request
 * @param {object} env
 */
export async function handleMoneyMoved(_request, env) {
  return Response.json({
    error: 'deposits_moved',
    message: 'Add money at tally, shared by devicebasedauth.org, hashbin.org, cronly.org and subetha.us. Paying on hashbin needs a linked devicebasedauth.org account.',
    topup_url: topupUrl(env)
  }, { status: 410 });
}

/**
 * POST /api/payments/calculate: the cost of keeping `size_bytes` for `retention_months`.
 */
export async function handleCalculateRetention(request, env) {
  try {
    const data = await request.json();
    const size_bytes = data.size_bytes;
    const retention_months = data.retention_months;

    if (!size_bytes || size_bytes < 0) {
      return new Response(
        JSON.stringify({
          error: 'Invalid size',
          message: 'Size must be a positive number'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    if (!Number.isInteger(retention_months) || retention_months < 1 || retention_months > COST_POLICY.maxRetentionMonths) {
      return new Response(
        JSON.stringify({
          error: 'Invalid retention',
          message: 'Retention must be 1–120 whole months'
        }),
        {
          status: 400,
          headers: { 'content-type': 'application/json' }
        }
      );
    }

    const cost_cents = calculateRetentionCost(size_bytes, retention_months);

    return new Response(
      JSON.stringify({
        size_bytes: size_bytes,
        retention_months: retention_months,
        cost_cents: cost_cents,
        cost_formatted: formatCents(cost_cents)
      }),
      {
        status: 200,
        headers: { 'content-type': 'application/json' }
      }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: 'Calculation failed',
        message: error.message
      }),
      {
        status: 400,
        headers: { 'content-type': 'application/json' }
      }
    );
  }
}
