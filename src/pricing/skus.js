// The SKU cost model (PRINCIPLES.md §4.2.3): each paid action's worst-case marginal cost, built
// only from the rates in src/utils/cost-policy.js, next to the live price it is charged today.
// src/pricing/generate.js turns this into the price table and checks the margin band.
// All amounts are micro-dollars (µ$). Operation counts cite the code they were counted from.

import {
  COST_POLICY as P, DOWNLOAD_COST_DOLLARS, FUNDED_LEASE_COST_DOLLARS, IDENTIFIED_DOWNLOAD_UC, MIN_LEASE_CHARGE_UC,
  METER_ROWS_PER_CHARGE, STORAGE_GB_MONTH_COST_DOLLARS, UPLOAD_WITHOUT_DOWNLOADS_COST_DOLLARS, UPLOAD_WITH_DOWNLOADS_COST_DOLLARS, joinedSummaryWorstCostMicrodollars,
} from '../utils/cost-policy.js';
import { floorPrice } from './generate.js';
import {
  STORAGE_MICRODOLLARS_PER_GB_MONTH, UPLOAD_PRICE_MICRODOLLARS, GLOBAL_ALIAS_YEARLY_CENTS, PERSONAL_ALIAS_MONTHLY_CENTS,
  ALIAS_SALE_MINIMUM_FEE_CENTS, UPLOAD_WITHOUT_DOWNLOADS_PRICE_MICRODOLLARS,
} from '../utils/pricing.js';
import { MICRO_PER_CENT } from '../utils/money.js';


/** Cost, in µ$, of one action made of these Cloudflare operations. */
function operationsCost({ worker = 0, cpuMs = 0, doRequests = 0, rowsRead = 0, rowsWritten = 0, r2A = 0, r2B = 0 }) {
  return worker * P.workerPerMillion + cpuMs * P.workerCpuPerMillionMs + doRequests * P.doPerMillion +
    rowsRead * P.doRowsReadPerMillion + rowsWritten * P.doRowsWrittenPerMillion +
    r2A * P.r2ClassAPerMillion + r2B * P.r2ClassBPerMillion;
}

// Every charge writes the tally meter's rows (cost-policy.js); settlement is inside the (1 − k) share.
const METER = METER_ROWS_PER_CHARGE * P.doRowsWrittenPerMillion;
const DOWNLOAD = DOWNLOAD_COST_DOLLARS * 1e6;

// Operation bundles shared by paid actions (counted 2026-12-13 from the code paths):
// authentication with an API key (src/auth/middleware.js), a debit through the profile and tally's
// meter with a lease renewal (user-profile-balance.js, tally.js), and a transaction record
// (payment-record.js).
const AUTH = { doRequests: 3, rowsRead: 3, rowsWritten: 1 };
const DEBIT = { doRequests: 1, rowsRead: 5, rowsWritten: 5 };
const RECORD = { doRequests: 1, rowsRead: 4, rowsWritten: 6 };
const plus = (...bundles) => bundles.reduce((sum, bundle) => {
  for (const [key, value] of Object.entries(bundle)) sum[key] = (sum[key] || 0) + value;
  return sum;
}, {});
// devicebasedauth.org charges HashBin 10 µ$ per event token or receipt (docs/site-events.md).
const DBA_EVENT_FEE = 10;

const aliasRecurringCost = months =>
  months * 31 * P.aliasChangesPerDay * operationsCost({ worker: 1, cpuMs: 3, doRequests: 1, rowsRead: 4, rowsWritten: 2 }) +
  2 * 250 / 1e9 * (P.doStoragePerGBMonth + P.r2StoragePerGBMonth) * 1e6 + METER;

