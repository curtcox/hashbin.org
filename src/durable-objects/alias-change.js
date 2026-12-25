import { isReservedAlias, validateAliasCid } from '../utils/alias-names.js';
import { GLOBAL_ALIAS_YEARLY_CENTS, ALIAS_SALE_FEE_RATE, ALIAS_SALE_MINIMUM_FEE_CENTS, aliasSaleFee } from '../utils/pricing.js';
import { retentionWithinCap } from '../utils/cost-policy.js';
import { storedSpender } from '../utils/credential-spend.js';
import { DAY_MS as DAY } from '../utils/units.js';

/** An error whose message is the API's error code. */
export const aliasError = (code, status = 400) => Object.assign(new Error(code), { status });

const validPrice = cents => Number.isSafeInteger(cents) && cents >= 100 && cents <= 100000000;

/** What anyone may see of a global alias. */
export function publicRecord(record, name) {
  const status = record?.suspended ? 'suspended' : record?.owner_id
    ? Date.parse(record.paid_through) <= Date.now() ? 'expired' : 'owned' : isReservedAlias(name) ? 'reserved' : 'free';
  return { name, status, cid: record?.cid || null, paid_through: record?.paid_through || null,
    listing_price_cents: status === 'owned' ? record.listing_price_cents || null : null,
    history: record?.history || [], yearly_price_cents: GLOBAL_ALIAS_YEARLY_CENTS,
    sale_fee_rate: ALIAS_SALE_FEE_RATE, minimum_sale_fee_cents: ALIAS_SALE_MINIMUM_FEE_CENTS };
}

/**
 * One change to a global alias record, with the events its effects need. It only edits `record`
 * and collects `events`, `debit` and `transaction`: AliasRecord commits and delivers them.
 */
export class AliasChange {
  constructor(record, { events = [], data = {}, now = Date.now() } = {}) {
    this.record = record; this.events = events; this.data = data; this.now = now;
    this.status = 200; this.ownerIndexed = false;
  }

  event(body) {
    const { record } = this;
    record.sequence = (record.sequence || 0) + 1;
    this.events.push({ id: crypto.randomUUID(), name: record.name, generation: record.generation,
      sequence: record.sequence, period: new Date().toISOString().slice(0, 7), created_at: Date.now(), ...body });
  }

  index(userId, remove = false, kind = 'global', value = undefined) {
    const { record } = this;
    this.event({ kind: 'index', user_id: userId, body: { name: record.name, kind, remove,
      value: remove ? undefined : value || { ...publicRecord(record, record.name), auto_renew: record.auto_renew,
        incoming_offers: (record.offers || []).length } } });
  }

  indexOffer(userId, { id, amount_cents, expires_at }) {
    this.index(userId, false, 'offer', { id, amount_cents, expires_at });
  }

  returnOffer(offer) {
    this.event({ kind: 'credit', user_id: offer.buyer_id, amount_cents: offer.amount_cents,
      spender: offer.spender, spend_reset: offer.spend_reset, transaction: { type: 'alias_offer_return', amount_cents: offer.amount_cents,
        alias_names: [this.record.name], price_cents: offer.amount_cents } });
    this.index(offer.buyer_id, true, 'offer');
  }

  /** Return and drop the offers that match (all of them by default). */
  returnOffers(matches = () => true) {
    const returned = this.record.offers.filter(matches);
    for (const offer of returned) this.returnOffer(offer);
    this.record.offers = this.record.offers.filter(offer => !returned.includes(offer));
  }

  history(entry) {
    this.record.history = [...(this.record.history || []), { time: new Date().toISOString(), ...entry }].slice(-100);
  }

  requireOwner() {
    if (!this.record.owner_id || this.record.owner_id !== this.data.user_id) throw aliasError('not_owner', 403);
  }

  requireActive() {
    if (this.record.suspended) throw aliasError('alias_suspended', 451);
    if (!this.record.owner_id) throw aliasError('alias_not_found', 404);
    if (Date.parse(this.record.paid_through) <= this.now) throw aliasError('alias_expired', 410);
  }

  requireAllowedCid(cid) {
    const { caveats } = this.data;
    if (caveats?.cids && !caveats.cids.includes(cid)) throw aliasError('caveat_violation', 403);
  }

  /** Take `amount` from the caller, recorded as `transaction`. */
  pay(amount, transaction, context = {}) {
    this.debit = { user_id: this.data.user_id, amount_cents: amount, spender: this.data.spender,
      context: { cid: this.record.cid, ...context } };
    this.transaction = { ...transaction, alias_names: [this.record.name] };
  }

