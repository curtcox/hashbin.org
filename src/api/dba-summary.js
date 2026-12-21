import { summaryCredentialIds } from '../utils/summary-credentials.js';
import { authenticate } from '../auth/middleware.js';
import { spenderOf } from '../auth/scopes.js';
import { PRICE_MICRODOLLARS } from '../pricing/skus.js';
import { centsToMicrodollars, microdollarsToCents } from '../utils/money.js';

// The generated price in µ$ (src/pricing/skus.js): what one refresh costs, at the margin floor.
export const DBA_SUMMARY_MICRODOLLARS = PRICE_MICRODOLLARS.dba_summary;

/** A normalized, paid summary of the linked account, with cents converted at the boundary. */
export async function handleDbaSummary(request, env) {
  const { user } = await authenticate(request, env);
  const credentials = summaryCredentialIds(new URL(request.url).searchParams.get('credentials'));
  if (!credentials) return Response.json({ error: 'credentials must list 1–32 distinct credential IDs', code: 'invalid_credentials' }, { status: 400 });
  const profile = env.USER_PROFILES.get(env.USER_PROFILES.idFromName(user.userId));
  const records = env.PAYMENT_RECORDS.get(env.PAYMENT_RECORDS.idFromName(user.userId));
  const id = `joined-${crypto.randomUUID()}`;
  const paid = await profile.fetch(new Request('https://internal/balance/debit', { method: 'POST', body: JSON.stringify({ amount_microdollars: DBA_SUMMARY_MICRODOLLARS, request_id: id,
    ...(user.dba?.service ? {} : { spender: spenderOf({ user }) }) }) }));
  if (!paid.ok) return Response.json({ error: 'Balance cannot pay for summary', code: 'insufficient_balance', required_microdollars: DBA_SUMMARY_MICRODOLLARS, links: { deposit: 'https://hashbin.org/deposit.html' } }, { status: 402 });
  const debit = await paid.json();
  await records.fetch(new Request('https://internal/transaction', { method: 'POST', body: JSON.stringify({ transaction_id: id, type: 'dba_summary', user_id: user.userId, amount_cents: microdollarsToCents(DBA_SUMMARY_MICRODOLLARS), amount_microdollars: DBA_SUMMARY_MICRODOLLARS,
    balance_before_cents: debit.balance_before_cents, balance_after_cents: debit.balance_after_cents, actor: user.dba?.service ? 'devicebasedauth.org joined view' : user.userId }) }));
  const totals = await records.fetch(new Request('https://internal/dba/summary'));
  if (!totals.ok) return totals;
  const spend = await totals.json();
  const current = await (await profile.fetch(new Request('https://internal/profile'))).json();
  const month = new Date().toISOString().slice(0, 7);
  const spent = Object.fromEntries(credentials.map(cid => {
    const record = (current.dba_credentials || []).find(c => c.account === current.dba_link?.account && c.credential_id === cid);
    return [cid, record && Date.parse(record.spend_reset) > Date.now() ? centsToMicrodollars(record.spend_used_cents || 0) : 0];
  }));
  const data = { credential_spend_version: 1, credential_spend_month: month, spent_month_by_credential: spent, site: 'hashbin.org', account: user.userId, handle: null, status: current.deleted_at ? 'closed' : current.frozen ? 'frozen' : 'active',
    balance_microdollars: centsToMicrodollars(current.balance_cents || 0), held_microdollars: 0,
    spent_today_microdollars: centsToMicrodollars(spend.today_cents), spent_month_microdollars: centsToMicrodollars(spend.month_cents),
    caps: { daily_microdollars: null, monthly_microdollars: null }, refundable: false,
    links: { dashboard: 'https://hashbin.org/account#dba', deposit: 'https://hashbin.org/deposit.html' }, as_of: new Date().toISOString(), cost_microdollars: DBA_SUMMARY_MICRODOLLARS };
  if (![...Object.values(spent), data.balance_microdollars, data.spent_today_microdollars, data.spent_month_microdollars].every(Number.isSafeInteger)) return Response.json({ error: 'Money exceeds safe range', code: 'invalid_summary' }, { status: 503 });
  return Response.json(data, { headers: { 'Cache-Control': 'no-store', 'X-Cost-Microdollars': String(data.cost_microdollars), 'X-Balance-Microdollars': String(data.balance_microdollars) } });
}