export const SKUS = {
  upload: {
    description: 'One upload or extension of a file above 64 bytes, with its included downloads (storage is charged separately)',
    unit: 'upload', charge: 'action',
    cost_microdollars: UPLOAD_WITH_DOWNLOADS_COST_DOLLARS * 1e6,
    price_microdollars: UPLOAD_PRICE_MICRODOLLARS,
    basis: `UPLOAD_COST_DOLLARS (the upload's operations and meter rows) plus ${P.downloadsPerUpload} included downloads at ${DOWNLOAD.toFixed(2)} µ$, each with a reservation of its own (a DO request, 3 row reads and a row write).`,
  },
  upload_without_downloads: {
    description: 'One upload of a file above 64 bytes with include_downloads=false, so without the flat downloads (storage is charged separately)',
    unit: 'upload', charge: 'action',
    cost_microdollars: UPLOAD_WITHOUT_DOWNLOADS_COST_DOLLARS * 1e6,
    price_microdollars: UPLOAD_WITHOUT_DOWNLOADS_PRICE_MICRODOLLARS,
    basis: "UPLOAD_COST_DOLLARS (the upload's operations and meter rows) plus one reservation, for a last batch of its storage's downloads too small to pay for its own.",
  },
  storage_gb_month: {
    description: 'Retention of one GB (10^9 bytes) for one month, with its included downloads',
    unit: 'GB-month', charge: 'rent',
    // R2 storage plus the downloads includedDownloads() grants per GB-month (cost-policy.js).
    cost_microdollars: STORAGE_GB_MONTH_COST_DOLLARS * 1e6,
    price_microdollars: STORAGE_MICRODOLLARS_PER_GB_MONTH,
    basis: `R2 storage at $${P.r2StoragePerGBMonth}/GB-month and ${P.downloadsPerGBMonth} included downloads per GB-month at ${DOWNLOAD.toFixed(2)} µ$ each.`,
  },
  identified_download: {
    description: 'One funded download (GET, HEAD or cache hit) on 256t.us, of a file of any size',
    unit: 'request', charge: 'action',
    cost_microdollars: DOWNLOAD + FUNDED_LEASE_COST_DOLLARS * 1e6 / P.leaseSize,
    price_microdollars: IDENTIFIED_DOWNLOAD_UC / 100,
    basis: `DOWNLOAD_COST_DOLLARS plus the lease allowance shared by a full ${P.leaseSize}-request lease. R2 egress is free, so the size does not change the cost or the price.`,
  },
  bandwidth_request: {
    description: 'One request of a prepaid bandwidth purchase for a file (the total rounds up to a cent)',
    unit: 'request', charge: 'action',
    cost_microdollars: DOWNLOAD,
    price_microdollars: IDENTIFIED_DOWNLOAD_UC / 100,
    basis: 'DOWNLOAD_COST_DOLLARS: the request, two R2 reads and the content Worker\'s CPU; reservations come in leases of up to 250 requests.',
  },
  funded_lease_minimum: {
    description: 'The least a funded download lease keeps',
    unit: 'lease', charge: 'action',
    // Worst case: every request the minimum pays for at the lowest price is served under it.
    // The lease allowance already counts the balance transaction, so no separate meter rows.
    cost_microdollars: FUNDED_LEASE_COST_DOLLARS * 1e6 + Math.ceil(MIN_LEASE_CHARGE_UC / IDENTIFIED_DOWNLOAD_UC) * DOWNLOAD,
    price_microdollars: MIN_LEASE_CHARGE_UC / 100,
    basis: `The lease allowance (8 DO requests, 20 row reads, 24 row writes) plus the ${Math.ceil(MIN_LEASE_CHARGE_UC / IDENTIFIED_DOWNLOAD_UC)} downloads it pays for.`,
  },
  dba_summary: {
    description: 'One devicebasedauth.org joined-account summary refresh',
    unit: 'summary', charge: 'action',
    cost_microdollars: joinedSummaryWorstCostMicrodollars() + METER,
    generated: true,
    basis: `joinedSummaryWorstCostMicrodollars(): 8 DO requests, 20 row writes and up to ${P.joinedSummaryMaxTransactions} receipts read twice.`,
  },
  personal_alias_month: {
    description: 'One personal alias for one month',
    unit: 'alias-month', charge: 'rent',
    // 31 days of the maximum daily changes plus two 250-byte records (src/utils/alias-names.test.js).
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 10, doRequests: 4, rowsRead: 6, rowsWritten: 13 }, AUTH, RECORD)) + aliasRecurringCost(1),
    price_microdollars: PERSONAL_ALIAS_MONTHLY_CENTS * MICRO_PER_CENT,
    basis: `${P.aliasChangesPerDay} changes a day for 31 days, each a Worker request, a DO request, 4 row reads and 2 writes.`,
  },
  global_alias_year: {
    description: 'One global alias for one year',
    unit: 'alias-year', charge: 'rent',
    // A claim or renewal (src/durable-objects/alias-record.js) plus a year of the maximum changes.
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 20, doRequests: 10, rowsRead: 130, rowsWritten: 34 }, AUTH)) + aliasRecurringCost(12),
    price_microdollars: GLOBAL_ALIAS_YEARLY_CENTS * MICRO_PER_CENT,
    basis: 'A claim or renewal plus a year of the maximum daily changes, priced as for personal aliases.',
    ceiling_reason: 'Abuse deterrent (owner decision 2026-12-13): discourages squatting and wash sales of scarce global names.',
  },
  alias_sale_fee_minimum: {
    description: 'The smallest seller fee on an alias sale',
    unit: 'sale', charge: 'action',
    // Listing, offer and transfer; each returned competing offer adds 2 DO requests (up to 99).
    cost_microdollars: operationsCost(plus({ worker: 2, cpuMs: 20, doRequests: 10 + 2 * 99, rowsRead: 20 + 4 * 99, rowsWritten: 20 + 4 * 99 }, AUTH)) + 2 * METER,
    price_microdollars: ALIAS_SALE_MINIMUM_FEE_CENTS * MICRO_PER_CENT,
    basis: 'Listing, held offer and transfer across the alias record and both profiles, and up to 99 returned offers.',
    ceiling_reason: 'Abuse deterrent (owner decision 2026-12-13): discourages squatting and wash sales of scarce global names.',
  },
  site_event: {
    description: 'One site event delivered to devicebasedauth.org (content.published, balance and alias events)',
    unit: 'event', charge: 'action',
    // Staged inside the request that caused it, delivered from the profile alarm.
    cost_microdollars: operationsCost(plus({ doRequests: 2, rowsRead: 58, rowsWritten: 3 }, DEBIT, RECORD)) + 3 * DBA_EVENT_FEE + METER,
    generated: true,
    basis: 'Staging (58 row reads), alarm delivery and a transaction record, plus up to two DBA event tokens and a receipt at 10 µ$ each.',
  },
  import_run: {
    description: 'One import of a file at a fixed version (the upload is charged separately)',
    unit: 'import', charge: 'action',
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 50, doRequests: 4, rowsRead: 10, rowsWritten: 6, r2B: 1 }, AUTH)) + METER,
    generated: true,
    basis: 'The request, 4 DO requests and an R2 read around the upload; DBA import fees are paid from the user\'s own DBA balance.',
  },
  import_setup: {
    description: 'Setting up or finishing an import source',
    unit: 'setup', charge: 'action',
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 20, doRequests: 3, rowsRead: 3, rowsWritten: 1 }, DEBIT)) + METER,
    generated: true,
    basis: 'The request, 4 DO requests and a debit.',
  },
  provenance: {
    description: 'Attaching one provenance statement to content',
    unit: 'statement', charge: 'action',
    // Verifying the statement reads and hashes the content (up to 90 MB).
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 300, doRequests: 4, rowsRead: 4, rowsWritten: 1, r2B: 1 }, AUTH, DEBIT)) + METER,
    generated: true,
    basis: 'The request, an R2 read and up to 300 ms hashing it, 5 DO requests and a debit.',
  },
  living_run: {
    description: 'One run of a living document (the upload is charged separately)',
    unit: 'run', charge: 'action',
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 50, doRequests: 8, rowsRead: 12, rowsWritten: 4, r2B: 1 }, AUTH)) + METER,
    generated: true,
    basis: 'The request, 8 DO requests and an R2 read around the upload; model and import fees are paid from the user\'s own DBA balance.',
  },
  living_setup: {
    description: 'Creating a living document',
    unit: 'setup', charge: 'action',
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 20, doRequests: 6, rowsRead: 6, rowsWritten: 1, r2B: 1 }, DEBIT)) + METER,
    generated: true,
    basis: 'The request, 7 DO requests, an R2 read and a debit.',
  },
  publish_step: {
    description: 'One Publish step (summary, alt text, translation or keywords)',
    unit: 'step', charge: 'action',
    // Steps read the whole object into memory; the model fee is paid from the user's DBA balance.
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 300, doRequests: 5, rowsRead: 4, rowsWritten: 2, r2B: 1 }, DEBIT)) + METER,
    generated: true,
    basis: 'The request, an R2 read of the whole object, 6 DO requests and a debit, all charged to the first step.',
  },
  publish_back: {
    description: 'Publishing content back to its source (for example a GitHub repository)',
    unit: 'publish', charge: 'action',
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 50, doRequests: 3, rowsRead: 3, r2B: 1 }, DEBIT)) + METER,
    generated: true,
    basis: 'The request, 4 DO requests, an R2 read and a debit.',
  },
  publish_steps_setup: {
    description: 'Setting up or finishing Publish steps',
    unit: 'setup', charge: 'action',
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 20, doRequests: 3, rowsRead: 3, rowsWritten: 1 }, DEBIT)) + METER,
    generated: true,
    basis: 'The request, 4 DO requests and a debit, as for import setup.',
  },
  dispute_message: {
    description: 'One message from an uploader to the reporter of a dispute (reporter replies are free)',
    unit: 'message', charge: 'action',
    // src/api/dispute-messages.js: content metadata, a check and a send on the DisputeRecord
    // (active dispute, history and thread rows), a debit, and the thread kept for ten years.
    cost_microdollars: operationsCost(plus({ worker: 1, cpuMs: 10, doRequests: 3, rowsRead: 7, rowsWritten: 1 }, AUTH, DEBIT)) +
      2000 * 4 / 1e9 * 120 * P.doStoragePerGBMonth * 1e6 + METER,
    generated: true,
    basis: 'The request, 3 DO requests reading the dispute and its thread, a debit, and up to 2,000 characters (8 KB worst case) kept for 120 months.',
  },
};

// A generated SKU is charged its generated price: the lowest whole-µ$ price meeting the floor.
for (const sku of Object.values(SKUS)) if (sku.generated) sku.price_microdollars = floorPrice(sku.cost_microdollars);

/** The live price of each SKU, in whole µ$ where generated. Charge these, never a copy. */
export const PRICE_MICRODOLLARS = Object.freeze(Object.fromEntries(Object.entries(SKUS).map(([id, sku]) => [id, sku.price_microdollars])));
