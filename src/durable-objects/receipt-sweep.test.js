import { describe, it, expect, vi } from 'vitest';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { maintainPersonalAliases, SWEEP_PAGE } from './personal-aliases.js';

const DAY = 86400000;
function owner(rows) {
  const state = memoryState({ profile: { user_id: 'u', balance_cents: 0 }, ...rows });
  const list = vi.spyOn(state.storage, 'list');
  return { state, list, env: { ENVIRONMENT: 'local' }, nextMonthlyReset: () => new Date(Date.now() + 30 * DAY) };
}

describe('receipt sweep', () => {
  it('reads at most a page of receipts per alarm and finishes the pass over several', async () => {
    const now = Date.now(), rows = {};
    for (let i = 0; i < 700; i++) rows[`balance-receipt:${String(i).padStart(4, '0')}`] = { until: now - 1 };
    rows['alias-change-receipt:keep'] = { until: now + 5 * DAY };
    rows['alias-receipt:pending'] = { until: now - 1, requires_ack: true };
    const o = owner(rows);
    const nexts = [];
    for (let alarm = 0; alarm < 4; alarm++) {
      o.list.mockClear();
      nexts.push(await maintainPersonalAliases(o));
      const read = (await Promise.all(o.list.mock.results.map(r => r.value))).reduce((n, map) => n + map.size, 0);
      expect(read).toBeLessThanOrEqual(SWEEP_PAGE);
    }
    const left = [...o.state.values.keys()].filter(key => key.includes('receipt:'));
    expect(left.sort()).toEqual(['alias-change-receipt:keep', 'alias-receipt:pending']);
    expect(nexts.slice(0, 2).every(next => next <= now + 60000)).toBe(true);
    expect(nexts[2]).toBeGreaterThan(now + 60000);
    expect(nexts[2]).toBeLessThanOrEqual(Date.now() + DAY);
    expect(o.state.values.has('receipt-sweep')).toBe(false);
  });
  it('finishes a small account in one alarm without writing sweep state', async () => {
    const now = Date.now();
    const o = owner({ 'alias-receipt:a': { until: now - 1 }, 'balance-receipt:b': { until: now + DAY } });
    expect(await maintainPersonalAliases(o)).toBe(now + DAY);
    expect(o.state.values.has('alias-receipt:a')).toBe(false);
    expect(o.state.values.has('receipt-sweep')).toBe(false);
  });
});
