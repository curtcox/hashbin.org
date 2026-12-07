/** A durable, at-most-once dispatch boundary around the existing paid upload. */
import { authenticate } from '../auth/middleware.js';
import { handleUploadContent } from './content-upload.js';
import { operationFromRequest } from '../utils/upload-operation.js';

export async function handleUploadOperation(request, env) {
  const descriptor = operationFromRequest(request), auth = await authenticate(request, env);
  const account = auth.user?.userId, expected = new URL(request.url).searchParams.get('expected_account');
  const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
  if (!auth.authenticated) return json({ error: 'unauthorized' }, 401);
  if (!descriptor) return json({ error: 'invalid_operation' }, 400);
  if (expected !== null && expected !== account || request.method === 'POST' && expected === null) return json({ error: 'operation_account_changed' }, 409);
  const profile = env.USER_PROFILES.get(env.USER_PROFILES.idFromName(account));
  const rpc = (action, extra = {}) => profile.fetch(new Request(`http://internal/upload-operations/${action}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ descriptor, ...extra })
  }));
  if (request.method === 'GET') {
    const read = await rpc('read');
    if (!read.ok) return read;
    return json({ account_id: account, ...(await read.json()) });
  }
  if (request.headers.get('content-type') !== descriptor.content_type) return json({ error: 'operation_content_type_changed' }, 400);
  let claim;
  const response = await handleUploadContent(request, env, { verifiedAuth: auth, boundOperation: true, beforeMutation: async () => {
    const reserved = await rpc('claim');
    if (!reserved.ok) return reserved;
    claim = (await reserved.json()).claim;
    if (typeof claim !== 'string') throw new Error('Operation claim was not confirmed');
    return null;
  } }, descriptor.cid);
  if (!response.ok || !claim) return response;
  try {
    const receipt = await response.json();
    const saved = await rpc('finish', { claim, receipt });
    if (!saved.ok) return json({ error: 'operation_unconfirmed' }, 503);
    return json({ account_id: account, ...(await saved.json()), cost_cents: receipt.cost_cents }, 201);
  } catch { return json({ error: 'operation_unconfirmed' }, 503); }
}
