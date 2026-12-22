/**
 * DisputeIndex Durable Object
 * Maintains an index of all open disputes with caching support
 * Singleton: dispute-index:global
 */

import { BackedUpDurableObject } from './base.js';
import { disputeExpires } from './dispute-record.js';
import { jsonResponse } from '../api/conventions.js';
import { HOUR_MS } from '../utils/units.js';

// Dispute submissions allowed per IP per hour
const MAX_SUBMISSIONS_PER_WINDOW = 10;
const RATE_WINDOW_MS = HOUR_MS;

/** Parse pagination and claim_type filters for dispute listing queries. */
export function parseDisputeListQuery(url) {
  return {
    claimType: url.searchParams.get('claim_type'),
    limit: Math.min(parseInt(url.searchParams.get('limit') || '50'), 100),
    offset: parseInt(url.searchParams.get('offset') || '0'),
  };
}

/**
 * DisputeIndex Durable Object
 */
export class DisputeIndex extends BackedUpDurableObject {
  /**
   * Handle requests to this Durable Object
   */
  async handleRequest(request) {
    const url = new URL(request.url);
    const method = request.method;

    try {
      // POST /add - Add dispute to index
      if (method === 'POST' && url.pathname === '/add') {
        return await this.addDispute(request);
      }

      // POST /remove - Remove dispute from index
      if (method === 'POST' && url.pathname === '/remove') {
        return await this.removeDispute(request);
      }

      // GET /list - List open disputes
      if (method === 'GET' && url.pathname === '/list') {
        return await this.listDisputes(url);
      }

      // GET /cache-info - Get cache info
      if (method === 'GET' && url.pathname === '/cache-info') {
        return await this.getCacheInfo();
      }

      // POST /rate-limit - Count a dispute submission from a hashed IP
      if (method === 'POST' && url.pathname === '/rate-limit') {
        const { ip_hash } = await request.json();
        return await this.checkSubmissionRate(ip_hash);
      }

      // POST /review-budget - Count one automated dispute review today (B2); refuse past `limit`
      if (method === 'POST' && url.pathname === '/review-budget') {
        const { limit } = await request.json();
        return await this.takeReviewBudget(limit);
      }

      return new Response('Not Found', { status: 404 });
    } catch (error) {
      console.error('DisputeIndex error:', error);
      return jsonResponse({ error: error.message }, 500);
    }
  }

  /**
   * Count a submission for this IP hash in the current hour; refuse past the limit.
   * Fixed hourly buckets keep this to one key per IP per hour; old buckets are swept.
   */
  async checkSubmissionRate(ipHash) {
    const bucket = Math.floor(Date.now() / RATE_WINDOW_MS);
    const key = `rl:${bucket}:${ipHash || 'unknown'}`;
    const count = (await this.state.storage.get(key)) || 0;

    if (count >= MAX_SUBMISSIONS_PER_WINDOW) {
      const retryAfter = Math.ceil(((bucket + 1) * RATE_WINDOW_MS - Date.now()) / 1000);
      return Response.json({ allowed: false, retry_after_seconds: retryAfter });
    }

    await this.state.storage.put(key, count + 1);
    const stale = await this.state.storage.list({ prefix: 'rl:', end: `rl:${bucket}:`, limit: 100 });
    if (stale.size > 0) await this.state.storage.delete([...stale.keys()]);
    return Response.json({ allowed: true });
  }

  /**
   * Count a model review against today's (UTC) limit, which bounds what disputes can spend.
   * One key per day; earlier days are swept.
   */
  async takeReviewBudget(limit) {
    const day = new Date().toISOString().slice(0, 10);
    const key = `rb:${day}`;
    const count = (await this.state.storage.get(key)) || 0;
    if (!Number.isInteger(limit) || limit < 1 || count >= limit) return Response.json({ allowed: false, used: count });
    await this.state.storage.put(key, count + 1);
    const stale = await this.state.storage.list({ prefix: 'rb:', end: key, limit: 100 });
    if (stale.size > 0) await this.state.storage.delete([...stale.keys()]);
    return Response.json({ allowed: true, used: count + 1 });
  }

