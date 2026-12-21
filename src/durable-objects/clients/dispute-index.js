/**
 * Client for the DISPUTE_INDEX Durable Object (src/durable-objects/dispute-index.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global DisputeIndex Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function disputeIndex(env) {
  const target = stub(env.DISPUTE_INDEX, 'dispute-index:global');
  return {
    add: data => doPost(target, '/add', data),
    remove: data => doPost(target, '/remove', data),
    list: query => doGet(target, withQuery('/list', query)),
    getCacheInfo: () => doGet(target, '/cache-info'),
    checkRateLimit: data => doPost(target, '/rate-limit', data),
    takeReviewBudget: data => doPost(target, '/review-budget', data),
  };
}
