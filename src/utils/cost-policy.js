// USD list prices, reviewed 2026-10-24. See docs/cost-safety.md for sources.
// Use marginal prices (ignore included usage) so estimates err on the safe side.
import { MICRO_PER_CENT } from './money.js';

export const COST_POLICY = Object.freeze({
  joinedSummaryMaxTransactions: 10000,
  workerPerMillion: 0.30,
  workerCpuPerMillionMs: 0.02,
  r2StoragePerGBMonth: 0.015,
  r2ClassAPerMillion: 4.50,
  r2ClassBPerMillion: 0.36,
  r2EgressPerGB: 0,
  doPerMillion: 0.15,
  doDurationPerMillionGBSeconds: 12.50,
  doRowsReadPerMillion: 0.001,
  doRowsWrittenPerMillion: 1,
  doStoragePerGBMonth: 0.20,
  revenueKept: 0.92,
  fixedMonthlyCents: 405, // HashBin's five domains ($48.60/yr); Workers Paid belongs to tally
  projectionAlertCents: 2500,
  projectionBrakeCents: 5000,
  runOriginMonthlyCapCents: 500,
  downloadsPerGBMonth: 2000,
  minimumDownloads: 5000,
  maxRetentionMonths: 120,
  inlineUploadsPerHour: 60,
  uploadOperationsPerAccount: 100,
  aliasChangesPerDay: 60, // owner decision 2026-12-13: keeps a personal alias at 1¢/month above the margin floor
  personalAliasesPerAccount: 1000,
  aliasSalesAlertDailyCents: 5000,
  cacheSeconds: 3600,
  leaseSize: 250,
  leaseSeconds: 60,
  downloadCpuMs: 10
});

// Includes two R2 reads, the content Worker's full CPU limit, and amortized counters.
export const DOWNLOAD_COST_DOLLARS = (COST_POLICY.workerPerMillion +
  2 * COST_POLICY.r2ClassBPerMillion + COST_POLICY.downloadCpuMs * COST_POLICY.workerCpuPerMillionMs + 0.02) / 1e6;

export function downloadCostDollars(content) {
  return DOWNLOAD_COST_DOLLARS + (content.r2_meta_version === 2 ? 0 : 2 * COST_POLICY.r2ClassBPerMillion / 1e6);
}

// One upload's worst-case operations (src/api/content-upload.js), reserved from what it paid
// before any download allowance: the request and up to 300 ms CPU hashing 90 MB, about 17 DO
// requests with authentication, 28 row reads plus the 1,000-row expiry scan, 31 row writes, and
// one R2 put.
export const UPLOAD_COST_DOLLARS = (COST_POLICY.workerPerMillion + 300 * COST_POLICY.workerCpuPerMillionMs +
  17 * COST_POLICY.doPerMillion + 1028 * COST_POLICY.doRowsReadPerMillion + 31 * COST_POLICY.doRowsWrittenPerMillion +
  COST_POLICY.r2ClassAPerMillion) / 1e6;

export function downloadAllowance(content) {
  if (!content || content.size_bytes <= 64) return 0;
  const payments = content.retention_payments || [];
  const paid = payments.reduce((sum, p) => sum + Math.max(0, p.amount_cents || 0), 0) / 100;
  if (!paid) return 0;
  const gbMonths = content.size_bytes / 1024 ** 3 * (content.retention_months || 0);
  const suggested = Math.max(COST_POLICY.minimumDownloads, Math.floor(gbMonths * COST_POLICY.downloadsPerGBMonth));
  // The suggested 5,000 minimum alone can exceed the margin near the 1-cent
  // rounding boundary. Reserve storage and upload costs, and the margin floor
  // (kept ≥ 1.5 × cost, PRICE_FLOOR_COST_MULTIPLE), before granting it.
  const available = Math.max(0, paid * COST_POLICY.revenueKept / PRICE_FLOOR_COST_MULTIPLE -
    content.size_bytes / 1e9 * (content.retention_months || 0) * COST_POLICY.r2StoragePerGBMonth - UPLOAD_COST_DOLLARS);
  return Math.min(suggested, Math.floor(available / downloadCostDollars(content)));
}

export function retentionWithinCap(expiresAt, months, now = new Date()) {
  if (!Number.isInteger(months) || months < 1 || months > COST_POLICY.maxRetentionMonths) return false;
  const end = new Date(Math.max(now.getTime(), new Date(expiresAt || now).getTime()));
  end.setUTCMonth(end.getUTCMonth() + months);
  const cap = new Date(now);
  cap.setUTCMonth(cap.getUTCMonth() + COST_POLICY.maxRetentionMonths);
  return Number.isFinite(end.getTime()) && end <= cap;
}

