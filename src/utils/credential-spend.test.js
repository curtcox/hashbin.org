import { describe, expect, it } from 'vitest';
import { findSpender, recordSpend, rollSpend, spendRoomCents } from './credential-spend.js';

describe('DBA monthly counter retention (B11 J5)', () => {
  it('refuses a new spender instead of evicting a live counter and resetting its allowance', () => {
    const now = new Date('2026-11-29T00:00:00Z');
    const profile = { dba_link: { account: 'acct_test' }, dba_credentials: [] };
    const fresh = id => ({ kind: 'dba', id, account: 'acct_test', scopes: ['content:write'], caveats: { monthly_spend_limit_cents: 1 } });
    for (let i = 0; i < 100; i++) {
      const record = findSpender(profile, fresh(`crd_${i}`), now);
      rollSpend(record, now, '2026-12-01T00:00:00Z'); recordSpend(record, 1);
    }
    expect(findSpender(profile, fresh('crd_overflow'), now)).toBeNull();
    expect(profile.dba_credentials).toHaveLength(100);
    expect(spendRoomCents(findSpender(profile, fresh('crd_0'), now))).toBe(0);
    // The next month's new credential can reuse a row whose counter has reset.
    expect(findSpender(profile, fresh('crd_next'), new Date('2026-12-02T00:00:00Z'))).not.toBeNull();
    expect(profile.dba_credentials).toHaveLength(100);
  });
});
