/**
 * Client for the SUPPLIER_REGISTRY Durable Object (src/durable-objects/supplier-registry.js).
 */
import { doDelete, doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for a supplier's SupplierRegistry Durable Object.
 * @param {object} env - Worker environment bindings
 * @param {string} supplierId - Supplier identifier
 */
export function supplierRegistry(env, supplierId) {
  const target = stub(env.SUPPLIER_REGISTRY, supplierId);
  return {
    getSupplier: () => doGet(target, '/supplier'),
    saveSupplier: data => doPost(target, '/supplier', data),
    deleteSupplier: () => doDelete(target, '/supplier'),
    getCids: query => doGet(target, withQuery('/cids', query)),
    addCids: data => doPost(target, '/cids', data),
    deleteCids: () => doDelete(target, '/cids'),
    getStats: () => doGet(target, '/stats'),
    recordStats: data => doPost(target, '/stats/record', data),
  };
}
