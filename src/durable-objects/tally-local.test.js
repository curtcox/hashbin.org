import { describe, expect, it } from 'vitest';
import { fakeTally } from '../../test-utils/fake-tally.js';
import { memoryStorage } from '../vendor/tally/memory-storage.js';
import { devFund, funds } from './tally.js';

const ORIGIN = 'http://127.0.0.1:8791';

function owner() {
  const TALLY = fakeTally();
  return { state: { storage: memoryStorage() }, env: { ENVIRONMENT: 'local', TALLY, TALLY_KEY: 'tly_hashbin_test', TALLY_ORIGIN: ORIGIN } };
}

describe('local play money', () => {
  it('says which local tally does not answer', async () => {
    const local = owner();
    local.env.TALLY.down = true;
    expect(await devFund(local.env, 'local_u1', 100, 'k')).toEqual({ ok: false, status: 503, error: `No local tally answers at ${ORIGIN} (docs/local-development.md)` });
  });

  it('fails a balance read while a legacy balance cannot reach tally, then carries it once', async () => {
    const local = owner();
    const profile = { user_id: 'u1', balance_cents: 250 };
    local.env.TALLY.down = true;
    await expect(funds(local, profile)).rejects.toThrow('No local tally answers');
    expect(await local.state.storage.get('tally:carried')).toBeUndefined();
    local.env.TALLY.down = false;
    expect((await funds(local, profile)).balance_cents).toBe(250);
    expect((await funds(local, profile)).balance_cents).toBe(250);
  });
});
