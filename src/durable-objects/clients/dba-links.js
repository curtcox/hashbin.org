/**
 * Client for the DBA_LINKS Durable Object (src/durable-objects/dba-link.js).
 */
import { doGet, doPost, stub } from './rpc.js';

/**
 * Return a typed RPC client for a DBA account's DbaLink Durable Object.
 * @param {object} env - Worker environment bindings
 * @param {string} account - devicebasedauth.org account ID
 */
export function dbaLinks(env, account) {
  const target = stub(env.DBA_LINKS, account);
  return {
    getLink: () => doGet(target, '/link'),
    claimLink: data => doPost(target, '/link/claim', data),
    releaseLink: data => doPost(target, '/link/release', data),
  };
}
