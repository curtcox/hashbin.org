/**
 * Shared time and byte unit constants.
 * Import from here instead of duplicating raw millisecond, second, or KiB/MiB literals.
 */

export const SECOND_MS = 1000;
export const MINUTE_MS = 60 * SECOND_MS;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export const HOUR_SECONDS = 3600;
export const DAY_SECONDS = 24 * HOUR_SECONDS;

export const KIB = 1024;
export const MIB = 1024 * KIB;
