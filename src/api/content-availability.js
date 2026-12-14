// How much of a file's traffic 256t.us served versus refused with 429, and why (S23,
// todo/availability_stats.md sections 2 and 3). Totals are public; the hourly and daily series
// and what covering the refusals would have cost are for people who paid to store or serve it.
import { isInlineContent } from '../utils/hash256t.js';
import { bandwidthPriceCents } from '../utils/rate-limit-pricing.js';

const CID = /^[A-Za-z0-9_-]{8,94}$/;
const ROLES = ['upload', 'extension', 'bandwidth', 'funded'];
const SORTS = ['last_paid_at', 'limited_fraction', 'limited', 'served', 'projected_exhaustion_at'];
// Sorting by numbers asks every file's ContentMetadata, so it considers this many newest payments.
export const AVAILABILITY_WINDOW = 100;

async function stats(env, cid, series = null) {
  const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid))
    .fetch(new Request(`https://internal/availability/stats${series ? `?series=${series}` : ''}`));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Availability unavailable');
  return response.json();
}

// Bandwidth fixes only allowance and brake refusals; requester and budget limits are the requester's.
const costToCover = stats => ({ '7d_limited_requests': stats.fixable_limited_7d, price_cents: bandwidthPriceCents(stats.fixable_limited_7d) });

/**
 * The files a user paid to store or serve, from both indexes, newest payment first.
 * @param {object} env Worker bindings
 * @param {string} userId the account
 * @param {string|null} cid only this CID, if given
 */
export async function paidContent(env, userId, cid = null) {
  const query = cid ? `?cid=${encodeURIComponent(cid)}` : '';
  const [paid, funded] = await Promise.all([
    env.PAYMENT_RECORDS.get(env.PAYMENT_RECORDS.idFromName(userId)).fetch(new Request(`https://internal/paid-content${query}`)),
    env.USER_PROFILES.get(env.USER_PROFILES.idFromName(userId)).fetch(new Request(`https://internal/download/funded-content${query}`))
  ]);
  if (!paid.ok) throw new Error('Paid content unavailable');
  const byCid = new Map();
  for (const item of [...(await paid.json()).items, ...(funded.ok ? (await funded.json()).items : [])]) {
    const prior = byCid.get(item.cid);
    byCid.set(item.cid, prior ? { ...prior, roles: [...new Set([...prior.roles, ...item.roles])].sort(),
      first_paid_at: prior.first_paid_at < item.first_paid_at ? prior.first_paid_at : item.first_paid_at,
      last_paid_at: prior.last_paid_at > item.last_paid_at ? prior.last_paid_at : item.last_paid_at } : item);
  }
  return [...byCid.values()].sort((a, b) => a.last_paid_at < b.last_paid_at ? 1 : a.last_paid_at > b.last_paid_at ? -1 : 0);
}

/**
 * GET /api/content/:cid/availability (public). Counts come from the 256t.us Worker in batches,
 * so they are lower bounds; the zone firewall's 429s never reach it and are not counted.
 */
export async function handleGetAvailability(request, env, cid) {
  if (!CID.test(cid)) return Response.json({ error: 'Invalid CID' }, { status: 400 });
  if (isInlineContent(cid)) {
    return Response.json({ error: 'not_tracked', message: 'Inline content has no download allowance; it is only limited per requester.' }, { status: 404 });
  }
  const userId = request?.user?.userId;
  const payer = userId ? (await paidContent(env, userId, cid).catch(() => [])).length > 0 : false;
  const series = payer && ['hourly', 'daily'].includes(new URL(request.url).searchParams.get('series'))
    ? new URL(request.url).searchParams.get('series') : null;
  let result;
  try { result = await stats(env, cid, series); }
  catch { return Response.json({ error: 'Availability unavailable' }, { status: 503 }); }
  if (!result) return Response.json({ error: 'Content not found' }, { status: 404 });
  return Response.json({
    cid,
    counted_since: result.counted_since,
    windows: result.windows,
    allowance: result.allowance,
    ...(payer ? { cost_to_cover: costToCover(result), ...(series ? { series: result.series } : {}) } : {}),
    waf_counted: false,
    lower_bound: true
  }, { headers: { 'Cache-Control': userId ? 'private, no-store' : 'public, max-age=60' } });
}

const sortValue = (item, sort) => sort === 'last_paid_at' ? item.last_paid_at
  : sort === 'projected_exhaustion_at' ? item.allowance?.projected_exhaustion_at ?? null
  : item.window?.[sort] ?? null;

/**
 * GET /api/user/availability (availability:read): the 7-day numbers for each file the user paid
 * to store or serve. Query: sort, order (asc|desc), role, limited_only, limit (≤ 50), offset.
 */
export async function handleGetUserAvailability(request, env) {
  const params = new URL(request.url).searchParams;
  const sort = params.get('sort') || 'last_paid_at';
  const role = params.get('role');
  if (!SORTS.includes(sort) || (role && !ROLES.includes(role))) {
    return Response.json({ error: 'Invalid query', sorts: SORTS, roles: ROLES }, { status: 400 });
  }
  const limit = Math.max(1, Math.min(50, Number.parseInt(params.get('limit') || '50', 10) || 50));
  const offset = Math.max(0, Number.parseInt(params.get('offset') || '0', 10) || 0);
  const all = (await paidContent(env, request.user.userId)).filter(item => !role || item.roles.includes(role));
  const windowed = all.slice(0, AVAILABILITY_WINDOW);
  let items = await Promise.all(windowed.map(async item => {
    if (isInlineContent(item.cid)) return { ...item, tracked: false };
    const result = await stats(env, item.cid).catch(() => null);
    return result ? { ...item, tracked: true, window: result.windows['7d'], allowance: result.allowance, cost_to_cover: costToCover(result) }
      : { ...item, tracked: false };
  }));
  // The dashboard banner: files with more than 10% of requests refused by allowance or the brake.
  if (params.get('limited_only') === 'true') {
    items = items.filter(item => item.window && (item.window.limited_by.allowance + item.window.limited_by.brake) /
      Math.max(1, item.window.served + item.window.limited) > 0.1);
  }
  const descending = (params.get('order') || (sort === 'projected_exhaustion_at' ? 'asc' : 'desc')) === 'desc';
  if (sort !== 'last_paid_at' || !descending) {
    items.sort((a, b) => {
      const x = sortValue(a, sort), y = sortValue(b, sort);
      if (x === y) return 0;
      if (x === null) return 1; // files without numbers sort last either way
      if (y === null) return -1;
      return (x < y ? -1 : 1) * (descending ? -1 : 1);
    });
  }
  return Response.json({
    items: items.slice(offset, offset + limit),
    total: items.length,
    considered: windowed.length,
    paid_total: all.length,
    limit, offset, sort, waf_counted: false, lower_bound: true
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
