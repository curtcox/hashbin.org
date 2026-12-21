/**
 * Client for the ALIAS_RECORDS Durable Object (src/durable-objects/alias-record.js).
 */
import { doPost, stub } from './rpc.js';

/**
 * Return a typed RPC client for a global alias's AliasRecord Durable Object.
 * @param {object} env - Worker environment bindings
 * @param {string} name - Normalized global alias name (without `alias:` prefix)
 */
export function aliasRecord(env, name) {
  const target = stub(env.ALIAS_RECORDS, `alias:${name}`);
  return {
    action: (action, data, options) => doPost(target, `/${action}`, data, options),
    resolve: (data, options) => doPost(target, '/resolve', data, options),
    deleteUser: data => doPost(target, '/delete-user', data),
    settle: data => doPost(target, '/settle', data),
    moveOwner: data => doPost(target, '/move-owner', data),
  };
}
