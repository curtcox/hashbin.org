/**
 * Client for the DELETION_RECORD Durable Object (src/durable-objects/deletion-record.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global DeletionRecord Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function deletionRecord(env) {
  const target = stub(env.DELETION_RECORD, 'global');
  return {
    record: data => doPost(target, '/record', data),
    listRecords: query => doGet(target, withQuery('/records', query)),
    getRecord: cid => doGet(target, `/record/${encodeURIComponent(cid)}`),
    getStats: () => doGet(target, '/stats'),
    enqueuePending: data => doPost(target, '/pending', data),
    listPending: query => doGet(target, withQuery('/pending', query)),
    removePending: data => doPost(target, '/pending/remove', data),
  };
}
