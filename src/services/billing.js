/**
 * Shared user billing and first-login profile provisioning helpers.
 * Consolidates UserProfile creation, balance debits, refunds, and PaymentRecord writes.
 */
import { spenderOf } from '../auth/scopes.js';
import { microdollarsToCents } from '../utils/money.js';
import { userProfile } from '../durable-objects/clients/user-profile.js';
import { paymentRecord } from '../durable-objects/clients/payment-record.js';

/**
 * Ensure a user's UserProfile Durable Object exists, creating it on first login
 * (`profileExists === false`) or when `force` is true (e.g. after a 404).
 * @param {object} env - Worker environment bindings
 * @param {object|string} userOrAuth - Auth result (`{ user }`), user object, or userId string
 * @param {object} [options] - Provisioning options
 * @param {boolean} [options.force] - Create even when `profileExists` is not explicitly false
 * @param {string[]} [options.providers] - Initial auth providers for the profile
 * @returns {Promise<object>} The user's UserProfile RPC client
 */
export async function ensureUserProfile(env, userOrAuth, { force = false, providers = [] } = {}) {
  const user = userOrAuth && typeof userOrAuth === 'object' && 'user' in userOrAuth ? userOrAuth.user : userOrAuth;
  const userId = typeof user === 'string' ? user : user?.userId;
  const profile = userProfile(env, userId);

  if (force || user?.profileExists === false) {
    const response = await profile.createProfile({ user_id: userId, providers });
    if (!response.ok && response.status !== 409) {
      let details = `status=${response.status}`;
      try {
        const data = await response.json();
        details = `${details}, error=${data.error || 'unknown'}, message=${data.message || 'unknown'}`;
      } catch {
        // Ignore non-JSON bodies.
      }
      throw Object.assign(new Error(`Profile creation unavailable: ${details}`), { status: response.status, details });
    }
  }

  return profile;
}

/**
 * Provision the profile if needed, debit the user's balance, and optionally record a
 * PaymentRecord transaction. Returns helpers for deferred transaction recording or refund
 * when a downstream step sits between the debit and final confirmation.
 * @param {object} env - Worker environment bindings
 * @param {object} options - Charge parameters
 * @param {string} [options.userId] - HashBin user ID (inferred from `auth.user.userId` if omitted)
 * @param {object} [options.auth] - Auth result `{ user: { userId, profileExists, ... } }`
 * @param {object} [options.profile] - Existing UserProfile RPC client
 * @param {boolean} [options.ensureProfile] - Provision profile first when `auth.user.profileExists === false`
 * @param {number} [options.amountMicrodollars] - Charge amount in integer micro-dollars (µ$)
 * @param {number} [options.amountCents] - Charge amount in cents (used when `amountMicrodollars` is omitted)
 * @param {object} [options.spender] - Credential spend descriptor (defaults to `spenderOf(auth)` when `auth` is provided)
 * @param {string} [options.requestId] - Idempotency key for the debit
 * @param {number|null} [options.requestCreatedAt] - Timestamp for `request_id` (defaults to `Date.now()` when `requestId` is set; pass `null` to omit)
 * @param {boolean} [options.fee] - A per-action fee, counted as revenue by the profile (uploads, extensions and
 *   bandwidth purchases report theirs through recordPayment instead)
 * @param {object} [options.transaction] - Optional PaymentRecord fields to record immediately after debit
 * @returns {Promise<{ ok: true, status: number, debit: object, profile: object, recordTransaction: (tx: object) => Promise<Response>, refund: (opts?: { throwOnError?: boolean }) => Promise<Response> } | { ok: false, status: number, error: object, response: Response, profile: object }>}
 */
export async function chargeUser(env, options) {
  const {
    userId,
    auth,
    profile,
    ensureProfile = true,
    amountMicrodollars,
    amountCents,
    spender,
    requestId,
    requestCreatedAt,
    fee,
    transaction,
  } = options;

  const user = auth?.user ?? null;
  const resolvedUserId = userId ?? user?.userId;
  let targetProfile = profile;

  if (ensureProfile && user?.profileExists === false) {
    const provisioned = await ensureUserProfile(env, auth);
    if (!targetProfile) targetProfile = provisioned;
  } else if (!targetProfile) {
    targetProfile = userProfile(env, resolvedUserId);
  }

  const resolvedSpender = 'spender' in options ? spender : (auth ? spenderOf(auth) : undefined);
  const amountPayload = amountMicrodollars !== undefined
    ? { amount_microdollars: amountMicrodollars }
    : { amount_cents: amountCents };

  const debitPayload = {
    ...amountPayload,
    ...(requestId !== undefined ? { request_id: requestId } : {}),
    ...(requestId !== undefined && requestCreatedAt !== null ? { request_created_at: requestCreatedAt ?? Date.now() } : {}),
    ...(resolvedSpender !== undefined ? { spender: resolvedSpender } : {}),
    ...(fee ? { fee } : {}),
  };

  const response = await targetProfile.debitBalance(debitPayload);
  if (!response.ok) {
    const error = await response.clone().json().catch(() => ({}));
    return { ok: false, status: response.status, error, response, profile: targetProfile };
  }

  const debit = await response.json();
  const defaultAmounts = amountMicrodollars !== undefined
    ? { amount_cents: -microdollarsToCents(amountMicrodollars), amount_microdollars: -amountMicrodollars }
    : { amount_cents: -amountCents };

  const recordTransaction = tx => paymentRecord(env, resolvedUserId).recordTransaction({
    user_id: resolvedUserId,
    ...(requestId !== undefined ? { transaction_id: requestId } : {}),
    ...defaultAmounts,
    balance_before_cents: debit.balance_before_cents,
    balance_after_cents: debit.balance_after_cents,
    ...tx,
  });

  const refund = async ({ throwOnError = false } = {}) => {
    const res = await targetProfile.depositBalance({
      ...amountPayload,
      ...(resolvedSpender !== undefined ? { spender: resolvedSpender } : {}),
      ...(fee ? { fee } : {}),
    });
    if (throwOnError && !res.ok) throw new Error('Failed to restore balance');
    return res;
  };

  if (transaction) {
    await recordTransaction(transaction);
  }

  return { ok: true, status: response.status, debit, profile: targetProfile, recordTransaction, refund };
}
