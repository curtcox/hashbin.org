import { describe, expect, it } from 'vitest';
import { fakeTally } from '../../test-utils/fake-tally.js';
import { memoryStorage } from '../vendor/tally/memory-storage.js';
import { meterOf, settleForMove } from './tally.js';

function fixture() {
  const TALLY = fakeTally();
  TALLY.fund('payer', 1000000);
  return { state: { storage: memoryStorage() }, env: { TALLY, TALLY_KEY: 'tly_hashbin_test' } };
}

describe('account move settlement barrier', () => {
  it('books consumption before the replacement profile can refresh its allowance', async () => {
    const owner = fixture();
    expect((await meterOf(owner).authorize('payer', 10000)).ok).toBe(true);
    expect(owner.env.TALLY.hold('payer')).toBe(1000000);
    expect(await settleForMove(owner)).toBe(true);
    expect(owner.env.TALLY.hold('payer')).toBe(990000);
    expect(await settleForMove(owner)).toBe(true);
    expect(owner.env.TALLY.hold('payer')).toBe(990000);
  });

  it('refuses a move while settlement is unavailable or waiting to retry', async () => {
    const owner = fixture();
    await meterOf(owner).authorize('payer', 10000);
    owner.env.TALLY.down = true;
    expect(await settleForMove(owner)).toBe(false);
    owner.env.TALLY.down = false;
    expect(await settleForMove(owner)).toBe(false);
    expect(owner.env.TALLY.hold('payer')).toBe(1000000);
  });

  it('refuses to move live reservations', async () => {
    const owner = fixture();
    expect((await meterOf(owner).reserve('payer', 10000, { id: 'operation' })).ok).toBe(true);
    expect(await settleForMove(owner)).toBe(false);
  });

  it('allows an unmigrated profile with no meter state', async () => {
    expect(await settleForMove({ state: { storage: memoryStorage() }, env: {} })).toBe(true);
  });
});
