/**
 * Pricing Calculator Utility
 * Calculates costs for content retention
 */

import { floorPrice } from '../pricing/generate.js';
import { COST_POLICY, STORAGE_GB_MONTH_COST_DOLLARS, UPLOAD_WITHOUT_DOWNLOADS_COST_DOLLARS, UPLOAD_WITH_DOWNLOADS_COST_DOLLARS } from './cost-policy.js';
import { INLINE_CONTENT_THRESHOLD } from './hash256t.js';
import { microdollarsToCents } from './money.js';

// An upload or extension costs a flat part (its operations and 100 included downloads) plus its
// size in GB (10^9 bytes) × months. Both are the generated floor (PRINCIPLES.md §4.2.3), charged
// in whole µ$ with no minimum (owner decision 2026-12-25; until then $0.03 per GB-month, at least 1¢).
export const UPLOAD_PRICE_MICRODOLLARS = floorPrice(UPLOAD_WITH_DOWNLOADS_COST_DOLLARS * 1e6);
// The flat part without those 100 downloads, for files hardly anyone reads (owner decision
// 2026-12-25, ^bare-upload). Storage costs the same and keeps its own share of downloads.
export const UPLOAD_WITHOUT_DOWNLOADS_PRICE_MICRODOLLARS = floorPrice(UPLOAD_WITHOUT_DOWNLOADS_COST_DOLLARS * 1e6);
export const STORAGE_MICRODOLLARS_PER_GB_MONTH = floorPrice(STORAGE_GB_MONTH_COST_DOLLARS * 1e6);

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

/**
 * Price of an upload or extension in whole µ$: the flat part plus size in GB × months × the
 * storage rate, rounded up to a whole µ$. Content of 64 bytes or less lives in its CID and is free.
 * @param {number} sizeBytes - Content size in bytes
 * @param {number} retentionMonths - Number of months to retain
 * @param {{ includeDownloads?: boolean }} [options] false leaves out the upload's 100 downloads
 * @returns {number} Cost in µ$
 */
export function calculateRetentionMicrodollars(sizeBytes, retentionMonths, { includeDownloads = true } = {}) {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || !Number.isInteger(retentionMonths) || retentionMonths > COST_POLICY.maxRetentionMonths || retentionMonths < 0) {
    throw new Error('Size must be finite and non-negative; retention must be whole months, at most 120');
  }
  if (retentionMonths < MINIMUM_RETENTION_MONTHS) {
    throw new Error(`Minimum retention is ${MINIMUM_RETENTION_MONTHS} month(s)`);
  }
  if (sizeBytes <= INLINE_CONTENT_THRESHOLD) return 0;
  // The epsilon keeps float noise (300.00000000000006) from adding a µ$.
  const flat = includeDownloads ? UPLOAD_PRICE_MICRODOLLARS : UPLOAD_WITHOUT_DOWNLOADS_PRICE_MICRODOLLARS;
  return flat + Math.ceil(sizeBytes / 1e9 * retentionMonths * STORAGE_MICRODOLLARS_PER_GB_MONTH - 1e-6);
}

/**
 * Retention cost in cents: calculateRetentionMicrodollars() / 10,000, so it may be a fraction of
 * a cent. Debits and refunds send the µ$ amount (centsToMicrodollars).
 * @param {number} sizeBytes - Content size in bytes
 * @param {number} retentionMonths - Number of months to retain
 * @param {{ includeDownloads?: boolean }} [options] as calculateRetentionMicrodollars()
 * @returns {number} Cost in cents
 */
export function calculateRetentionCost(sizeBytes, retentionMonths, options) {
  return microdollarsToCents(calculateRetentionMicrodollars(sizeBytes, retentionMonths, options));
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
 * Check if balance is sufficient for upload
 * @param {number} balanceCents - Current balance in cents
 * @param {number} sizeBytes - Content size in bytes
 * @param {number} retentionMonths - Requested retention months
 * @param {{ includeDownloads?: boolean }} [options] as calculateRetentionMicrodollars()
 * @returns {object} { sufficient: boolean, required: number, shortfall: number }
 */
export function checkBalanceSufficient(balanceCents, sizeBytes, retentionMonths, options) {
  const requiredCents = calculateRetentionCost(sizeBytes, retentionMonths, options);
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
