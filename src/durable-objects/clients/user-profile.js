/**
 * Client for the USER_PROFILES Durable Object (src/durable-objects/user-profile.js).
 */
import { doDelete, doFetch, doGet, doPatch, doPost, doPut, stub, withQuery } from './rpc.js';

/**
 * Return a typed RPC client for a user's UserProfile Durable Object.
 * @param {object} env - Worker environment bindings
 * @param {string} userId - HashBin user ID
 */
export function userProfile(env, userId) {
  const target = stub(env.USER_PROFILES, userId);
  return {
    // Profile & settings
    getProfile: () => doGet(target, '/profile'),
    createProfile: data => doPost(target, '/profile', data),
    updateProfile: data => doPut(target, '/profile', data),
    deleteProfile: () => doDelete(target, '/profile'),
    exportProfile: () => doGet(target, '/export'),
    getSettings: () => doGet(target, '/settings'),
    updateSettings: data => doPatch(target, '/settings', data),
    updateSettingsRaw: rawBody => doFetch(target, '/settings', { method: 'PATCH', rawBody, headers: { 'content-type': 'application/json' } }),

    // Balance & receipts
    getBalance: () => doGet(target, '/balance'),
    debitBalance: (data, options) => doPost(target, '/balance/debit', data, options),
    depositBalance: (data, options) => doPost(target, '/balance/deposit', data, options),
    devFundBalance: data => doPost(target, '/balance/dev-fund', data),
    getBalanceReceipt: (data, options) => doPost(target, '/balance/receipt', data, options),
    ackBalanceReceipt: (data, options) => doPost(target, '/balance/ack', data, options),

    // Uploads
    addUpload: data => doPost(target, '/uploads', data),
    listUploads: query => doGet(target, withQuery('/uploads', query)),
    recordInlineUpload: () => doPost(target, '/inline-upload'),
    uploadOperation: (action, data) => doPost(target, `/upload-operations/${action}`, data),
    uploadSlot: (action, data) => doPost(target, `/upload-slots${action ? `/${action}` : ''}`, data),

    // API keys, admin keys, leaked keys
    listApiKeys: () => doGet(target, '/apikeys'),
    createApiKey: data => doPost(target, '/apikeys', data),
    getApiKey: keyId => doGet(target, `/apikeys/${encodeURIComponent(keyId)}`),
    revokeApiKey: keyId => doDelete(target, `/apikeys/${encodeURIComponent(keyId)}`),
    useApiKey: keyId => doPost(target, `/apikeys/${encodeURIComponent(keyId)}/use`),
    updateApiKey: (keyId, data) => doPatch(target, `/apikeys/${encodeURIComponent(keyId)}/update`, data),
    listAdminKeys: () => doGet(target, '/admin-keys'),
    createAdminKey: data => doPost(target, '/admin-keys', data),
    getAdminKey: keyId => doGet(target, `/admin-keys/${encodeURIComponent(keyId)}`),
    revokeAdminKey: keyId => doDelete(target, `/admin-keys/${encodeURIComponent(keyId)}`),
    useAdminKey: keyId => doPost(target, `/admin-keys/${encodeURIComponent(keyId)}/use`),
    revokeLeakedKey: data => doPost(target, '/leaked-key', data),

    // OAuth grants, codes, refresh tokens
    listOAuthGrants: () => doGet(target, '/oauth/grants'),
    createOAuthGrant: data => doPost(target, '/oauth/grants', data),
    getOAuthGrant: grantId => doGet(target, `/oauth/grants/${grantId}`),
    narrowOAuthGrant: (grantId, data) => doPatch(target, `/oauth/grants/${grantId}`, data),
    revokeOAuthGrant: id => doDelete(target, `/oauth/grants/${id}`),
    revokeOAuthGrantById: grantId => doPost(target, `/oauth/grants-by-id/${grantId}`),
    revokeAllOAuthGrants: () => doDelete(target, '/oauth/grants'),
    useOAuthGrant: grantId => doPost(target, `/oauth/activity/${grantId}`),
    redeemOAuthCode: data => doPost(target, '/oauth/codes/redeem', data),
    storeOAuthRefreshToken: data => doPost(target, '/oauth/refresh-tokens', data),
    rotateOAuthRefreshToken: data => doPost(target, '/oauth/refresh-tokens/rotate', data),
    revokeOAuthRefreshToken: data => doPost(target, '/oauth/refresh-tokens/revoke', data),

    // Suppliers
    addSupplier: data => doPost(target, '/suppliers/add', data),
    removeSupplier: data => doPost(target, '/suppliers/remove', data),

    // Download budget & sessions
    download: (subpath, options) => doFetch(target, `/download/${subpath}`, options),
    getFundedContent: query => doGet(target, withQuery('/download/funded-content', query)),

    // Aliases (personal, shared, global index, lifecycle)
    listAliases: options => doGet(target, '/aliases', options),
    resolveAliasMap: (data, options) => doPost(target, '/aliases/resolve-map', data, options),
    personalAlias: (path, options) => doFetch(target, path, options),
    sharedAlias: (operation, data) => doPost(target, `/aliases/shared/${operation}`, data),
    updateAliasIndex: (data, options) => doPost(target, '/aliases/index', data, options),
    countAliasChange: (data, options) => doPost(target, '/aliases/count-change', data, options),
    checkAliasPurchaseLimit: (data, options) => doPost(target, '/aliases/purchase-limit', data, options),
    closeAliases: () => doPost(target, '/aliases/close'),
    moveAliases: data => doPost(target, '/aliases/move', data),
    canActOnAliases: options => doPost(target, '/aliases/can-act', undefined, options),

    // Sub-routers: DBA, sign-in, circle, steps, provenance, imports, site-events, dispute notices
    dba: (subpath, options) => doFetch(target, `/dba/${subpath}`, options),
    signIn: (subpath, options) => doFetch(target, `/sign-in/${subpath}`, options),
    circle: (action, options) => doFetch(target, `/circle${action ? `/${action}` : ''}`, options),
    steps: (subpath, options) => doFetch(target, `/steps/${subpath}`, options),
    provenance: (subpath, options) => doFetch(target, `/provenance/${subpath}`, options),
    imports: (subpath, options) => doFetch(target, `/imports/${subpath}`, options),
    siteEvents: (subpath, options) => doFetch(target, `/site-events/${subpath}`, options),
    disputeNotices: (subpath, options) => doFetch(target, `/dispute-messages${subpath ? `/${subpath}` : ''}`, options),
  };
}
