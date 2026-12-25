import { stageBalanceEvents } from '../services/site-event-producer.js';
/**
 * UserProfile methods for the balance: reads, credits, debits and retry receipts. Installed
 * on UserProfile.prototype (user-profile.js), so `this` is the Durable Object. The money itself
 * is in tally (./tally.js): a debit charges the user's hashbin allowance through the meter, and a
 * credit gives money back (an undone charge, a returned alias offer, an alias sale's proceeds).
 */
import { findSpender, recordSpend, rollSpend, spendRoomCents } from '../utils/credential-spend.js';
import { checkStoredDbaSpender } from './dba-spend-check.js';
import { checkCaveats } from '../auth/scopes.js';
import { COST_POLICY } from '../utils/cost-policy.js';
import { countFee, stageDownloadOutbox } from './download-outbox.js';
import { devFund, funds, give, meterOf, settleNow, spendMicrodollars, tallyAccount } from './tally.js';
import { MICRO_PER_CENT } from '../utils/money.js';
import { userProfile } from './clients/user-profile.js';
import { jsonResponse } from '../api/conventions.js';


// A retried request must name the same amount; a µ$ amount is told apart from cents, and cents
// keep the fingerprint receipts stored before µ$ amounts existed.
function amountFingerprint(direction, data) {
  const amount = data.amount_microdollars !== undefined ? `${data.amount_microdollars}µ$` : data.amount_cents;
  return JSON.stringify([direction, amount, data.spender || null]);
}