// Planning allowance for checks, lease/return, receipt lookup/index/cleanup,
// alarm/outbox, a balance transaction and two revenue events. Calibrate from
// production usage. MIN_LEASE_CHARGE_UC makes a cold lease used once cover it.
export const FUNDED_LEASE_COST_DOLLARS = (8 * COST_POLICY.doPerMillion +
  20 * COST_POLICY.doRowsReadPerMillion + 24 * COST_POLICY.doRowsWrittenPerMillion) / 1e6;

// HashBin's margin floor (PRINCIPLES.md §4.2.1): price × revenueKept ≥ 1.5 × worst-case cost.
export const PRICE_FLOOR_COST_MULTIPLE = 1.5;

// The price of one identified download, in micro-cents (one millionth of a cent): the generated
// floor for a download plus its share of a full lease, in whole µ$ (src/pricing/ checks it).
// R2 egress is free, so a large file costs what a small one does and the price is flat
// (owner decision 2026-12-13, ^sku-ceiling).
export const IDENTIFIED_DOWNLOAD_UC = Math.ceil(PRICE_FLOOR_COST_MULTIPLE *
  (DOWNLOAD_COST_DOLLARS + FUNDED_LEASE_COST_DOLLARS / COST_POLICY.leaseSize) * 1e6 / COST_POLICY.revenueKept) * 100;

// Micro-cents. The size is still validated, though it no longer changes the price.
// The same price in dollars, for prepaid bandwidth purchases (src/utils/rate-limit-pricing.js).
export const DOWNLOAD_PRICE_DOLLARS = IDENTIFIED_DOWNLOAD_UC / 1e8;

export function identifiedDownloadPriceUc(sizeBytes) {
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) throw new Error('Invalid content size');
  return IDENTIFIED_DOWNLOAD_UC;
}

// The least a funded lease keeps, in micro-cents (PRINCIPLES.md §4.2.1). A lease used fewer times
// than this covers keeps this much when its remainder is returned; busier leases are unaffected.
// It must meet the floor for the lease's overhead plus every download served under it:
// kept·M ≥ 1.5·(lease + ⌈M / price⌉·download) at the lowest price.
export const MIN_LEASE_CHARGE_UC = (() => {
  const floorMet = charge => COST_POLICY.revenueKept * charge >= PRICE_FLOOR_COST_MULTIPLE *
    (FUNDED_LEASE_COST_DOLLARS + Math.ceil(charge / IDENTIFIED_DOWNLOAD_UC) * DOWNLOAD_COST_DOLLARS) * 1e8;
  let charge = Math.ceil(PRICE_FLOOR_COST_MULTIPLE * FUNDED_LEASE_COST_DOLLARS * 1e8 /
    (COST_POLICY.revenueKept - PRICE_FLOOR_COST_MULTIPLE * DOWNLOAD_COST_DOLLARS * 1e8 / IDENTIFIED_DOWNLOAD_UC));
  while (!floorMet(charge)) charge++;
  return charge;
})();

// tally (../tally docs/PLAN.md §7): every charge reaches the meter as whole cents, and settling
// costs tally at most S = 21 µ$ per settle_amount (10,000 µ$) settled, plus the meter's own row
// writes here. Card fees are added on top by tally now, so the share revenueKept sets aside
// (1 - 0.92) is free to cover this; tallyOverheadMicrodollars must stay inside it (tally-overhead.test.js).
export const TALLY_SETTLEMENT_MICRODOLLARS = 21;
export const TALLY_SETTLE_AMOUNT_MICRODOLLARS = MICRO_PER_CENT;
export const METER_ROWS_PER_CHARGE = 2;

/** Worst-case tally cost of one charge of `cents`, in µ$ (whole µ$, rounded up). */
export function tallyOverheadMicrodollars(cents) {
  if (!Number.isSafeInteger(cents) || cents < 1) throw new Error('Invalid charge');
  return Math.ceil(cents * MICRO_PER_CENT * TALLY_SETTLEMENT_MICRODOLLARS / TALLY_SETTLE_AMOUNT_MICRODOLLARS) +
    METER_ROWS_PER_CHARGE * COST_POLICY.doRowsWrittenPerMillion;
}

/** Bounded joined summary: authentication, debit/history writes and at most 10k receipts. µ$. */
export function joinedSummaryWorstCostMicrodollars() {
  const p = COST_POLICY;
  return p.workerPerMillion + 8 * p.doPerMillion + 20 * p.doRowsWrittenPerMillion +
    2 * p.joinedSummaryMaxTransactions * p.doRowsReadPerMillion + 500 * p.workerCpuPerMillionMs;
}
