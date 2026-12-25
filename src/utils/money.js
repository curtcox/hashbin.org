/** Micro-dollars per cent ($0.01 = 10,000 µ$; $1.00 = 1,000,000 µ$). */
export const MICRO_PER_CENT = 10_000;

/** Whole µ$ for a cents amount that came from µ$ (cents may be fractional). */
export function centsToMicrodollars(cents) {
  return Math.round(cents * MICRO_PER_CENT);
}

/**
 * A price as API responses say it: `cost_cents` is whole cents, rounded up (spec/protocol.md), which
 * clients built before µ$ prices require and can use as a ceiling; `cost_microdollars` is the charge.
 * @param {number} cents the price in cents, which may be a fraction
 */
export function priceFields(cents) {
  const cost_microdollars = centsToMicrodollars(cents);
  return { cost_cents: Math.ceil(cost_microdollars / MICRO_PER_CENT), cost_microdollars };
}

/** The spendable balance in cents, to the µ$, from a balance reply (its `balance_cents` rounds down). */
export function exactBalanceCents({ balance_microdollars, balance_cents }) {
  return Number.isFinite(balance_microdollars) ? balance_microdollars / MICRO_PER_CENT : balance_cents;
}

/** Cents for a micro-dollar amount (may be a fraction of a cent). */
export function microdollarsToCents(microdollars) {
  return microdollars / MICRO_PER_CENT;
}
