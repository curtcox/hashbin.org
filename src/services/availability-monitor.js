// Hourly check that availability counts (S23) agree with the 1% download sample: a gap of more
// than 20% on a busy file means reports are being lost or counted twice.
// todo/availability_stats.md section 6.
import { isInlineContent } from '../utils/hash256t.js';
import { contentMetadata } from '../durable-objects/clients/content-metadata.js';

const API = 'https://api.cloudflare.com/client/v4';
// At 1% sampling, 10,000 requests give about 100 samples: a sampling error near 10%.
export const MIN_SAMPLED_REQUESTS = 10000;
export const MAX_DIVERGENCE = 0.2;
const COUNTED_STATUSES = "'200','429','404','451','503'";

/** Format a Date as a Cloudflare Analytics Engine SQL UTC timestamp (`YYYY-MM-DD HH:MM:SS`). */
export const sqlTimestamp = date => date.toISOString().replace('T', ' ').slice(0, 19);

/** Execute a SQL query against Cloudflare Analytics Engine for the configured account. */
export function queryAnalyticsSql(env, sql) {
  return fetch(`${API}/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/analytics_engine/sql`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CLOUDFLARE_ANALYTICS_TOKEN}` },
    body: sql,
    signal: AbortSignal.timeout(15000)
  });
}

/**
 * Compares the last complete UTC hour's reported counts with the sample for the busiest files.
 * @param {object} env Worker bindings (analytics token and account, CONTENT_METADATA)
 * @param {Date} now the check runs for the UTC hour before this
 * @returns {Promise<Array<{cid: string, hour: string, sampled: number, reported: number, divergence: number}>>} the files that diverge
 */
export async function availabilityDivergence(env, now = new Date()) {
  if (!env.CONTENT_METADATA || !env.CLOUDFLARE_ANALYTICS_TOKEN || !env.CLOUDFLARE_ACCOUNT_ID) return [];
  const end = new Date(Math.floor(now.getTime() / 3600000) * 3600000), start = new Date(end.getTime() - 3600000);
  const response = await queryAnalyticsSql(
    env,
    `SELECT blob1 AS cid, SUM(_sample_interval * double1) AS requests FROM hashbin_downloads WHERE timestamp >= toDateTime('${sqlTimestamp(start)}') AND timestamp < toDateTime('${sqlTimestamp(end)}') AND blob2 IN (${COUNTED_STATUSES}) GROUP BY cid ORDER BY requests DESC LIMIT 5 FORMAT JSON`
  );
  if (!response.ok) throw new Error(`Download analytics HTTP ${response.status}`);
  const rows = (await response.json()).data;
  if (!Array.isArray(rows)) throw new Error('Download analytics unavailable');
  const hour = start.toISOString().slice(0, 13);
  const diverging = [];
  for (const row of rows) {
    const sampled = Number(row.requests);
    if (!(sampled >= MIN_SAMPLED_REQUESTS) || typeof row.cid !== 'string' || isInlineContent(row.cid)) continue;
    const stats = await contentMetadata(env, row.cid).getAvailabilityStats('hourly');
    if (!stats.ok) continue;
    const bucket = (await stats.json()).series?.find(entry => entry.at === hour);
    const reported = bucket ? bucket.served + bucket.limited + bucket.unavailable : 0;
    const divergence = Math.abs(reported - sampled) / sampled;
    if (divergence > MAX_DIVERGENCE) diverging.push({ cid: row.cid, hour, sampled: Math.round(sampled), reported, divergence });
  }
  return diverging;
}
