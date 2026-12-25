import { normalizeAliasName, isReservedAlias } from '../utils/alias-names.js';
import { AliasChange, aliasError as error, publicRecord } from './alias-change.js';
import { handleBackupRequest, registerForBackup } from '../utils/backup.js';
import { userProfile } from './clients/user-profile.js';
import { paymentRecord } from './clients/payment-record.js';
import { platformStats } from './clients/platform-stats.js';
import { DAY_MS as DAY } from '../utils/units.js';

const GRACE = 30 * DAY;
const OUTBOX = 'outbox:';
const PENDING_EVENTS = 'pending-event:';
async function putEntriesBatched(txn, entries) {
  const pairs = Object.entries(entries);
  for (let i = 0; i < pairs.length; i += 128) await txn.put(Object.fromEntries(pairs.slice(i, i + 128)));
}

const eventEntries = (prefix, events) => Object.fromEntries(events.map(item => [`${prefix}${String(item.sequence).padStart(16, '0')}`, item]));

/** Not renewing (or its renewal failing), and not yet warned for this paid period. */
const atRisk = record => record.owner_id && !record.suspended && (!record.auto_renew || record.renewal_retry_at) && record.expiring_noted !== record.paid_through;
const expiringDue = (record, now) => atRisk(record) && Date.parse(record.paid_through) > now && Date.parse(record.paid_through) - 7 * DAY <= now;

/** One serialized authority per global name; pending debits and all effects are durable. */
export class AliasRecord {
  constructor(state, env) { this.state = state; this.env = env; this.queue = Promise.resolve(); this.backupRegistered = false; }

  async registerBackup(record) {
    if (!this.env.BACKUP_INDEX || this.backupRegistered) return;
    this.backupRegistered = await registerForBackup(this.state, this.env, 'ALIAS_RECORDS', `alias:${record.name}`);
  }

  async fetch(request) {
    const task = this.queue.then(async () => {
      const backup = await handleBackupRequest(this.state, request);
      if (backup) {
        if (request.method === 'POST' && backup.ok) await this.state.storage.setAlarm(Date.now() + 1000);
        return backup;
      }
      try {
        const data = await request.json();
        const name = normalizeAliasName(data.name);
        if (!name) throw error('invalid_name');
        const storedName = await this.state.storage.get('name');
        if (storedName && storedName !== name) throw error('invalid_name');
        await this.flushOutbox();
        await this.finishPending();
        await this.maintain();
        const action = new URL(request.url).pathname.slice(1);
        const response = await this.perform(action, { ...data, name });
        await this.flushOutbox();
        return response;
      } catch (cause) {
        const headers = { 'Cache-Control': 'private, no-store' };
        if (cause.status === 429) headers['Retry-After'] = String(Math.ceil((DAY - Date.now() % DAY) / 1000));
        return Response.json({ error: cause.status ? cause.message : 'alias_unavailable' }, { status: cause.status || 503, headers });
      }
    });
    this.queue = task.catch(() => {});
    return task;
  }

  async alarm() {
    const task = this.queue.then(async () => {
      try { await this.flushOutbox(); await this.finishPending(); await this.maintain(); await this.flushOutbox(); }
      catch (cause) { console.error('Alias retry', cause.message); await this.state.storage.setAlarm(Date.now() + 60000); }
    });
    this.queue = task.catch(() => {});
    return task;
  }

  async profile(userId, path, body) {
    const target = userProfile(this.env, userId);
    const options = { signal: AbortSignal.timeout(5000) };
    let response;
    if (path === '/aliases/can-act') response = await target.canActOnAliases(options);
    else if (path === '/aliases/count-change') response = await target.countAliasChange(body, options);
    else if (path === '/aliases/purchase-limit') response = await target.checkAliasPurchaseLimit(body, options);
    else if (path === '/aliases/index') response = await target.updateAliasIndex(body, options);
    else if (path === '/balance/receipt') response = await target.getBalanceReceipt(body, options);
    else if (path === '/balance/debit') response = await target.debitBalance(body, options);
    else if (path === '/balance/deposit') response = await target.depositBalance(body, options);
    else if (path === '/balance/ack') response = await target.ackBalanceReceipt(body, options);
    else if (path === '/site-events/alias-expiring') response = await target.siteEvents('alias-expiring', { method: 'POST', body, ...options });
    else throw new Error(`Unsupported profile path: ${path}`);
    if (!response.ok) {
      let code = 'profile_unavailable';
      try { code = (await response.json()).error || code; } catch { /* Preserve the status when the response is not JSON. */ }
      throw error(code, response.status);
    }
    return response.json();
  }

