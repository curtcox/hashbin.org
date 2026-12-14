// Per-account cap on live uploads in parts (B6, todo/large_uploads.md). Called inside
// UserProfile's serialized request queue. A slot frees itself when its session expires, so an
// abandoned upload holds one for at most a day.

/** Live uploads in parts one account may hold at once. */
export const UPLOAD_SLOTS = 3;

/**
 * POST /upload-slots `{id, expires_at}` takes a slot; POST /upload-slots/release `{id}` frees it.
 * @param {object} owner The UserProfile instance
 * @param {Request} request The internal request
 * @returns {Promise<Response>}
 */
export async function handleUploadSlots(owner, request) {
  const { id, expires_at: expiresAt } = await request.json();
  if (typeof id !== 'string' || !id) return Response.json({ error: 'invalid_slot' }, { status: 400 });
  const now = Date.now();
  const slots = Object.fromEntries(Object.entries((await owner.state.storage.get('upload-slots')) || {})
    .filter(([, until]) => until > now));
  if (new URL(request.url).pathname.endsWith('/release')) delete slots[id];
  else if (!slots[id]) {
    if (!Number.isFinite(expiresAt) || expiresAt <= now) return Response.json({ error: 'invalid_slot' }, { status: 400 });
    if (Object.keys(slots).length >= UPLOAD_SLOTS) {
      return Response.json({ error: 'too_many_uploads', max: UPLOAD_SLOTS,
        message: `Finish or abort an upload first: at most ${UPLOAD_SLOTS} may be open at once` }, { status: 429 });
    }
    slots[id] = expiresAt;
  }
  await owner.state.storage.put('upload-slots', slots);
  return Response.json({ open: Object.keys(slots).length, max: UPLOAD_SLOTS });
}
