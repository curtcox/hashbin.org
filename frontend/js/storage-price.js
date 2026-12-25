// What an upload or extension costs. Keep in sync with src/utils/pricing.js, which charges it
// (storage-price.test.js compares them); GET /v1/prices has the same numbers.

/** Flat part of each upload or extension, in µ$: its operations and 100 included downloads. */
export const UPLOAD_MICRODOLLARS = 465;
/** Storage, in µ$ per GB (10^9 bytes) per month. */
export const STORAGE_MICRODOLLARS_PER_GB_MONTH = 28_500;

/**
 * Price in cents, exact to the µ$ and so usually a fraction of a cent. 64 bytes or less are free.
 * @param {number} sizeBytes
 * @param {number} months whole months
 */
export function storagePriceCents(sizeBytes, months) {
  if (sizeBytes <= 64) return 0;
  return (UPLOAD_MICRODOLLARS + Math.ceil(sizeBytes / 1e9 * months * STORAGE_MICRODOLLARS_PER_GB_MONTH - 1e-6)) / 10000;
}
