/**
 * Records platform statistics. A failure here is logged and never fails the request it counts.
 */
import { platformStats } from '../durable-objects/clients/platform-stats.js';

async function record(name, send) {
  try {
    const response = await send();
    if (!response.ok) throw new Error(`status ${response.status}`);
  } catch (error) {
    console.error(`Failed to record ${name}:`, error);
  }
}

/** Count one new file. */
export const recordContentUpload = (env, sizeBytes, inline = false) =>
  record('upload', () => platformStats(env).recordUpload({ size_bytes: sizeBytes, inline }));

/** Count one download this Worker served (256t.us serves production's and does not report them). */
export const recordContentDownload = env => record('download', () => platformStats(env).recordDownload());

/**
 * Count one balance charge as revenue, for the statistics, cost monitor and published books.
 * @param {object} env Worker environment
 * @param {'upload_payment'|'cid_extension'|'rate_limit_purchase'} type What was bought
 * @param {number} amountCents The charge, in cents; nothing is recorded for a free one
 */
export async function recordPayment(env, type, amountCents) {
  if (amountCents > 0) await record(type, () => platformStats(env).recordPayment({ type, amount_cents: amountCents }));
}
