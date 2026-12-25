/**
 * Client for the PLATFORM_STATS Durable Object (src/durable-objects/platform-stats.js).
 */
import { doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for the global PlatformStats Durable Object.
 * @param {object} env - Worker environment bindings
 */
export function platformStats(env, name = 'global') {
  const target = stub(env.PLATFORM_STATS, name);
  return {
    getStats: query => doGet(target, withQuery('/stats', query)),
    recordUpload: data => doPost(target, '/upload', data),
    recordDownload: () => doPost(target, '/download'),
    recordPayment: data => doPost(target, '/payment', data),
    claimExportSlot: () => doPost(target, '/export-slot'),
    getRevenue: query => doGet(target, withQuery('/revenue', query)),
    getMonthlyRevenue: query => doGet(target, withQuery('/revenue/monthly', query)),
    recordDownloadRevenue: (data, options) => doPost(target, '/download-revenue', data, options),
    recordFeeRevenue: (data, options) => doPost(target, '/fee-revenue', data, options),
    recordAliasRevenue: (data, options) => doPost(target, '/alias-revenue', data, options),
  };
}
