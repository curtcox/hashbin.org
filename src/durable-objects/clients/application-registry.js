/**
 * Client for the APPLICATION_REGISTRY Durable Object (src/durable-objects/application-registry.js).
 */
import { doDelete, doGet, doPatch, doPost, doPut, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global ApplicationRegistry Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function applicationRegistry(env) {
  const target = stub(env.APPLICATION_REGISTRY, 'global');
  return {
    listApps: query => doGet(target, withQuery('/apps', query)),
    createApp: data => doPost(target, '/apps', data),
    getApp: appId => doGet(target, `/apps/${encodeURIComponent(appId)}`),
    updateApp: (appId, data) => doPatch(target, `/apps/${encodeURIComponent(appId)}`, data),
    deleteApp: (appId, ownerUserId) => doDelete(target, withQuery(`/apps/${encodeURIComponent(appId)}`, ownerUserId ? { owner_user_id: ownerUserId } : null)),

    // Safety checks
    getSafetyDue: limit => doGet(target, withQuery('/safety/due', limit ? { limit } : null)),
    getAppSafety: (appId, ownerUserId) => doGet(target, withQuery(`/apps/${encodeURIComponent(appId)}/safety`, ownerUserId ? { owner_user_id: ownerUserId } : null)),
    putAppSafety: (appId, data) => doPut(target, `/apps/${encodeURIComponent(appId)}/safety`, data),
    getOriginWarnings: origin => doGet(target, withQuery('/origins/warnings', { origin })),
    checkOrigin: origin => doGet(target, withQuery('/origins/check', { origin })),

    // Hosted run-origin
    getRunByApp: (appId, options) => doGet(target, `/run/by-app/${encodeURIComponent(appId)}`, options),
    getAppRun: (appId, ownerUserId) => doGet(target, withQuery(`/apps/${encodeURIComponent(appId)}/run`, { owner_user_id: ownerUserId })),
    putAppRun: (appId, data) => doPut(target, `/apps/${encodeURIComponent(appId)}/run`, data),
    postAppRunAction: (appId, action, data) => doPost(target, `/apps/${encodeURIComponent(appId)}/run/${action}`, data),
    recordRunUsage: (data, options) => doPost(target, '/run/usage', data, options),
    reserveRun: (data, options) => doPost(target, '/run/reserve', data, options),
  };
}

/**
 * Return a typed RPC client for a DPoP key thumbprint's replay cache in ApplicationRegistry.
 * @param {object} env - Worker environment bindings
 * @param {string} jkt - JWK SHA-256 thumbprint
 */
export function dpopReplay(env, jkt) {
  const target = stub(env.APPLICATION_REGISTRY, `dpop:${jkt}`);
  return {
    consume: data => doPost(target, '/dpop/consume', data),
  };
}
