// The one live upload in parts for a CID (B6, done/large_uploads.md), kept in that CID's
// ContentMetadata. Called inside blockConcurrencyWhile. A session can start only while the CID
// has no `content` row, so nobody's stored bytes can be overwritten, and the alarm discards it
// (parts or an unpaid object) when it expires.
import { contentStore } from '../providers/storage/index.js';

const KEY = 'upload-session';

async function discard(owner, session) {
  // A paid file's object is never removed here, whatever state its session was left in.
  if (await owner.state.storage.get('content')) return;
  const store = contentStore(owner.env);
  if (session.state === 'open') await store.resumeMultipartUpload(session.cid, session.upload_id).abort().catch(() => {});
  else await store.delete(session.cid);
}

async function wakeBy(owner, at) {
  const current = await owner.state.storage.getAlarm?.();
  if (current === null || current === undefined || current > at) await owner.state.storage.setAlarm?.(at);
}

/**
 * POST /upload-session (open), GET /upload-session?id= (read), POST /upload-session/state
 * `{id, state}` ('completed' | 'verified'), POST /upload-session/close `{id, discard}`.
 * @param {object} owner The ContentMetadata instance
 * @param {Request} request The internal request
 * @returns {Promise<Response>}
 */
export async function handleUploadSession(owner, request) {
  const url = new URL(request.url);
  const now = Date.now();
  let session = await owner.state.storage.get(KEY);
  if (request.method === 'GET') {
    return session && session.id === url.searchParams.get('id') && session.expires_at > now
      ? Response.json(session) : Response.json({ error: 'upload_not_found' }, { status: 404 });
  }
  const data = await request.json();
  if (url.pathname === '/upload-session') {
    const content = await owner.state.storage.get('content');
    if (content) return Response.json({ error: 'content_exists', deleted: Boolean(content.deleted_at),
      message: content.deleted_at ? 'This file was deleted' : 'This file is already stored: extend it instead' }, { status: 409 });
    if (session && session.expires_at > now) return Response.json({ error: 'upload_in_progress',
      message: 'Another upload of this file is in progress' }, { status: 409 });
    if (session) await discard(owner, session);
    session = { ...data, state: 'open', created_at: now };
    await owner.state.storage.put(KEY, session);
    await wakeBy(owner, session.expires_at);
    return Response.json(session, { status: 201 });
  }
  if (!session || session.id !== data.id) return Response.json({ error: 'upload_not_found' }, { status: 404 });
  if (url.pathname === '/upload-session/state' && ['completed', 'verified'].includes(data.state)) {
    session.state = data.state;
    await owner.state.storage.put(KEY, session);
    return Response.json(session);
  }
  if (url.pathname === '/upload-session/close') {
    if (data.discard) await discard(owner, session);
    await owner.state.storage.delete(KEY);
    return Response.json({ closed: true });
  }
  return Response.json({ error: 'Not found' }, { status: 404 });
}

/**
 * Discards an expired session; called from ContentMetadata's alarm. Wakes again for a live one.
 * @param {object} owner The ContentMetadata instance
 */
export async function expireUploadSession(owner) {
  const session = await owner.state.storage.get(KEY);
  if (!session) return;
  if (session.expires_at > Date.now()) return wakeBy(owner, session.expires_at);
  await discard(owner, session);
  await owner.state.storage.delete(KEY);
}
