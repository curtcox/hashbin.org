// GET /api/account/export (PRINCIPLES.md §3.1.1): a self-serve export of everything HashBin holds
// for the signed-in account, in the `hashbin-account-export/1` format (docs/account-export.md).

import { userProfile } from '../durable-objects/clients/user-profile.js';
import { paymentRecord } from '../durable-objects/clients/payment-record.js';
import { applicationRegistry } from '../durable-objects/clients/application-registry.js';

const TRANSACTION_PAGE = 100;

async function readJson(responsePromise) {
  const response = await responsePromise;
  return response.ok ? response.json() : null;
}

/**
 * The account's profile records (src/durable-objects/user-profile-export.js), plus the apps it
 * registered and the newest page of its transaction records, with links to the rest.
 * @param {Request} request request.user is the caller (src/api-routes.js)
 * @param {object} env
 */
export async function handleAccountExport(request, env) {
  const userId = request.user.userId;
  const exported = await readJson(userProfile(env, userId).exportProfile());
  if (!exported) return Response.json({ error: 'Profile not found' }, { status: 404 });

  const [apps, transactions] = await Promise.all([
    readJson(applicationRegistry(env).listApps({ owner_user_id: userId })),
    readJson(paymentRecord(env, userId).listTransactions({ limit: TRANSACTION_PAGE, offset: 0 })),
  ]);
  const total = transactions?.total ?? 0;
  return Response.json({
    ...exported,
    apps: apps?.apps ?? [],
    transactions: {
      items: transactions?.transactions ?? [],
      total,
      more: total > TRANSACTION_PAGE ? `/api/balance/history?offset=${TRANSACTION_PAGE}` : null,
    },
  }, { headers: { 'Content-Disposition': 'attachment; filename="hashbin-account-export.json"', 'Cache-Control': 'no-store' } });
}
