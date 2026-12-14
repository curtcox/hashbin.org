// GET /api/content/:cid/availability: how much of a file's traffic was served versus refused
// with 429, and why (S23, todo/availability_stats.md section 2).
import { isInlineContent } from '../utils/hash256t.js';

const CID = /^[A-Za-z0-9_-]{8,94}$/;

/**
 * Public availability numbers for one CID. Counts come from the 256t.us Worker in batches, so
 * they are lower bounds; the zone firewall's 429s never reach it and are not counted.
 */
export async function handleGetAvailability(request, env, cid) {
  if (!CID.test(cid)) return Response.json({ error: 'Invalid CID' }, { status: 400 });
  if (isInlineContent(cid)) {
    return Response.json({ error: 'not_tracked', message: 'Inline content has no download allowance; it is only limited per requester.' }, { status: 404 });
  }
  const response = await env.CONTENT_METADATA.get(env.CONTENT_METADATA.idFromName(cid))
    .fetch(new Request('https://internal/availability/stats'));
  if (response.status === 404) return Response.json({ error: 'Content not found' }, { status: 404 });
  if (!response.ok) return Response.json({ error: 'Availability unavailable' }, { status: 503 });
  const stats = await response.json();
  return Response.json({
    cid,
    counted_since: stats.counted_since,
    windows: stats.windows,
    allowance: stats.allowance,
    waf_counted: false,
    lower_bound: true
  }, { headers: { 'Cache-Control': 'public, max-age=60' } });
}
