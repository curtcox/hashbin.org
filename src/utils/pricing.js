/**
 * Pricing Calculator Utility
 * Calculates costs for content retention
 */

import { COST_POLICY } from './cost-policy.js';

// Base rate: $0.03 per GB per month
export const BASE_RATE_PER_GB_PER_MONTH = 0.03;

// Owner approved 2026-11-29: smallest billable unit until a micro-dollar read meter exists.
export const DBA_SUMMARY_CENTS = 1;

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
 * Calculate retention cost for content
 * @param {number} sizeBytes - Content size in bytes
 * @param {number} retentionMonths - Number of months to retain
 * @returns {number} Cost in cents
 */
export function calculateRetentionCost(sizeBytes, retentionMonths) {
  if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || !Number.isInteger(retentionMonths) || retentionMonths > COST_POLICY.maxRetentionMonths || retentionMonths < 0) {
    throw new Error('Size must be finite and non-negative; retention must be whole months, at most 120');
  }

  if (retentionMonths < MINIMUM_RETENTION_MONTHS) {
    throw new Error(`Minimum retention is ${MINIMUM_RETENTION_MONTHS} month(s)`);
  }

  if (sizeBytes <= INLINE_CONTENT_THRESHOLD) {
    return 0;
  }

  // Convert bytes to GB
  const sizeGB = sizeBytes / (1024 * 1024 * 1024);

  // Calculate cost in dollars
  const costDollars = sizeGB * retentionMonths * BASE_RATE_PER_GB_PER_MONTH;

  // No minimum charge: round up to the next whole cent, so any stored content costs at
  // least $0.01. The epsilon keeps float noise (300.00000000000006) from adding a cent.
  return Math.max(1, Math.ceil(costDollars * 100 - 1e-9));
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
  return `$${dollars.toFixed(2)}`;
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
