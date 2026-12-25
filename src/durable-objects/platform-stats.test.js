import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryState } from '../../test-utils/alias-fixture.js';
import { platformStats } from './clients/platform-stats.js';
import { PlatformStats } from './platform-stats.js';

const NOW = new Date('2026-12-25T10:30:00Z');
beforeEach(() => vi.useFakeTimers({ now: NOW }));
afterEach(() => vi.useRealTimers());

function fixture(initial) {
  const state = memoryState(initial), object = new PlatformStats(state, {});
  const client = platformStats({ PLATFORM_STATS: { idFromName: name => name, get: () => object } });
  const stats = async type => (await client.getStats({ type })).json();
  return { state, client, stats };
}

describe('PlatformStats', () => {
  it('reports every counter as zero before anything is recorded', async () => {
    const { stats } = fixture();
    expect(await stats('all')).toEqual({
      timestamp: NOW.toISOString(), period: 'all_time',
      content: { uploads_last_hour: 0, avg_uploads_per_hour: 0, total_files: 0, total_size_bytes: 0, inline_content_count: 0, total_downloads: 0 },
      financial: { total_revenue_cents: 0 },
    });
  });

  it('counts uploads and downloads', async () => {
    const { client, stats } = fixture();
    await client.recordUpload({ size_bytes: 1000 });
    await client.recordUpload({ size_bytes: 20, inline: true });
    await client.recordDownload();
    expect(await stats('content')).toMatchObject({ total_files: 2, total_size_bytes: 1020, inline_content_count: 1, total_downloads: 1 });
  });

  it('compares the last completed hour of uploads with the 24 before it', async () => {
    const { client, stats } = fixture();
    vi.setSystemTime(new Date('2026-12-25T08:10:00Z'));
    await client.recordUpload({ size_bytes: 1 });
    vi.setSystemTime(new Date('2026-12-25T09:10:00Z'));
    for (let i = 0; i < 3; i++) await client.recordUpload({ size_bytes: 1 });
    vi.setSystemTime(NOW);
    await client.recordUpload({ size_bytes: 1 });
    expect((await stats('all')).content).toMatchObject({ uploads_last_hour: 3, avg_uploads_per_hour: 1 / 24 });
  });

  it('counts each payment by type, in the month and in the total', async () => {
    const { client, stats } = fixture({ upload_payment_count: 4, upload_payment_total: 40, total_revenue_cents: 40 });
    await client.recordPayment({ type: 'upload_payment', amount_cents: 1.5 });
    await client.recordPayment({ type: 'cid_extension', amount_cents: 3 });
    await client.recordPayment({ type: 'rate_limit_purchase', amount_cents: 7 });
    const event = { user_id: 'u', period: '2026-12', id: 'e' };
    await client.recordDownloadRevenue({ ...event, sequence: 1, revenue_cents: 0.25 });
    await client.recordAliasRevenue({ ...event, sequence: 2, revenue_cents: 12 });
    await client.recordFeeRevenue({ ...event, sequence: 3, revenue_cents: 1.003 });
    const financial = await stats('financial');
    expect(financial.summary).toEqual({ total_revenue_cents: 64.753 });
    expect(financial.breakdown_by_type).toEqual({
      upload_payment: { count: 5, total_cents: 41.5 },
      cid_extension: { count: 1, total_cents: 3 },
      rate_limit_purchase: { count: 1, total_cents: 7 },
      funded_downloads: { total_cents: 0.25 },
      aliases: { total_cents: 12 },
      action_fees: { total_cents: 1.003 },
    });
    expect(await (await client.getRevenue({ period: '2026-12' })).json()).toEqual({ revenue_cents: 24.753 });
  });

  it.each([{ type: 'donation_received', amount_cents: 1 }, { type: 'upload_payment', amount_cents: 0 }, { type: 'upload_payment' }])(
    'refuses the payment %j', async payment => {
      const { client, state } = fixture();
      expect((await client.recordPayment(payment)).status).toBe(400);
      expect(state.values.size).toBe(0);
    });

  it('has no statistics for users, which nothing records', async () => {
    expect((await fixture().client.getStats({ type: 'users' })).status).toBe(400);
  });

  it('grants one export slot a minute', async () => {
    const { client } = fixture();
    const claim = async () => (await client.claimExportSlot()).json();
    expect(await claim()).toEqual({ limited: false });
    vi.advanceTimersByTime(45000);
    expect(await claim()).toEqual({ limited: true, retry_after_seconds: 15 });
    vi.advanceTimersByTime(15000);
    expect(await claim()).toEqual({ limited: false });
  });
});
