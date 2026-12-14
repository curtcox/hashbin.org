/**
 * Pricing Calculator Utility
 * Calculates costs for content retention
 */

import { COST_POLICY } from './cost-policy.js';

// Storage: $0.03 per GB (10^9 bytes) per month, charged in whole µ$ with a one-cent minimum per
// upload or extension. Owner decision 2026-12-14: keep the advertised prices, charge in µ$
// (done/micro_storage.md). src/pricing/skus.js reports the same rate per GiB.
export const STORAGE_MICRODOLLARS_PER_GB_MONTH = 30_000;
export const STORAGE_MINIMUM_MICRODOLLARS = 10_000;
export const BASE_RATE_PER_GB_PER_MONTH = STORAGE_MICRODOLLARS_PER_GB_MONTH / 1e6;
const MICRO_PER_CENT = 10_000;

/** Whole µ$ for a cents amount that came from µ$ (cents may be fractional). */
export function centsToMicrodollars(cents) {
  return Math.round(cents * MICRO_PER_CENT);
}

export const PERSONAL_ALIAS_MONTHLY_CENTS = 1;
export const GLOBAL_ALIAS_YEARLY_CENTS = 100;
export const ALIAS_SALE_FEE_RATE = 0.10;
export const ALIAS_SALE_MINIMUM_FEE_CENTS = 10;

/** Integer cents retained from the seller's proceeds. */
export function aliasSaleFee(priceCents) {
  return Math.max(ALIAS_SALE_MINIMUM_FEE_CENTS, Math.ceil(priceCents * ALIAS_SALE_FEE_RATE));
}

// Minimum retention: 30 days (1 month)
const MINIMUM_RETENTION_MONTHS = 1;
const INLINE_CONTENT_THRESHOLD = 64;

/**
 * Retention cost in whole µ$: size in GB × months × the storage rate, rounded up to a whole µ$,
 * at least STORAGE_MINIMUM_MICRODOLLARS. Content of 64 bytes or less lives in its CID and is free.
 * @param {number} sizeBytes - Content size in bytes
 * @param {number} retentionMonths - Number of months to retain
 * @returns {number} Cost in µ$
 */
export function calculateRetentionMicrodollars(sizeBytes, retentionMonths) {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || !Number.isInteger(retentionMonths) || retentionMonths > COST_POLICY.maxRetentionMonths || retentionMonths < 0) {
    throw new Error('Size must be finite and non-negative; retention must be whole months, at most 120');
  }
  if (retentionMonths < MINIMUM_RETENTION_MONTHS) {
    throw new Error(`Minimum retention is ${MINIMUM_RETENTION_MONTHS} month(s)`);
  }
  if (sizeBytes <= INLINE_CONTENT_THRESHOLD) return 0;
  // The epsilon keeps float noise (300.00000000000006) from adding a µ$.
  return Math.max(STORAGE_MINIMUM_MICRODOLLARS, Math.ceil(sizeBytes / 1e9 * retentionMonths * STORAGE_MICRODOLLARS_PER_GB_MONTH - 1e-6));
}

/**
 * Retention cost in cents: calculateRetentionMicrodollars() / 10,000, so it may be a fraction of
 * a cent. Debits and refunds send the µ$ amount (centsToMicrodollars).
 * @param {number} sizeBytes - Content size in bytes
 * @param {number} retentionMonths - Number of months to retain
 * @returns {number} Cost in cents
 */
export function calculateRetentionCost(sizeBytes, retentionMonths) {
  return calculateRetentionMicrodollars(sizeBytes, retentionMonths) / MICRO_PER_CENT;
}

/**
 * Calculate minimum retention cost (30 days)
 * @param {number} sizeBytes - Content size in bytes
 * @returns {number} Minimum cost in cents
 */
export function calculateMinimumRetentionCost(sizeBytes) {
  return calculateRetentionCost(sizeBytes, MINIMUM_RETENTION_MONTHS);
}

/**
 * Format cents as dollar string
 * @param {number} cents - Amount in cents
 * @returns {string} Formatted dollar amount (e.g., "$1.50")
 */
export function formatCents(cents) {
  const dollars = cents / 100;
  // µ$ prices make cents fractional: show them to the µ$ (at most six decimals), never rounded away.
  if (Number.isInteger(cents)) return `$${dollars.toFixed(2)}`;
  return `$${dollars.toFixed(6).replace(/0+$/, '')}`;
}

/**
 * Calculate new expiration date
 * @param {string} currentExpiration - Current expiration ISO date string
 * @param {number} monthsToAdd - Months to add
 * @returns {string} New expiration ISO date string
 */
export function calculateNewExpiration(currentExpiration, monthsToAdd) {
  const date = new Date(Math.max(Date.now(), new Date(currentExpiration).getTime()));
  const currentDay = date.getDate();
  date.setMonth(date.getMonth() + monthsToAdd);
  // If the day changed due to month length differences, set to last day of that month
  if (date.getDate() !== currentDay) {
    date.setDate(0); // Sets to last day of previous month
  }
  return date.toISOString();
}

/**
 * Check if balance is sufficient for upload
 * @param {number} balanceCents - Current balance in cents
 * @param {number} sizeBytes - Content size in bytes
 * @param {number} retentionMonths - Requested retention months
 * @returns {object} { sufficient: boolean, required: number, shortfall: number }
 */
export function checkBalanceSufficient(balanceCents, sizeBytes, retentionMonths) {
  const requiredCents = calculateRetentionCost(sizeBytes, retentionMonths);
  const sufficient = balanceCents >= requiredCents;
  const shortfall = sufficient ? 0 : requiredCents - balanceCents;

  return {
    sufficient,
    required: requiredCents,
    shortfall
  };
}

/**
 * Generate insufficient balance message
 * @param {number} balanceCents - Current balance in cents
 * @param {number} requiredCents - Required amount in cents
 * @returns {string} Error message
 */
export function generateInsufficientBalanceMessage(balanceCents, requiredCents) {
  const balanceDollars = formatCents(balanceCents);
  const requiredDollars = formatCents(requiredCents);
  
  return `Your account balance is too low. This costs ${requiredDollars} and you have ${balanceDollars}.`;
}
