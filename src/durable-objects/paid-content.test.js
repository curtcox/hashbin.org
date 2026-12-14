import { describe, expect, it } from 'vitest';
import { PaymentRecord } from './payment-record.js';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { recordFundedContent, listFundedContent, FUNDED_CIDS_PER_MONTH } from './funded-content.js';

const cid = n => `cid${String(n).padStart(8, '0')}`;
const tx = (id, type, cidValue, extra = {}) => new Request('https://internal/transaction', { method: 'POST',
  body: JSON.stringify({ transaction_id: id, type, cid: cidValue, amount_cents: 1, ...extra }) });

describe('paid content index (S23)', () => {
  it('indexes uploads, extensions and bandwidth by CID, newest payment first, and ignores the rest', async () => {
    const state = memoryState(), records = new PaymentRecord(state, {});
    await records.fetch(tx('a', 'upload_payment', cid(1)));
    await records.fetch(tx('b', 'rate_limit_purchase', cid(2)));
    await records.fetch(tx('c', 'cid_extension', cid(1)));
    await records.fetch(tx('d', 'deposit', cid(3)));
    await records.fetch(tx('e', 'upload_payment', cid(4), { status: 'failed' }));
    const { items } = await (await records.fetch(new Request('https://internal/paid-content'))).json();
    expect(items.map(i => [i.cid, i.roles])).toEqual([[cid(1), ['extension', 'upload']], [cid(2), ['bandwidth']]]);
  });

  it('backfills charges recorded before the index existed, once', async () => {
    const state = memoryState({ 'tx:old': { transaction_id: 'old', type: 'upload_payment', cid: cid(9), status: 'success', created_at: '2026-01-01T00:00:00Z' },
      'tx-type:upload_payment:0000000000000001': 'old', 'transaction-count': 1, 'transaction-types': { upload_payment: 1 } });
    const records = new PaymentRecord(state, {});
    const first = await (await records.fetch(new Request('https://internal/paid-content'))).json();
    expect(first.items).toEqual([{ cid: cid(9), roles: ['upload'], first_paid_at: '2026-01-01T00:00:00Z', last_paid_at: '2026-01-01T00:00:00Z' }]);
    expect(await state.storage.get('paid-backfilled')).toBe(true);
  });

  it('adds funded files up to the monthly cap and keeps counting those already listed', async () => {
    const state = memoryState(), now = new Date('2026-12-14T00:00:00Z');
    const many = Object.fromEntries(Array.from({ length: FUNDED_CIDS_PER_MONTH }, (_, i) => [cid(i), 1]));
    await recordFundedContent(state.storage, many, now);
    await recordFundedContent(state.storage, { [cid(500)]: 1, [cid(0)]: 4, 'bad cid!': 1 }, now);
    expect(await state.storage.get(`funded:${cid(500)}`)).toBeUndefined();
    expect((await state.storage.get(`funded:${cid(0)}`)).served).toBe(5);
    await recordFundedContent(state.storage, { [cid(500)]: 1 }, new Date('2027-01-01T00:00:00Z'));
    expect(await state.storage.get(`funded:${cid(500)}`)).toMatchObject({ month: '2027-01', served: 1 });
    expect((await listFundedContent(state.storage)).length).toBe(FUNDED_CIDS_PER_MONTH + 1);
  });
});