  buyTerm(claim) {
    const { record, data, now } = this;
    const years = data.years ?? 1, months = years * 12;
    if (!Number.isSafeInteger(years) || years < 1 || years > 10) throw aliasError('invalid_years');
    if (data.caveats?.max_retention_months && months > data.caveats.max_retention_months) throw aliasError('caveat_violation', 403);
    if (!retentionWithinCap(claim ? null : record.paid_through, months)) throw aliasError('retention_limit');
    const end = new Date(Math.max(now, claim ? now : Date.parse(record.paid_through)));
    end.setUTCFullYear(end.getUTCFullYear() + years);
    record.paid_through = end.toISOString(); record.renewal_years = years; record.renewal_spender = storedSpender(data.spender);
    delete record.renewal_retry_at;
    this.pay(years * GLOBAL_ALIAS_YEARLY_CENTS, { type: claim ? 'alias_registration' : 'alias_renewal', alias_months: months }, { retention_months: months });
    this.event({ kind: 'revenue', revenue_cents: this.debit.amount_cents });
  }

  sell(buyer, amount, accepted) {
    const { record } = this;
    const seller = record.owner_id, fee = aliasSaleFee(amount);
    if (buyer === seller) throw aliasError('self_purchase');
    const returns = (record.offers || []).filter(offer => offer.id !== accepted?.id);
    if (accepted) {
      this.index(buyer, true, 'offer');
      this.event({ kind: 'transaction', user_id: buyer, transaction: { type: 'alias_purchase', amount_cents: 0,
        alias_names: [record.name], price_cents: amount, from_offer: true } });
    }
    this.event({ kind: 'credit', user_id: seller, amount_cents: amount - fee,
      transaction: { type: 'alias_sale', amount_cents: amount - fee, price_cents: amount, fee_cents: fee, alias_names: [record.name] } });
    this.event({ kind: 'revenue', revenue_cents: fee });
    this.index(seller, true);
    record.owner_id = buyer; record.listing_price_cents = null; record.offers = [];
    record.auto_renew = false; record.renewal_spender = null;
    this.history({ type: 'ownership', price_cents: amount });
    this.index(buyer); this.ownerIndexed = true;
    for (const offer of returns) this.returnOffer(offer);
  }

  /** Run a named action; throws the API's error when it is refused. */
  apply(action) {
    if (Object.hasOwn(ADMIN_ACTIONS, action)) {
      if (!this.data.admin) throw aliasError('not_admin', 403);
      ADMIN_ACTIONS[action](this, this.data);
    } else if (Object.hasOwn(ACTIONS, action)) ACTIONS[action](this, this.data);
    else throw aliasError('Not found', 404);
    if (this.record.owner_id && !this.ownerIndexed) this.index(this.record.owner_id);
  }
}

/** The offer an action names, whose buyer (withdraw) or alias owner (accept, decline) must be the caller. */
function namedOffer(change, data, byBuyer) {
  const offer = change.record.offers.find(o => o.id === data.offer_id);
  if (!offer) throw aliasError('offer_not_found', 404);
  if (!byBuyer) { change.requireOwner(); change.requireActive(); }
  else if (offer.buyer_id !== data.user_id) throw aliasError('not_owner', 403);
  change.requireAllowedCid(change.record.cid);
  return offer;
}

function setListing(change, price) {
  change.record.listing_price_cents = price;
}

function requireManager(change) {
  change.requireOwner(); change.requireActive(); change.requireAllowedCid(change.record.cid);
}

