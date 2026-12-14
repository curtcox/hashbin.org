// Files a user's funded downloads served: having paid to serve a file, they see its availability
// (S23, todo/availability_stats.md section 3). The content Worker sends per-CID counts with each
// lease renewal or return, which already reach this UserProfile, so this adds no DO requests.

export const FUNDED_CIDS_PER_MONTH = 100;
const CID = /^[A-Za-z0-9_-]{8,94}$/;

/**
 * Records the CIDs a funded lease served. New CIDs stop being added at FUNDED_CIDS_PER_MONTH a
 * month; ContentMetadata's totals still count every serve.
 * @param {object} storage the UserProfile's storage
 * @param {unknown} cids { [cid]: served count } from the content Worker
 * @param {Date} now when the lease was returned
 */
export async function recordFundedContent(storage, cids, now = new Date()) {
  if (!cids || typeof cids !== 'object' || Array.isArray(cids)) return;
  const served = Object.entries(cids).filter(([cid, n]) => CID.test(cid) && Number.isSafeInteger(n) && n > 0).slice(0, FUNDED_CIDS_PER_MONTH);
  if (!served.length) return;
  const month = now.toISOString().slice(0, 7), at = now.toISOString();
  const counter = (await storage.get('funded-content-month'))?.month === month ? await storage.get('funded-content-month') : { month, count: 0 };
  const rows = await storage.get(served.map(([cid]) => `funded:${cid}`));
  const writes = {};
  for (const [cid, n] of served) {
    const row = rows.get(`funded:${cid}`);
    const thisMonth = row?.month === month;
    if (!thisMonth) {
      if (counter.count >= FUNDED_CIDS_PER_MONTH) continue;
      counter.count += 1;
    }
    writes[`funded:${cid}`] = { first_paid_at: row?.first_paid_at || at, last_paid_at: at, month, served: (thisMonth ? row.served : 0) + n };
  }
  if (Object.keys(writes).length) await storage.put({ ...writes, 'funded-content-month': counter });
}

/**
 * Files the user's funded downloads served, as paid-content rows with role `funded`.
 * @param {object} storage the UserProfile's storage
 * @param {string|null} cid only this CID, if given
 */
export async function listFundedContent(storage, cid = null) {
  const rows = cid ? new Map([[`funded:${cid}`, await storage.get(`funded:${cid}`)]].filter(([, row]) => row))
    : await storage.list({ prefix: 'funded:' });
  return [...rows].map(([key, row]) => ({ cid: key.slice(7), roles: ['funded'], first_paid_at: row.first_paid_at,
    last_paid_at: row.last_paid_at, funded_this_month: row.month === new Date().toISOString().slice(0, 7) ? row.served : 0 }));
}
