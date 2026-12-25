/**
 * Content metadata, existence checks and extensions. Uploads are in content-upload.js;
 * local-development downloads are in content-download.js.
 */

import { admitCircle, extensionResource } from '../auth/circle-binding.js';
import { authenticate } from '../auth/middleware.js';
import { checkCaveats, spenderOf } from '../auth/scopes.js';
import { COST_POLICY, retentionWithinCap } from '../utils/cost-policy.js';
import { centsToMicrodollars, exactBalanceCents, priceFields } from '../utils/money.js';
import { calculateRetentionCost, generateInsufficientBalanceMessage, checkBalanceSufficient } from '../utils/pricing.js';
import { buildContentUrl, getContentDomain } from '../utils/content-domain.js';
import { insufficientBalanceResponse, jsonResponse, unauthorizedResponse } from './conventions.js';
import { userProfile } from '../durable-objects/clients/user-profile.js';
import { contentMetadata } from '../durable-objects/clients/content-metadata.js';
import { paymentRecord } from '../durable-objects/clients/payment-record.js';
import { expirationIndex } from '../durable-objects/clients/expiration-index.js';
import { chargeUser } from '../services/billing.js';
import { recordPayment } from '../utils/platform-stats.js';

export async function undoDebit(profile, amount, spender) {
  if (!amount) return;
  const response = await profile.depositBalance({ amount_microdollars: centsToMicrodollars(amount), spender });
  if (!response.ok) throw new Error('Failed to restore balance after rejected retention change');
}

/**
 * Content metadata as shown to anyone: no uploader or payer identities
 * (Decision #9), and no internal bookkeeping fields
 * @param {Object} content - Stored ContentMetadata record
 * @returns {Object} Public fields
 */
export function publicContentView(content) {
  const {
    uploader_id: _uploaderId,
    retention_payments: retentionPayments = [],
    rate_limit_records: rateLimitRecords = [],
    pending_r2_deletion: _pendingR2Deletion,
    deletion_reason: _deletionReason,
    availability_version: _availabilityVersion,
    r2_meta_version: _r2MetaVersion,
    ...rest
  } = content;
  return {
    ...rest,
    retention_payment_count: retentionPayments.length,
    rate_limit_records: rateLimitRecords.map(({ payer_id: _payerId, ...record }) => record)
  };
}

/**
 * 410 for uploads, extensions, or donations targeting deleted content
 */
export function contentDeletedResponse() {
  return jsonResponse({
      error: 'content_deleted',
      message: 'This content was deleted and can no longer be uploaded, extended, or funded'
    }, 410);
}

/**
 * GET /api/content/:cid
 * Get content metadata
 */
export async function handleGetContent(request, env, cid) {
  try {
    const response = await contentMetadata(env, cid).getContent();
    
    if (!response.ok) {
      return response;
    }

    const data = await response.json();

    return jsonResponse({
        ...publicContentView(data),
        is_owner: Boolean(request.user?.userId && request.user.userId === data.uploader_id),
        url: buildContentUrl(env, cid, null, request),
        download_domain: getContentDomain(env, request)
      }, response.status);
  } catch (error) {
    return jsonResponse({
        error: 'Failed to get content',
        message: error.message
      }, 500);
  }
}

/**
 * GET /api/content/:cid/exists
 * Check if content exists
 */
export async function handleCheckContentExists(request, env, cid) {
  try {
    return await contentMetadata(env, cid).checkExists();
  } catch (error) {
    return jsonResponse({
        error: 'Failed to check content',
        message: error.message
      }, 500);
  }
}

/**
 * POST /api/content/:cid/extend
 * Extend content retention (self-donation)
 */