  /** Answer an action that only reads, or null when it is a change. */
  async read(action, data, current) {
    const { name } = data;
    if (action === 'info') {
      const mine = Boolean(current?.owner_id && data.user_id === current.owner_id);
      return Response.json({ ...publicRecord(current, name), is_owner: mine, ...(mine ? { auto_renew: current.auto_renew } : {}) });
    }
    if (action === 'resolve') {
      const { status } = publicRecord(current, name);
      if (status === 'owned') return Response.json({ cid: current.cid, source: 'global', paid_through: current.paid_through });
      if (status === 'expired') return Response.json({ error: 'alias_expired' }, { status: 410 });
      if (status === 'suspended') return Response.json({ error: 'alias_suspended' }, { status: 451 });
      return Response.json({ error: 'alias_not_found' }, { status: 404 });
    }
    if (action === 'offers-list') {
      if (current?.owner_id !== data.user_id) throw error('not_owner', 403);
      // Buyers' account IDs are never disclosed, including to the seller.
      return Response.json({ offers: (current.offers || []).map(({ buyer_id: _buyer, spender: _spender, ...offer }) => offer) });
    }
    return null;
  }

  async settle() {
    await this.flushOutbox();
    if ((await this.state.storage.list({ prefix: OUTBOX, limit: 1 })).size) throw error('accounting_pending', 503);
    return Response.json({ settled: true });
  }

  async requireMayChange(data, current) {
    if (!data.user_id && !data.admin) throw error('Unauthorized', 401);
    if (!data.admin) await this.profile(data.user_id, '/aliases/can-act', {});
    if (current?.release_pending) throw error('alias_releasing', 409);
    if (isReservedAlias(data.name) && !data.admin && !current?.owner_id) throw error('reserved_name', 403);
  }

