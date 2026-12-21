/**
 * Client for the DISPUTE_RECORD Durable Object (src/durable-objects/dispute-record.js).
 */
import { doGet, doPatch, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for a CID's DisputeRecord Durable Object.
 * @param {object} env - Worker environment bindings
 * @param {string} cid - Content identifier (or alias target)
 */
export function disputeRecord(env, cid) {
  const target = stub(env.DISPUTE_RECORD, `dispute:${cid}`);
  return {
    createDispute: data => doPost(target, '/dispute', data),
    getDispute: () => doGet(target, '/dispute'),
    updateDispute: data => doPatch(target, '/dispute', data),
    getHistory: () => doGet(target, '/history'),
    canDispute: () => doGet(target, '/can-dispute'),
    recordDecision: data => doPost(target, '/decision', data),
    recordAppeal: data => doPost(target, '/appeal', data),
    messages: data => doPost(target, '/messages', data),
    recordTriage: data => doPost(target, '/triage', data),
  };
}
