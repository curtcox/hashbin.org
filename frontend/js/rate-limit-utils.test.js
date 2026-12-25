import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatDuration, formatTimeUntil } from './rate-limit-utils.js';

const MINUTE = 60, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

describe('formatDuration', () => {
  it.each([
    [0, '0 second'], [1, '1 second'], [59, '59 seconds'], [MINUTE, '1 minute'], [2 * MINUTE + 5, '2 minutes'],
    [HOUR, '1 hour'], [HOUR + 2 * MINUTE, '1 hour, 2 minutes'], [DAY, '1 day'], [DAY + 5 * MINUTE, '1 day'],
    [30 * DAY + HOUR, '30 days, 1 hour'],
  ])('%i seconds is "%s"', (seconds, text) => expect(formatDuration(seconds)).toBe(text));
});

describe('formatTimeUntil', () => {
  beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-25T00:00:00Z') }));
  afterEach(() => vi.useRealTimers());

  it.each([
    [-5, 'Now'], [0, 'Now'], [1, '1 second'], [90, '1 minute'], [2 * HOUR + MINUTE, '2 hours'], [3 * DAY + HOUR, '3 days'],
  ])('%i seconds away is "%s"', (seconds, text) => {
    expect(formatTimeUntil(new Date(Date.now() + seconds * 1000).toISOString())).toBe(text);
  });

  it('says a purchase is required when nothing is scheduled', () => {
    expect(formatTimeUntil(null)).toBe('Never (purchase required)');
  });
});
