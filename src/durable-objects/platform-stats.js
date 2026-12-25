import { handleBackupRequest } from '../utils/backup.js';
import { jsonResponse } from '../api/conventions.js';

const HOUR_MS = 3600000;
const EXPORT_INTERVAL_MS = 60000;
const UPLOAD_VELOCITY = 'velocity:total_uploads';

/** Balance charges recorded one by one, each kept as `<type>_count` and `<type>_total` (cents). */
const PAYMENT_TYPES = ['upload_payment', 'cid_extension', 'rate_limit_purchase'];
const CONTENT_KEYS = ['total_uploads', 'total_uploads_bytes', 'inline_content_count', 'total_downloads'];
const REVENUE_KEYS = ['total_revenue_cents', 'download_revenue_cents', 'alias_revenue_cents', 'fee_revenue_cents',
  ...PAYMENT_TYPES.flatMap(type => [`${type}_count`, `${type}_total`])];

const currentPeriod = () => new Date().toISOString().slice(0, 7);
// Funded downloads cost fractions of a cent; rounding keeps their sums free of float drift.
const roundCents = cents => Math.round(cents * 1e6) / 1e6;

async function add(storage, key, value) {
  await storage.put(key, roundCents(((await storage.get(key)) || 0) + value));
}

/**
 * PlatformStats Durable Object
 * Platform-wide counters. Every number it reports is one something records: uploads, downloads
 * and revenue. Deposits and balances are tally's.
 */
