// Shape of the availability counts the 256t.us Worker reports to ContentMetadata (S23,
// todo/availability_stats.md). Shared so both sides agree on every field.
import { COST_POLICY } from './cost-policy.js';

export const LIMIT_REASONS = ['allowance', 'brake', 'requester', 'budget'];
export const REPORT_FIELDS = {
  served: ['included', 'purchased', 'funded', 'cache_hits'],
  limited: LIMIT_REASONS,
  unavailable: ['gone', 'legal', 'error']
};
/** The most one field may hold in a single report. Validation guards against bugs, not attackers. */
export const MAX_REPORT_FIELD = COST_POLICY.leaseSize * 1000;

/** All-zero counts. */
export function emptyCounts() {
  return Object.fromEntries(Object.entries(REPORT_FIELDS)
    .map(([group, keys]) => [group, Object.fromEntries(keys.map(k => [k, 0]))]));
}

/** True when no field is counted. */
export function countsEmpty(counts) {
  return Object.values(counts).every(group => Object.values(group).every(n => n === 0));
}

/**
 * Adds counts into a total, in place, and returns it. Missing fields count as zero.
 * @param {object} total counts shaped like emptyCounts()
 * @param {object} counts counts to add
 */
export function addCounts(total, counts) {
  for (const [group, keys] of Object.entries(REPORT_FIELDS)) {
    for (const key of keys) total[group][key] = (total[group]?.[key] || 0) + (counts?.[group]?.[key] || 0);
  }
  return total;
}

/**
 * Normalizes a report, or returns null if any field is invalid.
 * @param {unknown} report { id, served, limited, unavailable }
 * @returns {{ id: string, served: object, limited: object, unavailable: object } | null}
 */
export function validReport(report) {
  if (!report || typeof report !== 'object' || typeof report.id !== 'string' || !report.id || report.id.length > 64) return null;
  const counts = emptyCounts();
  for (const [group, keys] of Object.entries(REPORT_FIELDS)) {
    const values = report[group];
    if (values !== undefined && (typeof values !== 'object' || values === null)) return null;
    for (const key of keys) {
      const n = values?.[key] ?? 0;
      if (!Number.isSafeInteger(n) || n < 0 || n > MAX_REPORT_FIELD) return null;
      counts[group][key] = n;
    }
  }
  return { id: report.id, ...counts };
}
