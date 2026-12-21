/** Micro-dollars per cent ($0.01 = 10,000 µ$; $1.00 = 1,000,000 µ$). */
export const MICRO_PER_CENT = 10_000;

/** Whole µ$ for a cents amount that came from µ$ (cents may be fractional). */
export function centsToMicrodollars(cents) {
  return Math.round(cents * MICRO_PER_CENT);
}

/** Cents for a micro-dollar amount (may be a fraction of a cent). */
export function microdollarsToCents(microdollars) {
  return microdollars / MICRO_PER_CENT;
}