  /**
   * Add dispute to index
   */
  async addDispute(request) {
    const data = await request.json();
    
    // Copyright and intimate-image reports never expire; the latter carry a removal deadline
    const hasEnd = data.claim_type === 'ncii' ? !!data.removal_due_at
      : (disputeExpires(data.claim_type) ? !!data.expires_at : true);
    if (!data.cid || !data.dispute_id || !data.claim_type || !data.created_at || !hasEnd) {
      return jsonResponse({ error: 'MISSING_REQUIRED_FIELDS' }, 400);
    }

    const disputes = await this.state.storage.get('open_disputes') || [];
    
    // Check if already exists
    const exists = disputes.some(d => d.dispute_id === data.dispute_id);
    if (exists) {
      return jsonResponse({ error: 'DISPUTE_ALREADY_INDEXED' }, 409);
    }

    // Add to index
    disputes.push({
      cid: data.cid,
      ...(data.target_type === 'alias' ? { target_type: 'alias', alias_name: data.alias_name } : {}),
      dispute_id: data.dispute_id,
      claim_type: data.claim_type,
      created_at: data.created_at,
      expires_at: data.expires_at || null,
      removal_due_at: data.removal_due_at || null
    });

    await this.state.storage.put('open_disputes', disputes);
    
    // Mark cache as dirty
    await this.state.storage.put('cache_dirty', true);
    await this.state.storage.put('last_modified', new Date().toISOString());

    return jsonResponse({ success: true });
  }

  /**
   * Remove dispute from index
   */
  async removeDispute(request) {
    const data = await request.json();
    
    if (!data.dispute_id) {
      return jsonResponse({ error: 'DISPUTE_ID_REQUIRED' }, 400);
    }

    const disputes = await this.state.storage.get('open_disputes') || [];
    const filtered = disputes.filter(d => d.dispute_id !== data.dispute_id);

    if (filtered.length === disputes.length) {
      return jsonResponse({ error: 'DISPUTE_NOT_FOUND' }, 404);
    }

    await this.state.storage.put('open_disputes', filtered);
    
    // Mark cache as dirty
    await this.state.storage.put('cache_dirty', true);
    await this.state.storage.put('last_modified', new Date().toISOString());

    return jsonResponse({ success: true });
  }

  /**
   * List disputes with filtering and pagination
   */
  async listDisputes(url) {
    const disputes = await this.state.storage.get('open_disputes') || [];
    
    // Parse query parameters
    const { claimType, limit, offset } = parseDisputeListQuery(url);

    // Filter by claim type if specified
    let filtered = disputes;
    if (claimType) {
      filtered = disputes.filter(d => d.claim_type === claimType);
    }

    // Sort by created_at descending (newest first)
    filtered.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    // Paginate
    const total = filtered.length;
    const paginated = filtered.slice(offset, offset + limit);

    // Get cache info
    const lastModified = await this.state.storage.get('last_modified') || new Date().toISOString();
    const cacheDirty = await this.state.storage.get('cache_dirty') || false;

    return jsonResponse({
      disputes: paginated,
      total,
      limit,
      offset,
      cache_info: {
        last_modified: lastModified,
        cache_dirty: cacheDirty
      }
    }, 200, { 'Last-Modified': lastModified, 'Cache-Control': 'public, max-age=300' });
  }

  /**
   * Get cache info
   */
  async getCacheInfo() {
    const lastModified = await this.state.storage.get('last_modified') || new Date().toISOString();
    const cacheDirty = await this.state.storage.get('cache_dirty') || false;
    const disputes = await this.state.storage.get('open_disputes') || [];

    return jsonResponse({
      last_modified: lastModified,
      cache_dirty: cacheDirty,
      open_disputes_count: disputes.length
    });
  }
}
