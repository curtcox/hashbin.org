/**
 * Rate Limit API Handlers
 * Endpoints for purchasing and querying rate limits
 */

import { authenticate } from '../auth/middleware.js';
import { checkCaveats, spenderOf } from '../auth/scopes.js';
import { 
  calculateRateLimitPrice, 
  validateRateLimitPurchase,
  formatCents 
} from '../utils/rate-limit-pricing.js';
import { jsonResponse } from './conventions.js';

/**
 * POST /api/content/rate-limit/purchase
 * Purchase rate limit bandwidth for content
 */
export async function handlePurchaseRateLimit(request, env) {
  const authResult = await authenticate(request, env);
  
  if (!authResult.authenticated) {
    return jsonResponse({
        error: 'Unauthorized',
        message: 'Authentication required'
      }, 401);
  }

  try {
    const data = await request.json();
    const cid = data.cid;
    const minTimeBetweenRequestsMs = data.min_time_between_requests_ms ?? data.mtbr_ms;
    const durationSeconds = data.duration_seconds ?? (data.duration_months ? data.duration_months * 30 * 24 * 60 * 60 : undefined);

    if (!cid) {
      return jsonResponse({
          error: 'Missing parameter',
          message: 'cid is required'
        }, 400);
    }

    const caveatDenied = checkCaveats(authResult, { cid });
    if (caveatDenied) return caveatDenied;
    const spender = spenderOf(authResult);

    if (!minTimeBetweenRequestsMs) {
      return jsonResponse({
          error: 'Missing parameter',
          message: 'min_time_between_requests_ms is required'
        }, 400);
    }

    if (!durationSeconds) {
      return jsonResponse({
          error: 'Missing parameter',
          message: 'duration_seconds is required'
        }, 400);
    }

    const userId = authResult.user.userId;

    // Get content metadata
    const contentMetadataId = env.CONTENT_METADATA.idFromName(cid);
    const contentMetadataStub = env.CONTENT_METADATA.get(contentMetadataId);
    
    const contentResponse = await contentMetadataStub.fetch(
      new Request('http://internal/content')
    );

    if (!contentResponse.ok) {
      if (contentResponse.status === 404) {
        return jsonResponse({
            error: 'Content not found',
            message: 'The specified CID does not exist'
          }, 404);
      }
      return contentResponse;
    }

    const content = await contentResponse.json();

    // Check if content is inline
    if (content.size_bytes <= 64) {
      return jsonResponse({
          error: 'Invalid content',
          message: 'Cannot purchase rate limits for inline content (≤64 bytes). Inline content has no rate limits.'
        }, 400);
    }

    // Validate purchase parameters
    const validation = validateRateLimitPurchase(
      minTimeBetweenRequestsMs,
      durationSeconds,
      content.expires_at
    );

    if (!validation.valid) {
      if (validation.error === 'duration_exceeds_retention') {
        const remainingSeconds = Math.floor(
          (new Date(validation.content_expires_at).getTime() - Date.now()) / 1000
        );
        const remainingDays = Math.floor(remainingSeconds / 86400);
        
        return jsonResponse({
            error: 'duration_exceeds_retention',
            message: `Cannot purchase rate limit beyond content retention. Content expires in ${remainingDays} days.`,
            cid: cid,
            content_expires_at: validation.content_expires_at,
            max_duration_seconds: validation.max_duration_seconds
          }, 400);
      }

      return jsonResponse({
          error: 'Invalid parameters',
          message: validation.error
        }, 400);
    }

    // Calculate price
    const pricing = calculateRateLimitPrice(
      content.size_bytes,
      minTimeBetweenRequestsMs,
      durationSeconds
    );

    // Check user balance
    const userProfileId = env.USER_PROFILES.idFromName(userId);
    const userProfileStub = env.USER_PROFILES.get(userProfileId);
    
    const balanceResponse = await userProfileStub.fetch(
      new Request('http://internal/balance')
    );
    const balanceData = await balanceResponse.json();
    const balance_cents = balanceData.balance_cents;

    if (balance_cents < pricing.priceCents) {
      return jsonResponse({
          error: 'insufficient_balance',
          message: `Insufficient balance. Required: ${formatCents(pricing.priceCents)}, Available: ${formatCents(balance_cents)}`,
          required_cents: pricing.priceCents,
          available_cents: balance_cents
        }, 400);
    }

    // Debit balance
    const debitResponse = await userProfileStub.fetch(
      new Request('http://internal/balance/debit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ amount_cents: pricing.priceCents, spender })
      })
    );

    if (!debitResponse.ok) {
      const error = await debitResponse.json();
      return jsonResponse(error, debitResponse.status);
    }

    const debitData = await debitResponse.json();

    // Create rate limit record
    const recordId = crypto.randomUUID();
    const purchaseResponse = await contentMetadataStub.fetch(
      new Request('http://internal/rate-limit/purchase', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          record_id: recordId,
          payer_id: userId,
          min_time_between_requests_ms: minTimeBetweenRequestsMs,
          duration_seconds: durationSeconds,
          max_requests: pricing.maxRequests,
          max_bytes: pricing.maxBytes,
          price_cents: pricing.priceCents
        })
      })
    );

    if (!purchaseResponse.ok) {
      // Rollback balance debit (credit it back, with the key's or app's spending room)
      await userProfileStub.fetch(
        new Request('http://internal/balance/deposit', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ amount_cents: pricing.priceCents, spender })
        })
      );

      return purchaseResponse;
    }

    const purchaseData = await purchaseResponse.json();

    // Record transaction
    const paymentRecordId = env.PAYMENT_RECORDS.idFromName(userId);
    const paymentRecordStub = env.PAYMENT_RECORDS.get(paymentRecordId);

    await paymentRecordStub.fetch(
      new Request('http://internal/transaction', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          transaction_id: recordId,
          type: 'rate_limit_purchase',
          user_id: userId,
          amount_cents: -pricing.priceCents,
          balance_before_cents: debitData.balance_before_cents,
          balance_after_cents: debitData.balance_after_cents,
          cid: cid,
          min_time_between_requests_ms: minTimeBetweenRequestsMs,
          duration_seconds: durationSeconds,
          max_requests: pricing.maxRequests,
          max_bytes: pricing.maxBytes
        })
      })
    );

    return jsonResponse({
        purchase_id: recordId,
        cid: cid,
        size_bytes: content.size_bytes,
        min_time_between_requests_ms: minTimeBetweenRequestsMs,
        duration_seconds: durationSeconds,
        mtbr_ms: minTimeBetweenRequestsMs,
        duration_months: data.duration_months || null,
        max_requests: pricing.maxRequests,
        max_bytes: pricing.maxBytes,
        price_cents: pricing.priceCents,
        starts_at: purchaseData.starts_at,
        expires_at: purchaseData.expires_at
      });
  } catch (error) {
    return jsonResponse({
        error: 'Purchase failed',
        message: error.message
      }, 500);
  }
}

/**
 * GET /api/content/:cid/rate-limit
 * Get rate limit status for content
 */
export async function handleGetRateLimit(request, env, cid) {
  try {
    const contentMetadataId = env.CONTENT_METADATA.idFromName(cid);
    const contentMetadataStub = env.CONTENT_METADATA.get(contentMetadataId);
    
    const response = await contentMetadataStub.fetch(
      new Request('http://internal/rate-limit')
    );
    
    return response;
  } catch (error) {
    return jsonResponse({
        error: 'Failed to get rate limit',
        message: error.message
      }, 500);
  }
}
