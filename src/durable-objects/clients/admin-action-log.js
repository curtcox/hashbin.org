/**
 * Client for the ADMIN_ACTION_LOG Durable Object (src/durable-objects/admin-action-log.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global AdminActionLog Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function adminActionLog(env) {
  const target = stub(env.ADMIN_ACTION_LOG, 'admin-action-log:global');
  return {
    log: data => doPost(target, '/log', data),
    recordStrike: data => doPost(target, '/strike', data),
    getRepeatInfringers: query => doGet(target, withQuery('/repeat-infringers', query)),
    listActions: query => doGet(target, withQuery('/actions', query)),
    getStats: () => doGet(target, '/stats'),
  };
}
