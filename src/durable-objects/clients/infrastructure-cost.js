/**
 * Client for the INFRASTRUCTURE_COST Durable Object (src/durable-objects/infrastructure-cost.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global InfrastructureCost Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function infrastructureCost(env) {
  const target = stub(env.INFRASTRUCTURE_COST, 'global');
  return {
    getSnapshot: query => doGet(target, withQuery('/snapshot', query)),
    recordSnapshot: data => doPost(target, '/snapshot', data),
    recordRunSnapshot: data => doPost(target, '/run/snapshot', data),
    getSafety: options => doGet(target, '/safety', options),
    updateSafety: data => doPost(target, '/safety', data),
    getHistory: query => doGet(target, withQuery('/history', query)),
    record: data => doPost(target, '/record', data),
    getSummary: query => doGet(target, withQuery('/summary', query)),
    getByService: query => doGet(target, withQuery('/by-service', query)),
    getMonthly: query => doGet(target, withQuery('/monthly', query)),
  };
}