export const balanceMethods = {
  /**
   * Get balance information
   */
  async getBalance() {
    const profile = await this.state.storage.get('profile');

    if (!profile) {
      return jsonResponse({
          error: 'Profile not found'
        }, 404);
    }

    const money = await funds(this, profile, { refresh: true });
    return Response.json({
      balance_cents: money.balance_cents,
      balance_microdollars: money.balance_microdollars,
      topup_url: money.topup_url,
      dba_linked: Boolean(money.account),
      // The last balance kept here before money moved to tally (nothing writes balance_cents any
      // more), for the owner's opening entry there. It is not spendable.
      ...(profile.balance_cents > 0 && this.env.ENVIRONMENT !== 'local' ? { pre_tally_balance_cents: profile.balance_cents } : {}),
      total_deposited_cents: profile.total_deposited_cents || 0,
      total_spent_cents: profile.total_spent_cents || 0
    });
  },
  /** Local mode only: adds play money to this user's local tally account and hashbin allowance. */
  async devFundBalance(data) {
    const profile = await this.state.storage.get('profile');
    const account = tallyAccount(profile, this.env);
    if (!account) return Response.json({ error: 'Profile not found' }, { status: 404 });
    if (!Number.isSafeInteger(data.amount_cents) || data.amount_cents <= 0) return Response.json({ error: 'Invalid amount' }, { status: 400 });
    const balance_before = (await funds(this, profile)).balance_cents;
    const funded = await devFund(this.env, account, data.amount_cents, data.key || crypto.randomUUID());
    if (!funded.ok) return Response.json({ error: 'ledger_unavailable', message: funded.error }, { status: funded.status });
    await meterOf(this).refresh(account);
    profile.total_deposited_cents = (profile.total_deposited_cents || 0) + data.amount_cents;
    await this.state.storage.put('profile', profile);
    return Response.json({ balance_before_cents: balance_before, balance_after_cents: (await funds(this, profile)).balance_cents, amount_cents: data.amount_cents });
  },

  /**
   * Credit: give money back to this user through tally (see ./tally.js `give`). Deposits
   * themselves happen at tally.
   */
  async depositBalance(data) {
    const retry = await this.balanceRetry(data, 'credit');
    if (retry) return retry;
    const profile = await this.state.storage.get('profile');
    if (data.alias_origin && (profile?.alias_move_to || profile?.migrated_to)) {
      if (!profile.migrated_to) return Response.json({ error: 'account_moving' }, { status: 503 });
      return userProfile(this.env, profile.migrated_to).depositBalance(data);
    }

    if (!profile) {
      return jsonResponse({
          error: 'Profile not found'
        }, 404);
    }

    // Refunds of µ$ charges send amount_microdollars; cents may then be a fraction.
    const amount_cents = data.amount_microdollars !== undefined
      ? (Number.isSafeInteger(data.amount_microdollars) && data.amount_microdollars > 0 ? data.amount_microdollars / MICRO_PER_CENT : NaN)
      : data.amount_cents;
    if (!(data.amount_microdollars !== undefined ? Number.isFinite(amount_cents) : Number.isSafeInteger(amount_cents)) || amount_cents <= 0) {
      return jsonResponse({
          error: 'Invalid amount',
          message: 'Amount must be greater than 0'
        }, 400);
    }

    // A sale's proceeds are someone else's money (the buyer's, already settled to hashbin), so
    // they never come out of this user's own unsettled use.
    const balance_before = (await funds(this, profile)).balance_cents;
    const given = await give(this, profile, amount_cents, data.request_id ? `hashbin-credit-${profile.user_id}-${data.request_id}` : null,
      data.credit_type || 'hashbin refund', { local: data.credit_type !== 'alias_sale' });
    if (!given.ok) return Response.json(given.body, { status: given.status });
    const balance_after = (await funds(this, profile)).balance_cents;
    if (data.credit_type === 'alias_offer_return') profile.total_spent_cents = Math.max(0, (profile.total_spent_cents || 0) - amount_cents);
    else if (data.credit_type === 'alias_sale') {
      profile.alias_sale_proceeds_cents = (profile.alias_sale_proceeds_cents || 0) + amount_cents;
      const day = data.sale_day;
      const days = profile.alias_daily_sales ||= {};
      const before = days[day] || 0;
      days[day] = before + data.sale_price_cents;
      const cutoff = new Date(Date.now() - 31 * 86400000).toISOString().slice(0, 10);
      for (const key of Object.keys(days)) if (key < cutoff) delete days[key];
      if (before <= COST_POLICY.aliasSalesAlertDailyCents && before + data.sale_price_cents > COST_POLICY.aliasSalesAlertDailyCents) {
        profile.download_event_sequence = (profile.download_event_sequence || 0) + 1;
        (profile.download_outbox ||= []).push({ sequence: profile.download_event_sequence, alert: {
          type: `alias_sales:${profile.user_id}:${day}`, severity: 'warning', title: 'Daily alias sales exceed $50',
          message: `Account ${profile.user_id} sold more than $50 of aliases on ${day}. Review deposits and sale activity.`,
          metadata: { user_id: profile.user_id, day, gross_cents: before + data.sale_price_cents }
        } });
      }
    } else profile.total_deposited_cents = (profile.total_deposited_cents || 0) + amount_cents;
    if (data.fee) countFee(profile, -Math.round(amount_cents * MICRO_PER_CENT));
    // A refund of a key's or app's debit also returns its monthly spending room
    const spender = data.spender ? findSpender(profile, data.spender) : null;
    if (spender && (data.spend_reset === undefined || spender.spend_reset === data.spend_reset)) recordSpend(spender, -amount_cents);
    profile.updated_at = new Date().toISOString();

    const result = { balance_before_cents: balance_before, balance_after_cents: balance_after, amount_cents };
    await this.saveBalanceReceipt(profile, data, 'credit', result);
    // Site events (DBA B11 J7): a failure here never fails the balance change it reports.
    try { await stageBalanceEvents(this, data, 'credit', result); } catch (error) { console.error('Site event staging skipped', error.message); }

    return jsonResponse({
        balance_before_cents: balance_before,
        balance_after_cents: balance_after,
        amount_cents: amount_cents
      });
  },
  /**
   * Debit from balance (payment)
   * Returns error if insufficient balance
   */
  async debitBalance(data) {
    const retry = await this.balanceRetry(data, 'debit');
    if (retry) return retry;
    const profile = await this.state.storage.get('profile');
    if (profile?.deleted_at || (data.required_scope === 'aliases:purchase' && profile?.aliases_closing)) {
      return Response.json({ error: 'account_closed' }, { status: 403 });
    }

    if (!profile) {
      return jsonResponse({
          error: 'Profile not found'
        }, 404);
    }

    this.normalizeOAuthCollections(profile);
    // Prices are whole µ$ (src/pricing/); older callers still send whole cents.
    const microdollars = data.amount_microdollars !== undefined ? data.amount_microdollars
      : Number.isSafeInteger(data.amount_cents) ? data.amount_cents * MICRO_PER_CENT : NaN;
    const amount_cents = microdollars / MICRO_PER_CENT;
    if (!Number.isSafeInteger(microdollars) || microdollars <= 0) {
      return jsonResponse({
          error: 'Invalid amount',
          message: 'Amount must be greater than 0'
        }, 400);
    }

    // A key or app grant spends within its own monthly limit
    if (!await checkStoredDbaSpender(this.env, profile, data.spender)) {
      return Response.json({ error: 'dba_unavailable', message: 'Could not check the devicebasedauth.org credential; retry' }, { status: 503 });
    }
    const spender = data.spender ? findSpender(profile, data.spender) : null;
    if (data.spender && !spender) {
      return Response.json({ error: 'invalid_credential', message: 'The key or app authorization is no longer valid' }, { status: 400 });
    }
    if (spender) {
      if (data.required_scope && !spender.scopes?.includes(data.required_scope)) return Response.json({ error: 'insufficient_scope' }, { status: 403 });
      const denied = checkCaveats({ user: { caveats: spender.caveats } }, data.context || {});
      if (denied) return denied;
      rollSpend(spender, new Date(), this.nextMonthlyReset());
      if (amount_cents > spendRoomCents(spender)) {
        return Response.json({
          error: 'spending_limit_exceeded',
          message: 'This would exceed the monthly spending limit set for this key or app'
        }, { status: 400 });
      }
    }

    // The charge itself, against the user's hashbin allowance in tally.
    // A site event the profile stages as it unlinks is paid by the DBA account it leaves.
    const leaving = String(data.request_id || '').startsWith('site-event:') && data.pay_from ? data.pay_from : undefined;
    const charged = await spendMicrodollars(this, profile, microdollars, leaving);
    if (!charged.ok) return Response.json(charged.body, { status: charged.status });
    // An alias purchase is settled at once: its proceeds go to the seller from hashbin's revenue.
    if (data.required_scope === 'aliases:purchase' || data.alias_origin) await settleNow(this, profile);
    const balance_before = charged.balance_before_cents;
    const balance_after = charged.balance_after_cents;

    profile.total_spent_cents = (profile.total_spent_cents || 0) + amount_cents;
    if (data.fee) countFee(profile, microdollars);
    if (spender) {
      const before = spender.spend_used_cents || 0;
      recordSpend(spender, amount_cents);
      const limit = spender.caveats?.monthly_spend_limit_cents;
      if (spender.grant_id && limit && before < limit * 0.8 && spender.spend_used_cents >= limit * 0.8) {
        this.securityEvent(profile, 'grant_spend_80_percent', spender.grant_id);
      }
    }
    profile.updated_at = new Date().toISOString();

    const result = { balance_before_cents: balance_before, balance_after_cents: balance_after, balance_after_microdollars: charged.balance_after_microdollars, amount_cents, amount_microdollars: microdollars,
      ...(data.required_scope ? { spend_reset: spender?.spend_reset || null } : {}) };
    await this.saveBalanceReceipt(profile, data, 'debit', result);
    // Site events (DBA B11 J7): a failure here never fails the balance change it reports.
    try { await stageBalanceEvents(this, data, 'debit', result); } catch (error) { console.error('Site event staging skipped', error.message); }

    return jsonResponse({
        balance_before_cents: balance_before,
        balance_after_cents: balance_after,
        balance_after_microdollars: charged.balance_after_microdollars,
        amount_cents: amount_cents,
        amount_microdollars: microdollars,
        ...(data.required_scope ? { spend_reset: result.spend_reset } : {})
      });
  },
  async balanceRetry(data, direction) {
    if (data.request_id === undefined) return null;
    if (typeof data.request_id !== 'string' || !/^[A-Za-z0-9:_-]{1,256}$/.test(data.request_id) ||
      (data.request_created_at !== undefined && (!Number.isFinite(data.request_created_at) || data.request_created_at > Date.now() + 60000))) {
      return Response.json({ error: 'invalid_request_id' }, { status: 400 });
    }
    const receipt = await this.state.storage.get(`balance-receipt:${data.request_id}`);
    if (receipt?.cancelled) return Response.json({ error: 'operation_cancelled' }, { status: 409 });
    const fingerprint = amountFingerprint(direction, data);
    if (receipt) return receipt.fingerprint === fingerprint ? Response.json({ ...receipt.result, consumed: receipt.consumed || false })
      : Response.json({ error: 'request_id_conflict' }, { status: 409 });
    const acknowledged = data.required_scope === 'aliases:purchase' || data.alias_origin;
    if (acknowledged) {
      const profile = await this.state.storage.get('profile');
      if ((profile?.alias_receipts_pending || 0) >= 1000) return Response.json({ error: 'receipt_capacity' }, { status: 503 });
    } else if (Date.now() - data.request_created_at >= 31 * 86400000) return Response.json({ error: 'request_id_expired' }, { status: 409 });
    return null;
  },
  async saveBalanceReceipt(profile, data, direction, result) {
    if (!data.request_id) return this.state.storage.put('profile', profile);
    const until = (data.request_created_at ?? Date.now()) + 31 * 86400000;
    const requiresAck = Boolean(data.required_scope === 'aliases:purchase' || data.alias_origin);
    if (requiresAck) profile.alias_receipts_pending = (profile.alias_receipts_pending || 0) + 1;
    const pending = await this.state.storage.getAlarm();
    if (pending === null || pending > until) await this.state.storage.setAlarm(until);
    const entries = { profile, [`balance-receipt:${data.request_id}`]: {
      fingerprint: amountFingerprint(direction, data), result, until, requires_ack: requiresAck
    }, ...(data.alias_index ? { [`${data.alias_index.kind === 'offer' ? 'alias-offer' : 'global-alias'}:${data.alias_index.name}`]: { name: data.alias_index.name } } : {}) };
    stageDownloadOutbox(profile, entries);
    if (profile.download_outbox_pending) {
      const alarm = await this.state.storage.getAlarm();
      if (alarm === null || alarm > Date.now() + 1000) await this.state.storage.setAlarm(Date.now() + 1000);
    }
    await this.state.storage.put(entries);
  },

  /** What a retried request finds; `cancel_if_missing` stops one that never arrived from charging later. */
  async getBalanceReceipt(data) {
    const key = `balance-receipt:${data.request_id}`;
    let receipt = await this.state.storage.get(key);
    if (!receipt && data.cancel_if_missing) {
      receipt = { cancelled: true, until: Date.now() + 31 * 86400000 };
      const alarm = await this.state.storage.getAlarm();
      if (alarm === null || alarm > receipt.until) await this.state.storage.setAlarm(receipt.until);
      await this.state.storage.put(key, receipt);
    }
    return Response.json(receipt || null);
  },

  async ackBalanceReceipt(data) {
    const profile = await this.state.storage.get('profile');
    if (profile?.alias_move_to && !profile.migrated_to) return Response.json({ error: 'account_moving' }, { status: 503 });
    if (profile?.migrated_to) {
      const forwarded = await userProfile(this.env, profile.migrated_to).ackBalanceReceipt(data);
      if (!forwarded.ok) return forwarded;
    }
    const key = `balance-receipt:${data.request_id}`;
    const receipt = await this.state.storage.get(key);
    if (!receipt) return Response.json({ acknowledged: true });
    const consumed = { [key]: { ...receipt, consumed: true } };
    if (!receipt.consumed && receipt.requires_ack && profile) {
      profile.alias_receipts_pending = Math.max(0, (profile.alias_receipts_pending || 0) - 1);
      consumed.profile = profile;
    }
    await this.state.storage.put(consumed);
    return Response.json({ acknowledged: true });
  }
};
