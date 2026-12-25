import { describe, expect, it } from 'vitest';
import { chargeUser, ensureUserProfile } from './billing.js';

function makeEnv({ createStatus = 201, debitStatus = 200, debitBody = { balance_before_cents: 100, balance_after_cents: 99 }, depositStatus = 200 } = {}) {
  const profileCalls = [];
  const paymentCalls = [];

  const env = {
    USER_PROFILES: {
      idFromName: name => name,
      get: name => ({
        fetch: async request => {
          const url = new URL(request.url);
          const body = request.method === 'GET' ? null : await request.json();
          profileCalls.push({ name, method: request.method, path: url.pathname, body });
          if (url.pathname === '/profile') {
            return Response.json(createStatus >= 400 ? { error: 'create_failed' } : { user_id: name }, { status: createStatus });
          }
          if (url.pathname === '/balance/debit') {
            return Response.json(debitStatus >= 400 ? { error: 'insufficient_balance', message: 'Low funds' } : debitBody, { status: debitStatus });
          }
          if (url.pathname === '/balance/deposit') {
            return Response.json({ ok: depositStatus < 400 }, { status: depositStatus });
          }
          return Response.json({});
        },
      }),
    },
    PAYMENT_RECORDS: {
      idFromName: name => name,
      get: name => ({
        fetch: async request => {
          const url = new URL(request.url);
          const body = await request.json();
          paymentCalls.push({ name, method: request.method, path: url.pathname, body });
          return Response.json({ ok: true });
        },
      }),
    },
  };

  return { env, profileCalls, paymentCalls };
}

describe('services/billing', () => {
  it('provisions a missing profile once and treats 409 as already created', async () => {
    const { env, profileCalls } = makeEnv({ createStatus: 409 });
    await ensureUserProfile(env, { user: { userId: 'u1', profileExists: false } });
    expect(profileCalls).toEqual([
      { name: 'u1', method: 'POST', path: '/profile', body: { user_id: 'u1', providers: [] } },
    ]);

    const existing = makeEnv();
    await ensureUserProfile(existing.env, { user: { userId: 'u1', profileExists: true } });
    expect(existing.profileCalls).toEqual([]);
  });

  it('throws with status details when profile provisioning fails', async () => {
    const { env } = makeEnv({ createStatus: 503 });
    await expect(ensureUserProfile(env, 'u1', { force: true })).rejects.toThrow('status=503');
  });

  it('provisions profile, debits in microdollars, and records transaction', async () => {
    const { env, profileCalls, paymentCalls } = makeEnv({
      debitBody: { balance_before_cents: 50, balance_after_cents: 49.9 },
    });
    const auth = { user: { userId: 'u2', profileExists: false, authMethod: 'session' } };

    const result = await chargeUser(env, {
      auth,
      amountMicrodollars: 1_000,
      requestId: 'req-1',
      requestCreatedAt: 12345,
      fee: true,
      transaction: { type: 'dba_summary', actor: 'u2' },
    });

    expect(result.ok).toBe(true);
    expect(profileCalls).toEqual([
      { name: 'u2', method: 'POST', path: '/profile', body: { user_id: 'u2', providers: [] } },
      { name: 'u2', method: 'POST', path: '/balance/debit', body: { amount_microdollars: 1_000, request_id: 'req-1', request_created_at: 12345, fee: true } },
    ]);
    expect(paymentCalls).toEqual([
      {
        name: 'u2',
        method: 'POST',
        path: '/transaction',
        body: {
          user_id: 'u2',
          transaction_id: 'req-1',
          amount_cents: -0.1,
          amount_microdollars: -1_000,
          balance_before_cents: 50,
          balance_after_cents: 49.9,
          type: 'dba_summary',
          actor: 'u2',
        },
      },
    ]);
  });

  it('returns failure details when debit is rejected and supports deferred refund', async () => {
    const failed = makeEnv({ debitStatus: 402 });
    const refused = await chargeUser(failed.env, { userId: 'u3', amountMicrodollars: 10_000 });
    expect(refused.ok).toBe(false);
    expect(refused.status).toBe(402);
    expect(refused.error).toEqual({ error: 'insufficient_balance', message: 'Low funds' });

    const refunded = makeEnv();
    const ok = await chargeUser(refunded.env, {
      userId: 'u4',
      amountCents: 25,
      spender: { kind: 'api_key', id: 'k1' },
    });
    expect(ok.ok).toBe(true);
    await ok.refund({ throwOnError: true });
    expect(refunded.profileCalls[1]).toEqual({
      name: 'u4',
      method: 'POST',
      path: '/balance/deposit',
      body: { amount_cents: 25, spender: { kind: 'api_key', id: 'k1' } },
    });
  });
});
