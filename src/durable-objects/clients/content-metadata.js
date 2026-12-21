/**
 * Client for the CONTENT_METADATA Durable Object (src/durable-objects/content-metadata.js).
 */
import { doDelete, doGet, doPost, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for a CID's ContentMetadata Durable Object.
 * @param {object} env - Worker environment bindings
 * @param {string} cid - 256t content identifier
 */
export function contentMetadata(env, cid) {
  const target = stub(env.CONTENT_METADATA, cid);
  return {
    getContent: () => doGet(target, '/content'),
    createContent: data => doPost(target, '/content', data),
    deleteContent: () => doDelete(target, '/content'),
    checkExists: () => doGet(target, '/exists'),
    extendRetention: data => doPost(target, '/extend', data),
    incrementDownload: () => doPost(target, '/increment-download'),
    softDelete: data => doPost(target, '/soft-delete', data),
    markR2Deleted: () => doPost(target, '/r2-deleted'),
    markContested: data => doPost(target, '/contested', data),
    unmarkContested: () => doDelete(target, '/contested'),

    // Rate limit
    getRateLimit: () => doGet(target, '/rate-limit'),
    checkRateLimit: () => doPost(target, '/rate-limit/check'),
    purchaseRateLimit: data => doPost(target, '/rate-limit/purchase', data),

    // Suppliers
    getSuppliers: () => doGet(target, '/suppliers'),
    addSupplier: data => doPost(target, '/suppliers/add', data),
    removeSupplier: data => doPost(target, '/suppliers/remove', data),

    // Availability & download reservation
    reserveDownload: ({ funded = false, report } = {}) =>
      doPost(target, funded ? '/download/reserve?funded=true' : '/download/reserve', report ? { report } : undefined),
    reportAvailability: report => doPost(target, '/availability/report', { report }),
    getAvailabilityStats: series => doGet(target, withQuery('/availability/stats', series ? { series } : null)),
    setAvailability: data => doPost(target, '/availability', data),

    // Multipart upload sessions
    openUploadSession: data => doPost(target, '/upload-session', data),
    getUploadSession: id => doGet(target, withQuery('/upload-session', { id })),
    updateUploadSessionState: data => doPost(target, '/upload-session/state', data),
    closeUploadSession: data => doPost(target, '/upload-session/close', data),
  };
}