export class PlatformStats {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.queue = Promise.resolve();
  }

  async fetch(request) {
    const backupResponse = await handleBackupRequest(this.state, request);
    if (backupResponse) return backupResponse;

    const operation = this.queue.then(() => this.handleRequest(request));
    this.queue = operation.catch(() => {});
    return operation;
  }

  async handleRequest(request) {
    const url = new URL(request.url);
    try {
      switch (`${request.method} ${url.pathname}`) {
        case 'POST /upload': return await this.recordUpload(await request.json());
        case 'POST /download': return await this.recordDownload();
        case 'POST /payment': return await this.recordPayment(await request.json());
        case 'POST /download-revenue': return await this.recordOutboxRevenue(await request.json(), 'download_revenue_cents');
        case 'POST /alias-revenue': return await this.recordOutboxRevenue(await request.json(), 'alias_revenue_cents');
        case 'POST /fee-revenue': return await this.recordOutboxRevenue(await request.json(), 'fee_revenue_cents');
        case 'POST /export-slot': return await this.claimExportSlot();
        case 'GET /revenue': return Response.json({ revenue_cents: (await this.state.storage.get(`revenue:${url.searchParams.get('period')}`)) || 0 });
        case 'GET /revenue/monthly': return await this.monthlyRevenue(url.searchParams);
        case 'GET /stats': return await this.getStats(url.searchParams.get('type') || 'all');
        default: return new Response('Not Found', { status: 404 });
      }
    } catch (error) {
      console.error('PlatformStats error:', error);
      return jsonResponse({ error: error.message }, 500);
    }
  }

  async recordUpload({ size_bytes: sizeBytes, inline = false }) {
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) return Response.json({ error: 'Invalid upload' }, { status: 400 });
    return this.state.storage.transaction(async storage => {
      await add(storage, 'total_uploads', 1);
      await add(storage, 'total_uploads_bytes', sizeBytes);
      if (inline) await add(storage, 'inline_content_count', 1);
      const hour = Math.floor(Date.now() / HOUR_MS);
      const history = (await storage.get(UPLOAD_VELOCITY)) || {};
      history[hour] = (history[hour] || 0) + 1;
      for (const old of Object.keys(history)) if (Number(old) < hour - 25) delete history[old];
      await storage.put(UPLOAD_VELOCITY, history);
      return Response.json({ recorded: true });
    });
  }

  async recordDownload() {
    await add(this.state.storage, 'total_downloads', 1);
    return Response.json({ recorded: true });
  }

  /** One balance charge, in cents, counted by type and in the month's and all-time revenue. */
  async recordPayment({ type, amount_cents: amountCents }) {
    if (!PAYMENT_TYPES.includes(type) || !Number.isFinite(amountCents) || amountCents <= 0) {
      return Response.json({ error: 'Invalid payment' }, { status: 400 });
    }
    return this.state.storage.transaction(async storage => {
      await add(storage, `${type}_count`, 1);
      for (const key of [`${type}_total`, 'total_revenue_cents', `revenue:${currentPeriod()}`]) await add(storage, key, amountCents);
      return Response.json({ recorded: true });
    });
  }

  /** Revenue a UserProfile or AliasRecord delivers from its durable outbox (negative when returned). */
  async recordOutboxRevenue(event, totalKey) {
    if (typeof event.user_id !== 'string' || !event.user_id || !Number.isSafeInteger(event.sequence) || event.sequence < 1 || typeof event.id !== 'string' || !/^\d{4}-\d{2}$/.test(event.period) || !Number.isFinite(event.revenue_cents)) return Response.json({ error: 'Invalid revenue' }, { status: 400 });
    return this.state.storage.transaction(async storage => {
      // UserProfile delivers its durable outbox in sequence. Keep one cursor
      // per account rather than a permanent row for every download lease.
      const cursor = `download-sequence:${event.user_id}`;
      if (event.sequence > ((await storage.get(cursor)) || 0)) {
        for (const key of [`revenue:${event.period}`, 'total_revenue_cents', totalKey]) await add(storage, key, event.revenue_cents);
        await storage.put(cursor, event.sequence);
      }
      return Response.json({ recorded: true });
    });
  }

  /** Revenue per calendar month, newest last, for the published books (src/api/books.js). */
  async monthlyRevenue(searchParams) {
    const count = Math.max(1, Math.min(Number.parseInt(searchParams.get('months') || '12', 10) || 12, 24));
    const now = new Date(), periods = [];
    for (let i = count - 1; i >= 0; i--) periods.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
    const stored = await this.state.storage.get(periods.map(period => `revenue:${period}`));
    return Response.json({ months: periods.map(period => ({ period, revenue_cents: stored.get(`revenue:${period}`) || 0 })) });
  }

  /** Allow one admin export a minute, whichever isolate asks. */
  async claimExportSlot() {
    const now = Date.now();
    const last = Date.parse((await this.state.storage.get('last_export_at')) || '');
    if (now - last < EXPORT_INTERVAL_MS) {
      return Response.json({ limited: true, retry_after_seconds: Math.ceil((EXPORT_INTERVAL_MS - (now - last)) / 1000) });
    }
    await this.state.storage.put('last_export_at', new Date(now).toISOString());
    return Response.json({ limited: false });
  }

  /** @param {string} type `all`, `financial` or `content` */
  async getStats(type) {
    const timestamp = new Date().toISOString();
    if (type === 'content') return jsonResponse({ timestamp, ...await this.contentStats() });
    if (type === 'financial') return jsonResponse({ timestamp, ...await this.financialStats() });
    if (type !== 'all') return jsonResponse({ error: 'Invalid stats type' }, 400);
    const { summary } = await this.financialStats();
    return jsonResponse({
      timestamp,
      period: 'all_time',
      content: { ...await this.uploadRate(), ...await this.contentStats() },
      financial: summary
    });
  }

  /** Uploads in the last completed hour, and the hourly average of the 24 before it. */
  async uploadRate() {
    const history = (await this.state.storage.get(UPLOAD_VELOCITY)) || {};
    const completedHour = Math.floor(Date.now() / HOUR_MS) - 1;
    const normal = Array.from({ length: 24 }, (_, i) => history[completedHour - 1 - i] || 0);
    return { uploads_last_hour: history[completedHour] || 0, avg_uploads_per_hour: normal.reduce((a, b) => a + b, 0) / 24 };
  }

  async contentStats() {
    const stored = await this.state.storage.get(CONTENT_KEYS);
    return {
      total_files: stored.get('total_uploads') || 0,
      total_size_bytes: stored.get('total_uploads_bytes') || 0,
      inline_content_count: stored.get('inline_content_count') || 0,
      total_downloads: stored.get('total_downloads') || 0
    };
  }

  async financialStats() {
    const stored = await this.state.storage.get(REVENUE_KEYS);
    const cents = key => stored.get(key) || 0;
    return {
      summary: { total_revenue_cents: cents('total_revenue_cents') },
      breakdown_by_type: {
        ...Object.fromEntries(PAYMENT_TYPES.map(type => [type, { count: cents(`${type}_count`), total_cents: cents(`${type}_total`) }])),
        funded_downloads: { total_cents: cents('download_revenue_cents') },
        aliases: { total_cents: cents('alias_revenue_cents') },
        action_fees: { total_cents: cents('fee_revenue_cents') }
      }
    };
  }
}
