/**
 * Tests run hashbin against this in-memory tally (the ledger that holds users' money since hashbin
 * moved onto it; ../tally). Adapted from devicebasedauth.org's test-utils/fake-tally.js, plus
 * tally's service credits (hashbin gives money back with them).
 */
const DAY = 86400000;
// Hashbin registers with tally for weekly settlement and 30-day leases, as DBA does.
const LEASE_TTL = 30 * DAY;

/**
 * A small in-memory tally for tests: the service routes hashbin calls (leases, settlements,
 * account views and credits) with tally's rules for granting a lease, plus `fund` to put money in a
 * user's hashbin allowance and `paySignup` to do what tally's webhook does when a sign-up is paid.
 * The real ledger is tested in ../tally; this only has to behave the same at the boundary.
 */

/** @param {{ now?: () => number, policy?: object }} [options] */
export function fakeTally({ now = () => Date.now(), policy = { settle_count: 1000, settle_amount_microdollars: 1_000_000, settle_max_age_ms: 7 * DAY } } = {}) {
  const holds = new Map(); const users = new Map(); const leases = new Map(); const results = new Map(); const funded = new Set();
  const calls = []; const signups = [];
  const lease = acct => leases.get(acct) ?? { leased: 0, expires_at: 0 };
  const view = acct => ({ account: acct, held_microdollars: holds.get(acct) ?? 0, leased_microdollars: lease(acct).leased, lease_expires_at: lease(acct).expires_at || null, withdrawal_pending: false, policy });
  const grant = (acct, want) => {
    const hold = holds.get(acct) ?? 0;
    leases.set(acct, { leased: Math.min(Math.max(lease(acct).leased, Math.min(want, hold)), hold), expires_at: now() + LEASE_TTL });
  };
  const tally = {
    calls, signups, credits: [], revenue: 0, down: false,
    /** The user's tally balance outside any allowance (where service credits land). */
    balance: acct => users.get(acct) ?? 0,
    /** What tally's webhook does for a paid sign-up: the whole credit becomes the hashbin allowance. */
    paySignup(signup = signups.at(-1)) { return tally.fund(signup.account, signup.credit_microdollars, signup.session_id); },
    /** Adds `amount` µ$ to `acct`'s hashbin allowance (once per `id`, if given). */
    fund(acct, amount, id) {
      if (id !== undefined) { if (funded.has(id)) return false; funded.add(id); }
      holds.set(acct, (holds.get(acct) ?? 0) + amount); return true;
    },
    /** Moves `from`'s allowance to `to`: in tests, money follows an account when it links DBA. */
    merge(from, to) {
      if (from === to || !holds.get(from)) return;
      holds.set(to, (holds.get(to) ?? 0) + holds.get(from)); holds.set(from, 0);
      leases.delete(from);
    },
    /** Sets `acct`'s hashbin allowance outright (and caps its lease to it). */
    setHold(acct, amount) { holds.set(acct, amount); if (lease(acct).leased > amount) leases.set(acct, { ...lease(acct), leased: amount }); },
    /** The user's hashbin allowance (hold) in tally. */
    hold: acct => holds.get(acct) ?? 0,
    leased: acct => lease(acct).leased,
    async fetch(request) {
      const path = new URL(request.url).pathname; calls.push(path);
      if (tally.down) throw new Error('tally unreachable');
      const local = /^LocalDev (.+)$/.exec(request.headers.get('Authorization') || '')?.[1];
      if (local) {
        if (request.method === 'GET' && path === '/v1/statement') return Response.json({ balance_microdollars: users.get(local) ?? 0 });
        // Local-mode user routes, as `wrangler dev` of tally answers them (DBA's /api/v1/dev/deposit).
        const body = await request.json(); const key = `${local}:${request.headers.get('Idempotency-Key')}`; // Keys are per account, as in tally.
        if (results.has(key)) return Response.json(results.get(key));
        if (path === '/v1/dev/topups') users.set(local, (users.get(local) ?? 0) + body.credit_microdollars);
        else if (path === '/v1/allowances/hashbin') {
          if ((users.get(local) ?? 0) < body.amount_microdollars) return Response.json({ error: 'Insufficient balance', code: 'insufficient_balance' }, { status: 402 });
          users.set(local, users.get(local) - body.amount_microdollars); holds.set(local, (holds.get(local) ?? 0) + body.amount_microdollars);
        } else return Response.json({ error: 'Not found', code: 'not_found' }, { status: 404 });
        results.set(key, { ok: true }); return Response.json({ ok: true });
      }
      if (request.headers.get('Authorization') !== 'Service tly_hashbin_test') return Response.json({ error: 'Invalid service key', code: 'invalid_auth' }, { status: 401 });
      const viewed = /^\/v1\/service\/accounts\/([^/]+)$/.exec(path);
      if (request.method === 'GET' && viewed) return Response.json(view(decodeURIComponent(viewed[1])));
      const body = await request.json();
      if (path === '/v1/service/signups') {
        if (holds.has(body.account) || users.has(body.account)) return Response.json({ error: 'That account already exists', code: 'account_exists' }, { status: 409 });
        const key = request.headers.get('Idempotency-Key');
        let signup = signups.find(s => s.key === key);
        if (!signup) {
          signup = { key, session_id: `cs_test_${signups.length + 1}`, account: body.account, credit_microdollars: body.credit_microdollars, return_url: body.return_url };
          signups.push(signup);
        }
        return Response.json({ checkout_url: `https://checkout.stripe.com/c/pay/${signup.session_id}`, session_id: signup.session_id, account: signup.account, credit_microdollars: signup.credit_microdollars });
      }
      if (path === '/v1/service/credits') {
        // tally's service_credit: from hashbin's revenue to the user's tally balance, or to the hold with into: 'allowance'.
        const key = `credit:${request.headers.get('Idempotency-Key')}`;
        if (results.has(key)) return Response.json(results.get(key));
        if (tally.revenue < body.amount_microdollars) return Response.json({ error: 'Revenue cannot go negative', code: 'insufficient_revenue' }, { status: 409 });
        if (body.spend_only && body.into !== 'allowance') return Response.json({ error: 'Spend-only credit goes into the allowance', code: 'invalid_request' }, { status: 400 });
        const pot = body.into === 'allowance' ? holds : users;
        tally.revenue -= body.amount_microdollars; pot.set(body.account, (pot.get(body.account) ?? 0) + body.amount_microdollars);
        tally.credits.push({ account: body.account, amount_microdollars: body.amount_microdollars, reason: body.reason, ...(body.spend_only ? { spend_only: true } : {}) });
        const result = { ok: true, account: body.account, credited_microdollars: body.amount_microdollars };
        results.set(key, result); return Response.json(result);
      }
      if (path === '/v1/service/leases') { grant(body.account, body.want_microdollars); return Response.json(view(body.account)); }
      if (path === '/v1/service/settlements') {
        return Response.json({ results: body.items.map(item => {
          if (results.has(item.settlement_id)) return results.get(item.settlement_id);
          const accepted = Math.min(item.amount_microdollars, lease(item.account).leased, holds.get(item.account) ?? 0);
          holds.set(item.account, (holds.get(item.account) ?? 0) - accepted);
          leases.set(item.account, { ...lease(item.account), leased: lease(item.account).leased - accepted });
          tally.revenue += accepted;
          grant(item.account, item.lease_want_microdollars ?? 0);
          const result = { status: 200, accepted_microdollars: accepted, rejected_microdollars: item.amount_microdollars - accepted, ...view(item.account) };
          results.set(item.settlement_id, result); return result;
        }) });
      }
      return Response.json({ error: 'Not found', code: 'not_found' }, { status: 404 });
    }
  };
  return tally;
}

/** Gives `env` a fake tally (once) and the key it accepts. */
export function withTally(env) {
  if (!env.TALLY) { env.TALLY = fakeTally(); env.TALLY_KEY = 'tly_hashbin_test'; }
  return env.TALLY;
}