/** What an account can do to a global alias. */
const ACTIONS = {
  claim(change, data) {
    const { record } = change;
    if (record.owner_id) throw aliasError('name_taken', 409);
    if (!validateAliasCid(data.cid)) throw aliasError('invalid_cid');
    change.requireAllowedCid(data.cid);
    record.owner_id = data.user_id; record.cid = data.cid; record.auto_renew = false;
    change.buyTerm(true);
    change.history({ type: 'ownership', price_cents: change.debit.amount_cents });
    change.history({ type: 'value', cid: data.cid });
    change.status = 201;
  },
  renew(change) {
    change.requireOwner();
    // An expired alias can still be renewed during its grace period.
    if (change.record.suspended) throw aliasError('alias_suspended', 451);
    change.requireAllowedCid(change.record.cid);
    change.buyTerm(false);
  },
  value(change, data) {
    requireManager(change); change.requireAllowedCid(data.cid);
    if (!validateAliasCid(data.cid)) throw aliasError('invalid_cid');
    change.record.cid = data.cid; change.history({ type: 'value', cid: data.cid });
  },
  settings(change, data) {
    requireManager(change);
    if (typeof data.auto_renew !== 'boolean') throw aliasError('invalid_auto_renew');
    change.record.auto_renew = data.auto_renew;
    if (data.auto_renew) change.record.renewal_spender = storedSpender(data.spender);
  },
  listing(change, data) {
    requireManager(change);
    if (!validPrice(data.price_cents)) throw aliasError('invalid_price');
    setListing(change, data.price_cents);
  },
  unlist(change) { requireManager(change); setListing(change, null); },
  buy(change, data) {
    const { record } = change;
    change.requireActive(); change.requireAllowedCid(record.cid);
    if (!record.listing_price_cents || data.price_cents !== record.listing_price_cents) throw aliasError('price_changed', 409);
    change.pay(data.price_cents, { type: 'alias_purchase', price_cents: data.price_cents });
    change.sell(data.user_id, data.price_cents);
  },
  offer(change, data) {
    const { record, now } = change;
    change.requireActive(); change.requireAllowedCid(record.cid);
    if (record.owner_id === data.user_id) throw aliasError('self_purchase');
    if ((record.offers || []).some(o => o.buyer_id === data.user_id)) throw aliasError('offer_exists', 409);
    if (record.offers.length >= 100) throw aliasError('offer_limit', 409);
    const days = data.expires_in_days ?? 7;
    if (!Number.isSafeInteger(days) || days < 1 || days > 30) throw aliasError('invalid_offer_expiry');
    if (!validPrice(data.amount_cents)) throw aliasError('invalid_price');
    const offer = { id: crypto.randomUUID(), buyer_id: data.user_id, amount_cents: data.amount_cents,
      expires_at: Math.min(now + days * DAY, Date.parse(record.paid_through)), spender: data.spender || null };
    record.offers.push(offer);
    change.pay(offer.amount_cents, { type: 'alias_offer_hold', price_cents: offer.amount_cents });
    change.indexOffer(data.user_id, offer);
    change.result = { offer_id: offer.id }; change.status = 201;
  },
  accept(change, data) {
    const offer = namedOffer(change, data, false);
    change.sell(offer.buyer_id, offer.amount_cents, offer);
  },
  decline(change, data) {
    const offer = namedOffer(change, data, false);
    change.returnOffers(o => o.id === offer.id);
  },
  withdraw(change, data) {
    const offer = namedOffer(change, data, true);
    change.returnOffers(o => o.id === offer.id);
  }
};

function suspend(change) {
  change.returnOffers();
  setListing(change, null);
  change.record.suspended = true;
}

/** What an administrator, an account move or an account deletion can do. */
const ADMIN_ACTIONS = {
  suspend,
  restore(change) { change.record.suspended = false; },
  reclaim(change) {
    const { record } = change;
    suspend(change);
    if (record.owner_id) change.index(record.owner_id, true);
    delete record.owner_id; delete record.cid; delete record.paid_through; record.history = [];
  },
  assign(change, data) {
    const { record } = change;
    if (!isReservedAlias(record.name)) throw aliasError('reserved_assignment_only');
    if (typeof data.owner_id !== 'string' || !data.owner_id || data.owner_id.length > 256 || !validateAliasCid(data.cid)) throw aliasError('invalid_assignment');
    if (record.owner_id && record.owner_id !== data.owner_id) change.index(record.owner_id, true);
    change.returnOffers();
    setListing(change, null);
    record.owner_id = data.owner_id; record.cid = data.cid; record.suspended = false; record.auto_renew = false;
    record.paid_through = new Date(change.now + 365 * DAY).toISOString(); record.renewal_years = 1; record.renewal_spender = null;
    change.history({ type: 'ownership', price_cents: 0 }); change.history({ type: 'value', cid: data.cid });
  },
  'move-owner'(change, { from, to }) {
    const { record } = change;
    if (record.owner_id === from) { record.owner_id = to; record.auto_renew = false; record.renewal_spender = null; change.index(from, true); }
    for (const offer of record.offers) if (offer.buyer_id === from) {
      change.index(from, true, 'offer'); offer.buyer_id = to; offer.spender = null;
      change.indexOffer(to, offer);
    }
  },
  'delete-user'(change, { target_user_id: userId }) {
    const { record } = change;
    if (record.owner_id !== userId) { change.returnOffers(offer => offer.buyer_id === userId); return; }
    change.returnOffers();
    change.index(record.owner_id, true);
    delete record.owner_id; record.release_pending = true;
  }
};
