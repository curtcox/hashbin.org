/**
 * In-app notices of dispute messages for an uploader (task B1): which disputes on their content
 * have reporter messages they have not read. There is no email yet (task B1-email), so this list
 * and the dashboard banner built from it are how an uploader learns of a reply.
 *
 *   GET  /dispute-messages         -> { threads: [{ cid, dispute_id, unread, last_at }], unread }
 *   POST /dispute-messages/notify  { cid, dispute_id }   one more unread message
 *   POST /dispute-messages/read    { cid, dispute_id }   the uploader read the thread
 */
const KEY = 'dispute_notices';
const MAX_THREADS = 50;

/** @param {{state: DurableObjectState}} owner - The UserProfile instance */
export async function handleDisputeNotices(owner, request) {
  const storage = owner.state.storage;
  const notices = await storage.get(KEY) || {};
  const action = new URL(request.url).pathname.split('/')[2];
  if (!action && request.method === 'GET') {
    const threads = Object.values(notices).filter(n => n.unread > 0).sort((a, b) => b.last_at.localeCompare(a.last_at));
    return Response.json({ threads, unread: threads.reduce((sum, n) => sum + n.unread, 0) });
  }
  if (request.method !== 'POST' || !['notify', 'read'].includes(action)) return Response.json({ error: 'not_found' }, { status: 404 });
  const { cid, dispute_id: disputeId } = await request.json();
  if (typeof cid !== 'string' || typeof disputeId !== 'string') return Response.json({ error: 'invalid_request' }, { status: 400 });
  const id = `${cid}|${disputeId}`;
  if (action === 'read') delete notices[id];
  else {
    notices[id] = { cid, dispute_id: disputeId, unread: (notices[id]?.unread || 0) + 1, last_at: new Date().toISOString() };
    // Keep the newest threads; an uploader with more than 50 has the dispute pages themselves
    const ids = Object.keys(notices).sort((a, b) => notices[b].last_at.localeCompare(notices[a].last_at));
    for (const old of ids.slice(MAX_THREADS)) delete notices[old];
  }
  await storage.put(KEY, notices);
  return Response.json({ ok: true });
}