  async perform(action, data) {
    const storage = this.state.storage, now = Date.now(), name = data.name;
    const current = await storage.get('alias');
    if (!current && ['delete-user', 'move-owner'].includes(action) && data.admin) return Response.json({ updated: true });
    if (action === 'settle' && data.admin) return this.settle();
    const answer = await this.read(action, data, current);
    if (answer) return answer;
    const requestId = data.request_id || crypto.randomUUID();
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(requestId)) throw error('invalid_request_id');
    const receiptKey = `receipt:${requestId}`;
    const fingerprint = JSON.stringify([action, { ...data, request_id: undefined }]);
    const prior = await storage.get(receiptKey);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw error('request_id_conflict', 409);
      return Response.json(prior.result, { status: prior.status });
    }
    await this.requireMayChange(data, current);
    const record = structuredClone(current || { name, generation: crypto.randomUUID(), sequence: 0, history: [], offers: [] });
    const change = new AliasChange(record, { data, now });
    change.apply(action);
    const { debit, transaction, status, events } = change;
    const result = { ...publicRecord(record, name), ...change.result, auto_renew: record.auto_renew || false,
      ...(debit ? { charged_cents: debit.amount_cents } : {}) };
    const operation = { record, debit, transaction, receiptKey, fingerprint, result, status, created_at: now,
      money_id: `alias:${name}:${requestId}`, change_user: ['value', 'settings', 'listing', 'unlist'].includes(action) ? data.user_id : null,
      alias_index: debit ? { name, kind: action === 'offer' ? 'offer' : 'global' } : null };
    // Recoverable intent must be on disk before any other object's balance changes.
    await storage.setAlarm(now + 1000);
    await storage.transaction(txn => putEntriesBatched(txn, { name, pending: operation, ...eventEntries(PENDING_EVENTS, events) }));
    await this.finishPending(true);
    return Response.json(result, { status, headers: { 'Cache-Control': 'private, no-store' } });
  }

  async finishPending(fresh = false) {
    const storage = this.state.storage;
    const pending = await storage.get('pending');
    if (!pending) return;
    let balance;
    try {
      if (pending.change_user) await this.profile(pending.change_user, '/aliases/count-change', { request_id: pending.money_id });
      if (pending.debit) {
        const receipt = await this.profile(pending.debit.user_id, '/balance/receipt', {
          request_id: pending.money_id, cancel_if_missing: !fresh
        });
        if (receipt?.cancelled) throw error('operation_cancelled', 409);
        if (!receipt) await this.profile(pending.debit.user_id, '/aliases/purchase-limit', { request_id: pending.money_id });
        balance = await this.profile(pending.debit.user_id, '/balance/debit', { ...pending.debit,
          alias_index: pending.alias_index, required_scope: 'aliases:purchase', request_id: pending.money_id, request_created_at: pending.created_at });
        if (balance.consumed) throw error('request_id_conflict', 409);
      }
    } catch (cause) {
      // A transport/5xx failure has an unknown outcome. Keep the intent for retry.
      if (cause.status && cause.status < 500) {
        const discarded = [...(await storage.list({ prefix: PENDING_EVENTS })).keys(), 'pending'];
        await storage.transaction(async txn => {
          for (let i = 0; i < discarded.length; i += 128) await txn.delete(discarded.slice(i, i + 128));
        });
        if (!await storage.get('alias') && !(await storage.list({ prefix: OUTBOX, limit: 1 })).size) await storage.deleteAll();
      }
      throw cause;
    }
    const staged = await storage.list({ prefix: PENDING_EVENTS });
    const record = pending.record, change = new AliasChange(record, { events: [...staged.values()] });
    if (pending.debit) {
      if (pending.transaction.type === 'alias_offer_hold') {
        const offer = record.offers.find(o => o.buyer_id === pending.debit.user_id);
        if (offer) offer.spend_reset = balance.spend_reset;
      }
      change.event({ kind: 'ack', user_id: pending.debit.user_id, request_id: pending.money_id });
      change.event({ kind: 'transaction', user_id: pending.debit.user_id,
        transaction: { ...pending.transaction, ...balance, amount_cents: pending.debit.amount_cents } });
    }
    const entries = { alias: record, [pending.receiptKey]: { fingerprint: pending.fingerprint,
      result: pending.result, status: pending.status, until: pending.created_at + 31 * DAY }, ...eventEntries(OUTBOX, change.events) };
    await storage.transaction(async txn => {
      await putEntriesBatched(txn, entries);
      await txn.delete('pending');
      const stagedKeys = [...staged.keys()];
      for (let i = 0; i < stagedKeys.length; i += 128) await txn.delete(stagedKeys.slice(i, i + 128));
    });
    await this.registerBackup(record);
  }

  async flushOutbox() {
    const storage = this.state.storage;
    const rows = await storage.list({ prefix: OUTBOX, limit: 16 });
    const started = Date.now(); let delivered = 0;
    for (const [key, item] of rows) {
      if (delivered && Date.now() - started >= 1000) break;
      try {
        if (item.kind === 'index') await this.profile(item.user_id, '/aliases/index', item.body);
        else if (item.kind === 'ack') await this.profile(item.user_id, '/balance/ack', { request_id: item.request_id });
        else if (item.kind === 'credit-ack') await this.profile(item.user_id, '/balance/ack', { request_id: `alias-event:${item.id}` });
        else if (item.kind === 'credit') {
          const balance = await this.profile(item.user_id, '/balance/deposit', { amount_cents: item.amount_cents, spender: item.spender, spend_reset: item.spend_reset,
            credit_type: item.transaction.type, sale_price_cents: item.transaction.price_cents,
            sale_day: new Date(item.created_at).toISOString().slice(0, 10),
            alias_origin: true, request_id: `alias-event:${item.id}`, request_created_at: item.created_at });
          await this.deliverTransaction(item, { ...item.transaction, ...balance });
          // Advance the durable source before acknowledging its credit receipt.
          // Even a long outage between these steps cannot credit the balance twice.
          await storage.put(key, { ...item, kind: 'credit-ack' });
          await this.profile(item.user_id, '/balance/ack', { request_id: `alias-event:${item.id}` });
        } else if (item.kind === 'transaction') await this.deliverTransaction(item, item.transaction);
        else if (item.kind === 'revenue') {
          const response = await platformStats(this.env).recordAliasRevenue({
            id: item.id, user_id: `alias:${item.name}:${item.generation}`, sequence: item.sequence, period: item.period, revenue_cents: item.revenue_cents
          }, { signal: AbortSignal.timeout(5000) });
          if (!response.ok) throw new Error('Alias revenue unavailable');
        }
        await storage.delete(key);
        delivered++;
      } catch (cause) { console.warn('Alias outbox retry', cause.message); break; }
    }
    await this.schedule();
  }

  async deliverTransaction(item, transaction) {
    const response = await paymentRecord(this.env, item.user_id).recordTransaction({
      ...transaction, user_id: item.user_id, transaction_id: item.id
    }, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error('Alias transaction unavailable');
  }

  async maintain() {
    const storage = this.state.storage, now = Date.now();
    const record = await storage.get('alias');
    if (!record) return;
    await this.registerBackup(record);
    const change = new AliasChange(record), { events } = change;
    const expired = Date.parse(record.paid_through) <= now;
    change.returnOffers(offer => expired || record.suspended || offer.expires_at <= now);
    if (expired) record.listing_price_cents = null;
    const renewalDue = record.owner_id && !record.suspended && record.auto_renew &&
      Math.max(Date.parse(record.paid_through) - 7 * DAY, record.renewal_retry_at || 0) <= now &&
      Date.parse(record.paid_through) + GRACE > now;
    if (record.owner_id && now >= Date.parse(record.paid_through) + GRACE) {
      change.index(record.owner_id, true);
      delete record.owner_id;
      if (record.suspended) { delete record.cid; delete record.paid_through; record.history = []; }
      else record.release_pending = true;
    } else if (events.length && record.owner_id) change.index(record.owner_id);
    // No storage write for ordinary reads of an unchanged record.
    if (events.length || (expired && !record.lapsed) || record.renewal_retry_at) {
      if (expired) record.lapsed = true;
      await storage.transaction(txn => putEntriesBatched(txn, { alias: record, ...eventEntries(OUTBOX, events) }));
    }
    for (const [key, receipt] of await storage.list({ prefix: 'receipt:' })) if (receipt.until <= now) await storage.delete(key);
    // Site events (DBA B11 J7): the owner's profile decides (consent, 1¢) once per paid period.
    if (expiringDue(record, now)) {
      try { await this.profile(record.owner_id, '/site-events/alias-expiring', { name: record.name, paid_through: record.paid_through }); } catch { /* best effort */ }
      record.expiring_noted = record.paid_through;
      await storage.put('alias', record);
    }
    if (renewalDue) {
      try {
        await this.perform('renew', { name: record.name, user_id: record.owner_id, years: record.renewal_years || 1,
          spender: record.renewal_spender, request_id: `auto-${Date.parse(record.paid_through)}` });
      } catch (cause) {
        if (!cause.status || cause.status >= 500) throw cause;
        record.renewal_retry_at = Math.min(now + DAY, Date.parse(record.paid_through) + GRACE);
        await storage.put('alias', record);
      }
    }
  }

  async schedule() {
    const storage = this.state.storage, now = Date.now();
    if ((await storage.list({ prefix: OUTBOX, limit: 1 })).size || await storage.get('pending')) {
      await storage.setAlarm(now + 1000); return;
    }
    const record = await storage.get('alias');
    if (!record) return;
    if (record.release_pending) { await storage.deleteAll(); return; }
    let next = this.env.BACKUP_INDEX && !this.backupRegistered ? now + 60000 : Infinity;
    if (record.owner_id) {
      const expiry = Date.parse(record.paid_through);
      next = Math.min(next, expiry > now ? expiry : expiry + GRACE);
      if (record.auto_renew && !record.suspended) next = Math.min(next, Math.max(expiry - 7 * DAY, record.renewal_retry_at || 0));
      if (atRisk(record) && expiry - 7 * DAY > now) next = Math.min(next, expiry - 7 * DAY);
    }
    for (const offer of record.offers) next = Math.min(next, offer.expires_at);
    for (const receipt of (await storage.list({ prefix: 'receipt:' })).values()) next = Math.min(next, receipt.until);
    if (Number.isFinite(next)) await storage.setAlarm(Math.max(now + 1000, next));
  }
}
