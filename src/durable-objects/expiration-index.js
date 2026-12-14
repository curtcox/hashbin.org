import { handleBackupRequest } from '../utils/backup.js';

/**
 * ExpirationIndex Durable Object: the single global index of when content expires.
 *
 * One row per file, `exp:<YYYY-MM-DD>:<cid>`, so no value grows with the number of uploads
 * and a day's expiries can be read a page at a time. The daily expiry job removes each row
 * once the file is deleted, or moves it when the file was extended. Older versions kept one
 * array per date (`"2026-01-23": [cid, ...]`); those are moved into rows when touched.
 */

export const ROW_PREFIX = 'exp:';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Legacy date arrays moved into rows per /expired read, so a large backlog never lands on one request.
const MIGRATE_DATES = 4;
const MAX_PAGE = 1000;
const STATS_LIMIT = 10000;

function dateOf(value) {
  const date = typeof value === 'string' ? value.split('T')[0] : '';
  if (!DATE.test(date)) throw Object.assign(new Error('Invalid date'), { status: 400 });
  return date;
}

function validCid(cid) {
  if (typeof cid !== 'string' || !cid || cid.length > 200) throw Object.assign(new Error('Invalid hash_256t'), { status: 400 });
  return cid;
}

const rowKey = (date, cid) => `${ROW_PREFIX}${date}:${cid}`;

export class ExpirationIndex {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const backupResponse = await handleBackupRequest(this.state, request);
    if (backupResponse) return backupResponse;

    const url = new URL(request.url);
    const method = request.method;

    try {
      if (url.pathname === '/register' && method === 'POST') return await this.register(await request.json());
      // A file deleted, or indexed under a date it no longer expires on
      if (url.pathname === '/unregister' && method === 'POST') return await this.unregister(await request.json());
      if (url.pathname === '/update' && method === 'POST') return await this.updateExpiration(await request.json());
      // Files expiring on or before a date, oldest first, a page at a time
      if (url.pathname === '/expired' && method === 'GET') return await this.getExpired(url.searchParams);
      if (url.pathname === '/stats' && method === 'GET') return await this.getStats();
      return Response.json({ error: 'Not found' }, { status: 404 });
    } catch (error) {
      if (error.status) return Response.json({ error: error.message }, { status: error.status });
      return Response.json({ error: 'Internal error', message: error.message }, { status: 500 });
    }
  }

  /** Move one legacy date array into rows. */
  async migrateDate(date) {
    const legacy = await this.state.storage.get(date);
    if (!Array.isArray(legacy)) return;
    const rows = Object.fromEntries(legacy.filter(cid => typeof cid === 'string').map(cid => [rowKey(date, cid), 1]));
    await this.state.storage.transaction(async txn => {
      const entries = Object.entries(rows);
      for (let i = 0; i < entries.length; i += 128) await txn.put(Object.fromEntries(entries.slice(i, i + 128)));
      await txn.delete(date);
    });
  }

  async register({ hash_256t, expires_at }) {
    const date = dateOf(expires_at), cid = validCid(hash_256t);
    await this.migrateDate(date);
    await this.state.storage.put(rowKey(date, cid), 1);
    return Response.json({ success: true, date });
  }

  async unregister({ hash_256t, expires_at }) {
    const date = dateOf(expires_at), cid = validCid(hash_256t);
    await this.migrateDate(date);
    await this.state.storage.delete(rowKey(date, cid));
    return Response.json({ success: true });
  }

  async updateExpiration({ hash_256t, old_expires_at, new_expires_at }) {
    const oldDate = dateOf(old_expires_at), newDate = dateOf(new_expires_at);
    if (oldDate === newDate) return Response.json({ success: true, unchanged: true });
    await this.unregister({ hash_256t, expires_at: old_expires_at });
    await this.register({ hash_256t, expires_at: new_expires_at });
    return Response.json({ success: true, old_date: oldDate, new_date: newDate });
  }

  /**
   * Files indexed to expire on or before `date`, oldest date first. `limit` (at most 1,000) and
   * `cursor` page through them. Entries stay until the caller unregisters them.
   */
  async getExpired(params) {
    if (!params.get('date')) return Response.json({ error: 'Date parameter required' }, { status: 400 });
    const date = dateOf(params.get('date'));
    const limit = Math.max(1, Math.min(Number.parseInt(params.get('limit') || String(MAX_PAGE), 10) || MAX_PAGE, MAX_PAGE));
    // Legacy keys are bare dates: digits, which sort before ':'.
    const legacy = [...(await this.state.storage.list({ start: '0', end: ':', limit: MIGRATE_DATES })).keys()]
      .filter(key => DATE.test(key) && key <= date);
    for (const key of legacy) await this.migrateDate(key);
    const cursor = params.get('cursor');
    const rows = [...(await this.state.storage.list({ prefix: ROW_PREFIX, end: `${ROW_PREFIX}${date};`, limit: limit + 1,
      ...(cursor?.startsWith(ROW_PREFIX) ? { startAfter: cursor } : {}) })).keys()];
    const page = rows.slice(0, limit);
    const entries = page.map(key => ({ date: key.slice(ROW_PREFIX.length, ROW_PREFIX.length + 10), hash: key.slice(ROW_PREFIX.length + 11) }));
    return Response.json({ date, entries, hashes: entries.map(entry => entry.hash), count: entries.length,
      cursor: rows.length > limit ? page[page.length - 1] : null });
  }

  /** Counts per date, over at most STATS_LIMIT rows. */
  async getStats() {
    const counts = new Map();
    const rows = await this.state.storage.list({ limit: STATS_LIMIT });
    for (const [key, value] of rows) {
      if (key.startsWith(ROW_PREFIX)) {
        const date = key.slice(ROW_PREFIX.length, ROW_PREFIX.length + 10);
        counts.set(date, (counts.get(date) || 0) + 1);
      } else if (Array.isArray(value)) counts.set(key, (counts.get(key) || 0) + value.length);
    }
    const dates = [...counts].map(([date, count]) => ({ date, count })).sort((a, b) => a.date.localeCompare(b.date));
    return Response.json({ total_dates: dates.length, dates, truncated: rows.size >= STATS_LIMIT });
  }
}
