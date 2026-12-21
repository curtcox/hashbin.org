/**
 * Client for the ALERT_STORE Durable Object (src/durable-objects/alert-store.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global AlertStore Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function alertStore(env) {
  const target = stub(env.ALERT_STORE, 'global');
  return {
    create: (data, options) => doPost(target, '/create', data, options),
    list: query => doGet(target, withQuery('/list', query)),
    acknowledge: (alertId, data) => doPost(target, `/acknowledge/${encodeURIComponent(alertId)}`, data),
    resolve: (alertId, data) => doPost(target, `/resolve/${encodeURIComponent(alertId)}`, data),
  };
}
