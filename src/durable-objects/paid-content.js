// The content a user paid to store or serve (S23, todo/availability_stats.md section 3), indexed in
// their PaymentRecord as `paid:<cid>` rows when a charge for a CID is recorded. Donations moved to
// tally, and funded downloads are indexed in UserProfile (funded-content.js).

export const ROLE_BY_TYPE = { upload_payment: 'upload', cid_extension: 'extension', rate_limit_purchase: 'bandwidth' };
const PAGE = 128;

function merged(row, role, at) {
  const roles = new Set(row?.roles || []);
  roles.add(role);
  return {
    roles: [...roles].sort(),
    first_paid_at: row?.first_paid_at && row.first_paid_at < at ? row.first_paid_at : at,
    last_paid_at: row?.last_paid_at && row.last_paid_at > at ? row.last_paid_at : at
  };
}

/**
 * Adds a recorded transaction's CID to the index; call inside the transaction that records it.
 * @param {object} storage storage or transaction of the user's PaymentRecord
 * @param {object} tx the transaction record
 */
export async function indexPaidContent(storage, tx) {
  const role = ROLE_BY_TYPE[tx.type];
  if (!role || !tx.cid || tx.status !== 'success') return;
  const key = `paid:${tx.cid}`;
  await storage.put(key, merged(await storage.get(key), role, tx.created_at));
}

// Older accounts recorded charges before the index existed: read them once.
async function backfill(storage) {
  if (await storage.get('paid-backfilled')) return;
  const rows = new Map();
  for (const type of Object.keys(ROLE_BY_TYPE)) {
    let after;
    for (;;) {
      const page = await storage.list({ prefix: `tx-type:${type}:`, ...(after ? { startAfter: after } : {}), limit: PAGE });
      for (const id of page.values()) {
        const tx = await storage.get(`tx:${id}`);
        if (!tx?.cid || tx.status !== 'success') continue;
        rows.set(tx.cid, merged(rows.get(tx.cid) || await storage.get(`paid:${tx.cid}`), ROLE_BY_TYPE[tx.type], tx.created_at));
      }
      if (page.size < PAGE) break;
      after = [...page.keys()].at(-1);
    }
  }
  const entries = Object.fromEntries([...rows].map(([cid, row]) => [`paid:${cid}`, row]));
  for (let i = 0, list = Object.entries(entries); i < list.length; i += PAGE) await storage.put(Object.fromEntries(list.slice(i, i + PAGE)));
  await storage.put('paid-backfilled', true);
}

/**
 * Every CID the user paid to store or serve, newest payment first.
 * @param {object} storage the PaymentRecord's storage
 * @param {string|null} cid only this CID, if given
 * @returns {Promise<Array<{cid: string, roles: string[], first_paid_at: string, last_paid_at: string}>>}
 */
export async function listPaidContent(storage, cid = null) {
  await backfill(storage);
  const rows = cid ? new Map([[`paid:${cid}`, await storage.get(`paid:${cid}`)]].filter(([, row]) => row))
    : await storage.list({ prefix: 'paid:' });
  return [...rows].map(([key, row]) => ({ cid: key.slice(5), ...row }))
    .sort((a, b) => a.last_paid_at < b.last_paid_at ? 1 : a.last_paid_at > b.last_paid_at ? -1 : 0);
}
