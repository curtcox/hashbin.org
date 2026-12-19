/**
 * Upload steps that survive a momentary Cloudflare fault ("internal error; reference = …"): the
 * ones safe to repeat are repeated, and an upload that still fails gives its charge back.
 */
import { centsToMicrodollars } from '../utils/pricing.js';
import { undoDebit } from './content.js';

const DELAYS_MS = [100, 400];
const post = (path, body) => new Request(`http://internal${path}`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
});

/** Runs `step`, which must be safe to repeat, again if it throws or answers 500. */
export async function repeated(step) {
  for (let attempt = 0; ; attempt++) {
    const last = attempt === DELAYS_MS.length;
    try {
      const result = await step();
      if (last || !(result instanceof Response) || result.status !== 500) return result;
    } catch (error) {
      if (last) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, DELAYS_MS[attempt]));
  }
}

/**
 * Debits once, however often it is repeated. When no answer says whether the debit happened, it is
 * cancelled, or given back if it did, before the failure is thrown.
 */
export async function debitUpload(profile, cost_cents, spender) {
  const charge = { amount_microdollars: centsToMicrodollars(cost_cents), spender, request_id: `upload:${crypto.randomUUID()}`, request_created_at: Date.now() };
  let failure;
  try {
    const response = await repeated(() => profile.fetch(post('/balance/debit', charge)));
    if (response.status !== 500) return response;
    failure = new Error((await response.json().catch(() => ({}))).error || 'The charge failed');
  } catch (error) { failure = error; }
  const settled = await settle(async () => {
    const response = await repeated(() => profile.fetch(post('/balance/receipt', { request_id: charge.request_id, cancel_if_missing: true })));
    if (!response.ok) throw new Error('No receipt');
    if (!(await response.json())?.cancelled) await undoDebit(profile, cost_cents, spender);
  });
  throw unsaved(failure, settled);
}

/** Runs a step that comes after the debit and before anything is recorded; a failure refunds. */
export async function orRefund(step, profile, cost_cents, spender) {
  try { return await repeated(step); } catch (error) {
    throw unsaved(error, await settle(() => undoDebit(profile, cost_cents, spender)));
  }
}

async function settle(step) {
  try { await step(); return true; } catch (error) { console.error('Upload refund failed', error.message); return false; }
}

function unsaved(error, settled) {
  console.error('Upload failed', error.message);
  return new Error(`HashBin had a temporary problem, so this was not saved${settled ? ' and you were not charged' : '. Check your balance: the charge may not have been returned'}. Try again shortly (${error.message})`);
}