export async function handleExtendContent(request, env, cid) {
  const authResult = await authenticate(request, env);
  if (!authResult.authenticated) return unauthorizedResponse();

  try {
    const data = await request.json();
    const rawMonths = data.months_to_add ?? data.additional_months;

    if (rawMonths === undefined || rawMonths === null) {
      return jsonResponse({
          error: 'Invalid retention',
          message: 'Extension requires additional_months'
        }, 400);
    }

    const months_to_add = Number(rawMonths);

    if (!Number.isInteger(months_to_add) || months_to_add < 1 || months_to_add > COST_POLICY.maxRetentionMonths) {
      return jsonResponse({
          error: 'Invalid retention',
          message: 'Minimum extension is 1 month'
        }, 400);
    }

    const caveatDenied = checkCaveats(authResult, { cid, retention_months: months_to_add });
    if (caveatDenied) return caveatDenied;
    const spender = spenderOf(authResult);

    const userId = authResult.user.userId;

    // Get content metadata to find size
    const contentMetadataStub = contentMetadata(env, cid);

    const contentResponse = await contentMetadataStub.getContent();

    if (!contentResponse.ok) {
      return contentResponse;
    }

    const content = await contentResponse.json();
    if (content.deleted_at) {
      return contentDeletedResponse();
    }
    const size_bytes = content.size_bytes;
    if (!retentionWithinCap(content.expires_at, months_to_add)) {
      return Response.json({ error: 'retention_cap', message: 'Prepaid retention cannot exceed 10 years' }, { status: 400 });
    }

    // Calculate cost
    const cost_cents = calculateRetentionCost(size_bytes, months_to_add);

    // Check balance
    const userProfileStub = userProfile(env, userId);

    const balanceResponse = await userProfileStub.getBalance();
    const balanceData = await balanceResponse.json();
    const balance_cents = exactBalanceCents(balanceData);

    // Check if balance is sufficient
    const balanceCheck = checkBalanceSufficient(balance_cents, size_bytes, months_to_add);
    
    if (!balanceCheck.sufficient) {
      return insufficientBalanceResponse(balance_cents, balanceCheck, generateInsufficientBalanceMessage(balance_cents, balanceCheck.required));
    }

    if (data.max_cost_cents !== undefined && (!Number.isSafeInteger(data.max_cost_cents) || data.max_cost_cents < 0)) return Response.json({ error: 'invalid_max_cost' }, { status: 400 });
    // µ$, so /api/bulk can pass on what is left of its budget exactly.
    if (data.max_cost_microdollars !== undefined && (!Number.isSafeInteger(data.max_cost_microdollars) || data.max_cost_microdollars < 0)) return Response.json({ error: 'invalid_max_cost' }, { status: 400 });
    if (cost_cents > (data.max_cost_cents ?? Infinity) || centsToMicrodollars(cost_cents) > (data.max_cost_microdollars ?? Infinity)) return Response.json({ error: 'max_cost_exceeded', ...priceFields(cost_cents) }, { status: 409 });
    const circleDenied = await admitCircle(request, env, authResult, 'content:extend', extensionResource(cid, data));
    if (circleDenied) return circleDenied;
    // Debit balance if needed
    let charge = null;
    let debitData = { balance_after_cents: balance_cents, balance_before_cents: balance_cents };

    if (cost_cents > 0) {
      charge = await chargeUser(env, { userId, profile: userProfileStub, amountMicrodollars: centsToMicrodollars(cost_cents), spender });

      if (!charge.ok) {
        return jsonResponse(charge.error, charge.status);
      }

      debitData = charge.debit;
    }

    // Extend retention
    const transactionId = crypto.randomUUID();
    const extendResponse = await contentMetadataStub.extendRetention({
      months_to_add: months_to_add,
      amount_cents: cost_cents,
      amount_microdollars: centsToMicrodollars(cost_cents),
      payer_id: userId,
      payment_id: transactionId
    });

    if (!extendResponse.ok) {
      if (extendResponse.status < 500) await undoDebit(userProfileStub, cost_cents, spender);
      return extendResponse;
    }
    const extendData = await extendResponse.json();

    // Update ExpirationIndex with new expiration date
    if (content.expires_at && extendData.expires_at) {
      try {
        await expirationIndex(env).update({
          hash_256t: cid,
          old_expires_at: content.expires_at,
          new_expires_at: extendData.expires_at
        });
      } catch (error) {
        // Log error but don't fail the extension
        console.error('Failed to update ExpirationIndex:', error);
      }
    }

    // Record transaction
    const extensionTx = {
      transaction_id: transactionId,
      type: 'cid_extension',
      amount_cents: -cost_cents,
      amount_microdollars: -centsToMicrodollars(cost_cents),
      cid: cid,
      retention_months: months_to_add
    };
    if (charge) {
      await charge.recordTransaction(extensionTx);
    } else {
      await paymentRecord(env, userId).recordTransaction({
        ...extensionTx,
        user_id: userId,
        balance_before_cents: debitData.balance_before_cents,
        balance_after_cents: debitData.balance_after_cents
      });
    }
    await recordPayment(env, 'cid_extension', cost_cents);

    return jsonResponse({
        cid: cid,
        expires_at: extendData.expires_at,
        months_added: months_to_add,
        cost_cents: cost_cents,
        new_balance_cents: Math.floor(debitData.balance_after_cents),
        balance_microdollars: debitData.balance_after_microdollars,
        url: buildContentUrl(env, cid, null, request)
      });
  } catch (error) {
    return jsonResponse({
        error: 'Extension failed',
        message: error.message
      }, 500);
  }
}
