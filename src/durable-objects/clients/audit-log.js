/**
 * Client for the AUDIT_LOG Durable Object (src/durable-objects/audit-log.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global AuditLog Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function auditLog(env) {
  const target = stub(env.AUDIT_LOG, 'global');
  return {
    log: data => doPost(target, '/log', data),
    list: query => doGet(target, withQuery('/list', query)),
    cleanup: data => doPost(target, '/cleanup', data),
  };
}
