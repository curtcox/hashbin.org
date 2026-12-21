/**
 * Client for the DOMAIN_PROOFS Durable Object (src/api/domain-proof.js DomainProofDO).
 */
import { doDelete, doGet, doPut, stub } from './rpc.js';

/**
 * Return a typed RPC client for an origin's DomainProofDO Durable Object.
 * @param {object} env - Worker environment bindings
 * @param {string} origin - Origin string (e.g., https://hashbin.org)
 */
export function domainProofs(env, origin) {
  const target = stub(env.DOMAIN_PROOFS, origin);
  return {
    getProof: () => doGet(target, '/proof'),
    putProof: data => doPut(target, '/proof', data),
    deleteProof: match => doDelete(target, '/proof', { headers: { 'If-Match': match } }),
  };
}
