/**
 * Client for the DBA_REVOCATIONS Durable Object (src/durable-objects/dba-revocations.js).
 */
import { doGet, doPost, stub } from './rpc.js';

/**
 * Return a typed RPC client for the global DbaRevocations Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function dbaRevocations(env) {
  const target = stub(env.DBA_REVOCATIONS, 'global');
  return {
    getRevoked: () => doGet(target, '/revoked'),
    revoke: data => doPost(target, '/revoke', data),
  };
}
