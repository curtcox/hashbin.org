/**
 * Client for the EXPIRATION_INDEX Durable Object (src/durable-objects/expiration-index.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global ExpirationIndex Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function expirationIndex(env) {
  const target = stub(env.EXPIRATION_INDEX, 'global');
  return {
    register: data => doPost(target, '/register', data),
    unregister: data => doPost(target, '/unregister', data),
    update: data => doPost(target, '/update', data),
    getExpired: query => doGet(target, withQuery('/expired', query)),
    getStats: () => doGet(target, '/stats'),
  };
}
