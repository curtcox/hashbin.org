/**
 * MCP tools for the account routes docs/mcp-coverage.md marked as gaps (task ^mcp-gaps): balance
 * history, availability, extending retention, buying download allowances, reading one alias,
 * pointing a global alias, and listing suppliers. Like every tool, each runs its API route
 * in-process as the caller (src/api-routes.js invokeRoute), so it needs that route's scope and keeps
 * its caveats, spend cap and price. The two paid tools answer a dry run with the route's price.
 */
import { calculateRetentionMicrodollars } from '../utils/pricing.js';
import { centsToMicrodollars } from '../utils/money.js';
import { MINIMUM_MTBR_MS, bandwidthPriceCents } from '../utils/rate-limit-pricing.js';
import { ALIAS, CID, INLINE_BYTES, object, paid, query, read } from './mcp-schema.js';

const MAX_SECONDS = 10 * 366 * 24 * 60 * 60;
const json = (body, headers) => ({ body: JSON.stringify(body), headers: { 'content-type': 'application/json', ...headers } });

/** The content's size from its public details, or a quote error. */
async function contentSize(invoke, cid) {
  const response = await invoke('GET', `/api/content/${cid}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) return { error: body.error || 'content_not_found', message: body.message || `No content ${cid}` };
  return { size: Number(body.size_bytes ?? body.size) };
}

export const ACCOUNT_TOOLS = [
  {
    name: 'balance_history', title: 'Balance history', scope: 'transactions:read', thirdParty: [], annotations: read,
    description: 'List your balance history (deposits, uploads, extensions, downloads, alias charges), newest first. Answers next_cursor for the next page. Requires transactions:read.',
    inputSchema: object({
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
      cursor: { type: 'string', maxLength: 32, pattern: '^[0-9]+$', description: 'next_cursor from the previous page' },
      type: { type: 'string', maxLength: 64, pattern: '^[a-z_]+$', description: 'Only this kind of entry, such as deposit or upload' }
    }),
    call: (a, invoke) => invoke('GET', `/api/balance/history?${query(a)}`)
  },
  {
    name: 'list_availability', title: 'List availability', scope: 'availability:read', thirdParty: [], annotations: read,
    description: 'How often each file you paid for was served or refused in the last 7 days, with its download allowance and what covering the refusals would cost. Counts are lower bounds. Requires availability:read.',
    inputSchema: object({
      sort: { type: 'string', enum: ['last_paid_at', 'limited_fraction', 'limited', 'served', 'projected_exhaustion_at'], default: 'last_paid_at' },
      order: { type: 'string', enum: ['asc', 'desc'] },
      role: { type: 'string', enum: ['upload', 'extension', 'bandwidth', 'funded'], description: 'Only files you paid for this way' },
      limited_only: { type: 'boolean', description: 'Only files with more than 10% of requests refused' },
      limit: { type: 'integer', minimum: 1, maximum: 50, default: 50 },
      offset: { type: 'integer', minimum: 0, maximum: 10000, default: 0 }
    }),
    call: (a, invoke) => invoke('GET', `/api/user/availability?${query(a)}`)
  },
  {
    name: 'extend_content', title: 'Extend retention', scope: 'content:extend', thirdParty: [], annotations: paid,
    description: 'Keep content longer by buying more months of retention, paid from your balance. Set max_cost_cents to refuse a higher price. Answers the new expiry and cost. Requires content:extend.',
    inputSchema: object({
      cid: CID,
      months: { type: 'integer', minimum: 1, maximum: 120, description: 'Months to add' },
      max_cost_cents: { type: 'integer', minimum: 0, maximum: 100000000, description: 'Refuse (409 max_cost_exceeded) if it would cost more' }
    }, ['cid', 'months']),
    call: (a, invoke) => invoke('POST', `/api/content/${a.cid}/extend`, json({ months_to_add: a.months, ...(a.max_cost_cents === undefined ? {} : { max_cost_cents: a.max_cost_cents }) })),
    // The extension's price, as the extend route computes it from the content's size.
    dryRun: async (a, invoke) => {
      const { size, error, message } = await contentSize(invoke, a.cid);
      if (error) return { error, message };
      return { operation: 'extend_content', price_microdollars: size <= INLINE_BYTES ? 0 : calculateRetentionMicrodollars(size, a.months) };
    }
  },
  {
    name: 'buy_download_allowance', title: 'Buy a download allowance', scope: 'ratelimit:purchase', thirdParty: [], annotations: paid,
    description: `Buy a download allowance for content, paid from your balance: up to one download every min_time_between_requests_ms (at least ${MINIMUM_MTBR_MS}) for duration_seconds, which may not pass the content's expiry. Inline content (64 bytes or less) needs none. Requires ratelimit:purchase.`,
    inputSchema: object({
      cid: CID,
      min_time_between_requests_ms: { type: 'integer', minimum: MINIMUM_MTBR_MS, maximum: MAX_SECONDS * 1000 },
      duration_seconds: { type: 'integer', minimum: 1, maximum: MAX_SECONDS }
    }, ['cid', 'min_time_between_requests_ms', 'duration_seconds']),
    call: (a, invoke) => invoke('POST', '/api/content/rate-limit/purchase', json({ cid: a.cid, min_time_between_requests_ms: a.min_time_between_requests_ms, duration_seconds: a.duration_seconds })),
    // Every download costs the same whatever the size (src/utils/rate-limit-pricing.js).
    dryRun: async (a, invoke) => {
      const { size, error, message } = await contentSize(invoke, a.cid);
      if (error) return { error, message };
      if (size <= INLINE_BYTES) return { error: 'inline_content', message: 'Inline content (64 bytes or less) has no download limits' };
      const requests = Math.floor(a.duration_seconds / (a.min_time_between_requests_ms / 1000));
      if (requests < 1) return { error: 'invalid_arguments', message: 'duration_seconds must be at least min_time_between_requests_ms' };
      return { operation: 'buy_download_allowance', max_requests: requests, price_microdollars: centsToMicrodollars(bandwidthPriceCents(requests)) };
    }
  },
  {
    name: 'get_alias', title: 'Get an alias', scope: 'aliases:read', thirdParty: [], annotations: read,
    description: 'Read where one of your personal aliases (or one shared with you) points right now, with its recent history. Requires aliases:read.',
    inputSchema: object({ name: ALIAS }, ['name']),
    call: (a, invoke) => invoke('GET', `/api/user/aliases/personal/${a.name}`)
  },
  {
    name: 'set_global_alias', title: 'Point a global alias', scope: 'aliases:write', thirdParty: [],
    description: 'Point a global alias you own at a cid, replacing what it showed before. Free; buying and renewing stay outside MCP. Requires aliases:write.',
    inputSchema: object({ name: { ...ALIAS, description: 'Global alias name' }, cid: CID }, ['name', 'cid']),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    call: (a, invoke) => invoke('PUT', `/api/aliases/${a.name}/value`, json({ cid: a.cid }))
  },
  {
    name: 'list_suppliers', title: 'List suppliers', scope: 'suppliers:read', thirdParty: [], annotations: read,
    description: 'List the alternate suppliers you registered, with their verification status. Requires suppliers:read.',
    inputSchema: object(),
    call: (a, invoke) => invoke('GET', '/api/suppliers')
  }
];
