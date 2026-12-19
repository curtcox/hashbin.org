/**
 * The API route table and its dispatcher. Every /api/*, /oauth/*, /health, /mcp and
 * /.well-known/oauth-protected-resource request reaches handleApiRoutes from the fetch handler
 * in src/index.js.
 */
import { handleCircleAttachment } from './api/circle-review.js';
import { handleCircle } from './api/circle-binding.js';
import { domainProof } from './api/domain-proof.js';
import { handleAudienceSetup } from './api/audience-setup.js';
import { handleSiteEventJwks } from './services/site-events.js';
import { handleDownloads } from './api/downloads.js';
import { handleAuthCallback, handleSessionInfo, handleLogout, handleLinkProvider, handleCreateApiKey, handleListApiKeys, handleRevokeApiKey, handleUpdateApiKey, handleDeleteAccount } from './api/auth.js';
import { MCP_ACCESS, handleMcp } from './api/mcp.js';
import { BULK_ACCESS, handleBulk } from './api/bulk.js';
import { MCP_PATH, handleProtectedResourceMetadata, withMcpChallenge } from './api/mcp-auth.js';
import { handleDbaSummary } from './api/dba-summary.js';
import { handleGetBalance, handleGetBalanceHistory } from './api/balance.js';
import { handleUserAliases, handleResolveAlias, handleGlobalAlias } from './api/aliases.js';
import { handleCalculateRetention, handleMoneyMoved } from './api/retention-quote.js';
import { handleLocalDevDeposit } from './api/local-payments.js';
import { handleGetUserAvailability } from './api/content-availability.js';
import { CONTENT_ROUTES } from './api-routes-content.js';
import { handleGetUserUploads } from './api/user.js';
import { handleAccountExport } from './api/account-export.js';
import { handleBooks } from './api/books.js';
import { handlePrices } from './pricing/handler.js';
import { handleCreateSupplier, handleListSuppliers, handleGetSupplier, handleDeleteSupplier, handleUpdateSupplier, handleRescanSupplier } from './api/suppliers.js';
import { handleGetStats, handleGetFinancialStats, handleGetContentStats, handleGetUserStats, handleGetAdminHealth, handleGetAlerts, handleAcknowledgeAlert, handleGetAuditLog, handleExportData, handleCostSafety, handleGetCosts, handleGetCostsByService, handleGetProfitability, handleRecordCost, handleTestAlertWebhook } from './api/admin.js';
import { handleListDeletions, handleGetDeletion, handleGetDeletionStats } from './api/public-deletions.js';
import { handleCreateDispute, handleGetAliasDisputes, handleListDisputes, handleGetDispute } from './api/disputes.js';
import { handleReporterAppeal } from './api/dispute-appeals.js';
import { handleAdminDisputeMessages, handleDisputeNotices, handleReporterMessages } from './api/dispute-messages.js';
import { handleAdminDeleteContent } from './api/content-deletion.js';
import { handleAdminListDisputes, handleAdminUpdateDispute, handleGetRepeatInfringers, handleGetAdminActions } from './api/admin-disputes.js';
import { handleGetBackupFile, handleGetBackupStatus, handleListBackupFiles, handleRestoreObject, handleRunBackup } from './api/admin-backups.js';
import { handleOriginWarnings } from './api/developer-apps.js';
import { handleCreateDeveloperApp, handleListDeveloperApps, handleUpdateDeveloperApp, handleDeleteDeveloperApp, handleOAuthAuthorize, handleOAuthToken, handleDPoPNonce, handleOAuthRevoke, handleGetAccountSettings, handleUpdateAccountSettings, handleListAuthorizations, handleRevokeAllAuthorizations, handleRevokeAuthorization, handleUpdateAuthorization } from './api/oauth.js';
import { handleGetOAuthAuthorizePage } from './api/oauth-consent-page.js';
import { handleDeveloperAppSafety } from './api/app-safety.js';
import { handleDeveloperRun, handleAdminRun, handleRefreshRunCost } from './api/run-origin.js';
import { authenticate, requireAuth, shareAuthentication } from './auth/middleware.js';
import { handlePublish, handlePublishApp } from './api/publish.js';
import { ACCOUNT_SESSION, ADMIN_SESSION, PUBLIC, SESSION, checkAccess, hasScope, isSessionAuth } from './auth/scopes.js';
import { authorizeDbaOnline } from './auth/dba-auth.js';
import { handleDbaEvent } from './api/dba-events.js';
import { handleCreateAdminKey, handleListAdminKeys, handleRevokeAdminKey } from './api/admin-keys.js';
import { handleMoveAccount } from './api/admin-accounts.js';
import { handleConfig, handleHealth } from './health.js';
import { refuseAgent } from './auth/agent-traffic.js';
import { handleFinishDbaLink, handleGetDbaLink, handleListDbaCredentials, handleStartDbaLink, handleUnlinkDba } from './api/dba.js';
import { withConventions } from './api/conventions.js';
import { handleAttachProvenance, handleDeleteProvenance, handleGetProvenance } from './api/content-provenance.js';
import { handleDeleteSteps, handleFinishSteps, handleGetNotes, handleGetSteps, handlePutSteps, handleRunSteps } from './api/publish-steps.js';
import { handleDeleteImport, handleFinishImport, handleGetImports, handlePutImport, handleRunImport } from './api/imports.js';
import { handlePublishBack } from './api/publish-back.js';
import { handleCreateLiving, handleDeleteLiving, handleGetLiving, handleRunLiving } from './api/living.js';
import { handleCreateSync, handleDeleteSync, handleGetSyncs, handleSyncEvent } from './api/import-syncs.js';
import { handleLeakedKeys } from './api/leaked-keys.js';
import { handleFinishDbaSignIn, handleGetSignInMethods, handlePutSignInMethods, handleStartDbaSignIn } from './api/dba-signin.js';

/**
 * API route table. Every route declares its access: PUBLIC, SESSION (a sign-in: the
 * account's own, or a devicebasedauth.org device session), ACCOUNT_SESSION (the account's own
 * sign-in only: minting credentials that outlive a device, or ending the account), or the
 * scope(s) a delegated credential needs, any one of which suffices. The dispatcher enforces it before the handler runs; a test fails for any
 * route without a valid declaration. `sensitive: true` marks routes an agent browser may not use
 * (src/auth/agent-traffic.js; every admin change is sensitive too). `agentScope` on a sensitive
 * route lets an agent browser through when it presents a delegated credential holding that scope.
 */
const API_ROUTES = [
  { method: 'GET', path: /^\/api\/account\/circle\/([0-9a-f-]{36})$/, access: 'circle:read', handler: (request, env, m) => handleCircleAttachment(request, env, m[1]) },
  { method: 'GET', path: /^\/api\/account\/circle\/([0-9a-f-]{36})\/review$/, access: 'circle:read', handler: (request, env, m) => handleCircleAttachment(request, env, m[1], 'review') },
  { method: 'POST', path: /^\/api\/account\/circle\/([0-9a-f-]{36})\/check$/, access: 'circle:check', handler: (request, env, m) => handleCircleAttachment(request, env, m[1], 'check') },
  { method: 'GET', path: '/api/account/circle', access: SESSION, handler: handleCircle },
  { method: 'POST', path: '/api/account/circle/prepare', access: ACCOUNT_SESSION, sensitive: true, handler: handleCircle },
  { method: 'POST', path: '/api/account/circle/activate', access: 'circle:manage', sensitive: true, handler: handleCircle },
  { method: 'POST', path: '/api/account/circle/check', access: SESSION, handler: handleCircle },
  // Management requests authenticate with the dedicated publishing key inside the handler.
  { method: ['GET', 'PUT', 'DELETE'], path: '/api/dba/domain-proof', access: PUBLIC, sensitive: true, handler: (request, env) => domainProof(request, env, env.DBA_DOMAIN_PROOF_ORIGIN) },
  { method: 'GET', path: '/.well-known/devicebasedauth.json', access: PUBLIC, handler: (request, env) => domainProof(request, env, env.DBA_DOMAIN_PROOF_ORIGIN) },
  { method: 'GET', path: '/.well-known/dba-audience.json', access: PUBLIC, handler: handleAudienceSetup },
  { method: 'GET', path: '/.well-known/jwks.json', access: PUBLIC, handler: handleSiteEventJwks },
  // Any tool's scope reaches /mcp; each tool call then needs its own route's access (src/api/mcp.js).
  // Several content operations in one request, each through its own route (src/api/bulk.js).
  { method: 'POST', path: '/api/bulk', access: BULK_ACCESS, handler: (request, env) => handleBulk(request, (method, path, init) => invokeRoute(request, env, method, path, init)), billable: true },
  { method: 'POST', path: '/mcp', access: MCP_ACCESS, handler: (request, env) => handleMcp(request, env, (method, path, init) => invokeRoute(request, env, method, path, init), scope => !checkAccess(request.auth, [scope], () => true)) },
  // RFC 9728 metadata for /mcp: devicebasedauth.org connector tokens, then HashBin's own OAuth
  { method: 'GET', path: /^\/\.well-known\/oauth-protected-resource(\/mcp)?$/, access: PUBLIC, handler: handleProtectedResourceMetadata },
  { method: 'GET', path: /^\/api\/aliases\/([^/]+)\/disputes$/, access: PUBLIC, handler: handleGetAliasDisputes },
  { method: 'GET', path: /^\/api\/aliases\/([^/]+)$/, access: PUBLIC, handler: handleGlobalAlias },
  { method: 'POST', path: /^\/api\/aliases\/([^/]+)\/(claim|renew|buy)$/, access: 'aliases:purchase', handler: handleGlobalAlias, billable: true },
  { method: 'PUT', path: /^\/api\/aliases\/([^/]+)\/value$/, access: 'aliases:write', handler: handleGlobalAlias },
  { method: 'PATCH', path: /^\/api\/aliases\/([^/]+)$/, access: 'aliases:write', handler: handleGlobalAlias },
  { method: ['PUT', 'DELETE'], path: /^\/api\/aliases\/([^/]+)\/listing$/, access: 'aliases:sell', handler: handleGlobalAlias },
  { method: 'GET', path: /^\/api\/aliases\/([^/]+)\/offers$/, access: 'aliases:sell', handler: handleGlobalAlias },
  { method: 'POST', path: /^\/api\/aliases\/([^/]+)\/offers$/, access: 'aliases:purchase', handler: handleGlobalAlias, billable: true },
  { method: 'DELETE', path: /^\/api\/aliases\/([^/]+)\/offers\/([^/]+)$/, access: 'aliases:purchase', handler: handleGlobalAlias },
  { method: 'POST', path: /^\/api\/aliases\/([^/]+)\/offers\/([^/]+)\/(accept|decline)$/, access: 'aliases:sell', handler: handleGlobalAlias },
  { method: 'POST', path: /^\/api\/admin\/aliases\/([^/]+)\/(suspend|restore|reclaim|assign)$/, access: 'admin:takedown', handler: handleGlobalAlias },
  { method: 'GET', path: /^\/api\/aliases\/([^/]+)\/resolve$/, access: PUBLIC, handler: handleResolveAlias },
  { method: 'GET', path: '/api/user/aliases', access: 'aliases:read', handler: handleUserAliases },
  { method: 'POST', path: '/api/user/aliases/personal', access: 'aliases:purchase', handler: handleUserAliases, billable: true },
  { method: 'POST', path: /^\/api\/user\/aliases\/personal\/([^/]+)\/renew$/, access: 'aliases:purchase', handler: handleUserAliases, billable: true },
  { method: ['PUT', 'PATCH', 'DELETE'], path: /^\/api\/user\/aliases\/personal\/([^/]+)$/, access: 'aliases:write', handler: handleUserAliases },
  // Downloads (budgets and sessions belong to the account; signing spends)
  { method: ['GET', 'PUT'], path: '/api/downloads/budget', access: SESSION, handler: handleDownloads },
  { method: 'PUT', path: /^\/api\/(auth\/apikeys|oauth\/grants|auth\/dba\/credentials)\/[^/]+\/download-budget$/, access: ACCOUNT_SESSION, sensitive: true, handler: handleDownloads },
  { method: ['GET', 'DELETE'], path: '/api/downloads/sessions', access: SESSION, handler: handleDownloads },
  { method: 'POST', path: '/api/downloads/session', access: ACCOUNT_SESSION, handler: handleDownloads },
  { method: 'POST', path: '/api/downloads/sign', access: 'downloads:spend', handler: handleDownloads },

  { method: ['GET', 'HEAD'], path: '/health', access: PUBLIC, handler: (request, env) => handleHealth(env) },
  { method: 'GET', path: '/api/config', access: PUBLIC, handler: (request, env) => handleConfig(env) },
  // The generated price list (src/pricing/, docs/business/prices.md)
  { method: ['GET', 'HEAD'], path: '/v1/prices', access: PUBLIC, handler: handlePrices },
  // The aggregate books (src/api/books.js), cached an hour per edge
  { method: ['GET', 'HEAD'], path: '/v1/books', access: PUBLIC, handler: handleBooks },

  // Account and credentials
  { method: 'POST', path: '/api/auth/callback', access: PUBLIC, handler: handleAuthCallback },
  { method: 'GET', path: '/api/auth/session', access: SESSION, handler: handleSessionInfo },
  { method: 'POST', path: '/api/auth/logout', access: SESSION, handler: handleLogout },
  { method: 'POST', path: '/api/auth/link', access: ACCOUNT_SESSION, sensitive: true, handler: handleLinkProvider },
  { method: 'POST', path: '/api/auth/apikeys', access: ACCOUNT_SESSION, sensitive: true, handler: handleCreateApiKey },
  { method: 'GET', path: '/api/auth/apikeys', access: SESSION, handler: handleListApiKeys },
  { method: 'DELETE', path: /^\/api\/auth\/apikeys\/([^/]+)$/, access: SESSION, handler: (request, env, m) => handleRevokeApiKey(request, env, m[1]) },
  { method: 'PATCH', path: /^\/api\/auth\/apikeys\/([^/]+)$/, access: ACCOUNT_SESSION, sensitive: true, handler: (request, env, m) => handleUpdateApiKey(request, env, m[1]) },
  { method: 'DELETE', path: '/api/auth/account', access: ACCOUNT_SESSION, sensitive: true, handler: handleDeleteAccount },
  // devicebasedauth.org account link (device credentials themselves are handled in src/auth/middleware.js)
  { method: 'GET', path: '/api/auth/dba/link', access: SESSION, handler: handleGetDbaLink },
  { method: 'DELETE', path: '/api/auth/dba/link', access: ACCOUNT_SESSION, handler: handleUnlinkDba },
  { method: 'POST', path: '/api/auth/dba/link/start', access: ACCOUNT_SESSION, sensitive: true, handler: handleStartDbaLink },
  { method: 'POST', path: '/api/auth/dba/link/finish', access: ACCOUNT_SESSION, sensitive: true, handler: handleFinishDbaLink },
  { method: 'GET', path: '/api/auth/dba/credentials', access: SESSION, handler: handleListDbaCredentials },
  // Sign in with devicebasedauth.org, and the account's sign-in methods (done/dba_only_accounts.md)
  { method: 'POST', path: '/api/auth/dba/signin/start', access: PUBLIC, handler: handleStartDbaSignIn },
  { method: 'POST', path: '/api/auth/dba/signin/finish', access: PUBLIC, handler: handleFinishDbaSignIn },
  { method: 'GET', path: '/api/account/sign-in-methods', access: SESSION, handler: handleGetSignInMethods },
  { method: 'PUT', path: '/api/account/sign-in-methods', access: ACCOUNT_SESSION, sensitive: true, handler: handlePutSignInMethods },
  // devicebasedauth.org revocation webhook (signed by DBA's issuer key)
  { method: 'POST', path: '/api/dba/events', access: PUBLIC, handler: handleDbaEvent },
  // B25: an API key or OAuth grant with apps:register may register (only on its app_origins),
  // and an agent browser may too when it presents one (agentScope); apps:read lists.
  { method: 'POST', path: '/api/developers/apps', access: [ACCOUNT_SESSION, 'apps:register'], sensitive: true, agentScope: 'apps:register', handler: handleCreateDeveloperApp },
  { method: 'GET', path: '/api/developers/apps', access: [SESSION, 'apps:read'], handler: handleListDeveloperApps },
  { method: 'GET', path: '/api/developers/origins/warnings', access: SESSION, handler: handleOriginWarnings },
  { method: ['GET', 'PUT'], path: /^\/api\/developers\/apps\/([^/]+)\/run$/, access: ACCOUNT_SESSION, handler: (request, env, m) => handleDeveloperRun(request, env, m[1]) },
  { method: 'POST', path: /^\/api\/admin\/apps\/([^/]+)\/run\/(suspend|restore)$/, access: 'admin:takedown', handler: (request, env, m) => handleAdminRun(request, env, m[1], m[2]) },
  { method: 'GET', path: /^\/api\/developers\/apps\/([^/]+)\/safety$/, access: SESSION, handler: (request, env, m) => handleDeveloperAppSafety(request, env, m[1]) },
  { method: 'POST', path: /^\/api\/developers\/apps\/([^/]+)\/safety$/, access: SESSION, handler: (request, env, m) => handleDeveloperAppSafety(request, env, m[1]) },
  { method: 'PATCH', path: /^\/api\/developers\/apps\/([^/]+)$/, access: ACCOUNT_SESSION, sensitive: true, handler: (request, env, m) => handleUpdateDeveloperApp(request, env, m[1]) },
  { method: 'DELETE', path: /^\/api\/developers\/apps\/([^/]+)$/, access: SESSION, handler: (request, env, m) => handleDeleteDeveloperApp(request, env, m[1]) },
  { method: 'GET', path: '/api/publish/app', access: PUBLIC, handler: handlePublishApp },
  { method: 'POST', path: '/api/publish', access: SESSION, handler: handlePublish },
  { method: 'POST', path: '/oauth/authorize', access: ACCOUNT_SESSION, sensitive: true, handler: handleOAuthAuthorize },
  { method: 'GET', path: '/oauth/authorize', access: PUBLIC, handler: handleGetOAuthAuthorizePage },
  { method: 'GET', path: '/oauth/dpop-nonce', access: PUBLIC, handler: handleDPoPNonce },
  { method: 'POST', path: '/oauth/token', access: PUBLIC, handler: handleOAuthToken },
  { method: 'POST', path: '/oauth/revoke', access: PUBLIC, handler: handleOAuthRevoke },
  { method: 'GET', path: '/api/account/settings', access: SESSION, handler: handleGetAccountSettings },
  // Self-serve export of everything held for the account (docs/account-export.md)
  { method: 'GET', path: '/api/account/export', access: SESSION, handler: handleAccountExport },
  { method: 'PATCH', path: '/api/account/settings', access: SESSION, sensitive: true, handler: handleUpdateAccountSettings },
  { method: 'DELETE', path: '/api/account/authorizations', access: SESSION, handler: handleRevokeAllAuthorizations },
  { method: 'GET', path: '/api/account/authorizations', access: SESSION, handler: handleListAuthorizations },
  { method: 'DELETE', path: /^\/api\/account\/authorizations\/([^/]+)$/, access: SESSION, handler: (request, env, m) => handleRevokeAuthorization(request, env, m[1]) },
  { method: 'PATCH', path: /^\/api\/account\/authorizations\/([^/]+)$/, access: ACCOUNT_SESSION, sensitive: true, handler: (request, env, m) => handleUpdateAuthorization(request, env, m[1]) },

  // Balance and payments
  { method: 'GET', path: '/api/dba/summary', access: ['balance:read', 'account:read'], handler: handleDbaSummary },
  { method: 'GET', path: '/api/balance', access: ['balance:read', 'account:read'], handler: handleGetBalance },
  { method: 'GET', path: '/api/balance/history', access: 'transactions:read', handler: handleGetBalanceHistory },
  // Money is in tally: deposits and donations answer 410 with where to add money (retention-quote.js).
  { method: 'POST', path: '/api/balance/deposit', access: SESSION, sensitive: true, handler: handleMoneyMoved },
  { method: 'POST', path: '/api/balance/dev-deposit', access: SESSION, handler: handleLocalDevDeposit },
  { method: 'POST', path: '/api/payments/calculate', access: PUBLIC, handler: handleCalculateRetention },

  ...CONTENT_ROUTES,
  { method: 'POST', path: /^\/api\/donate\/cid\/([^/]+)$/, access: PUBLIC, handler: handleMoneyMoved },
  { method: 'GET', path: '/api/user/uploads', access: 'uploads:read', handler: handleGetUserUploads },
  { method: 'GET', path: '/api/user/availability', access: 'availability:read', handler: handleGetUserAvailability },
  // Publish-time steps through devicebasedauth.org's model broker (DBA B17 VX10; src/api/publish-steps.js)
  { method: 'GET', path: '/api/steps', access: SESSION, handler: handleGetSteps },
  { method: 'PUT', path: '/api/steps', access: ACCOUNT_SESSION, sensitive: true, handler: handlePutSteps, billable: true },
  { method: 'POST', path: '/api/steps/finish', access: ACCOUNT_SESSION, handler: handleFinishSteps, billable: true },
  { method: 'DELETE', path: '/api/steps', access: SESSION, handler: handleDeleteSteps },
  { method: 'POST', path: /^\/api\/content\/([^/]+)\/steps$/, access: 'content:write', handler: (request, env, m) => handleRunSteps(request, env, m[1]), billable: true },
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/notes$/, access: PUBLIC, handler: (request, env, m) => handleGetNotes(request, env, m[1]) },
  // Import sources through devicebasedauth.org with proxy-asserted provenance (DBA B17 VX12; src/api/imports.js)
  { method: 'GET', path: '/api/imports', access: SESSION, handler: handleGetImports },
  { method: 'PUT', path: /^\/api\/imports\/(github|microsoft|google)$/, access: ACCOUNT_SESSION, sensitive: true, handler: (request, env, m) => handlePutImport(request, env, m[1]), billable: true },
  { method: 'POST', path: /^\/api\/imports\/(github|microsoft|google)\/finish$/, access: ACCOUNT_SESSION, handler: (request, env, m) => handleFinishImport(request, env, m[1]), billable: true },
  { method: 'DELETE', path: /^\/api\/imports\/(github|microsoft|google)$/, access: SESSION, handler: (request, env, m) => handleDeleteImport(request, env, m[1]) },
  { method: 'POST', path: /^\/api\/imports\/(github|microsoft|google)\/run$/, access: 'content:write', handler: (request, env, m) => handleRunImport(request, env, m[1]), billable: true },
  // Publish back: a commit status or deployment, a OneDrive/SharePoint upload, a Drive revision or new file (src/api/publish-back.js)
  { method: 'POST', path: /^\/api\/imports\/(github|microsoft|google)\/publish-back$/, access: 'content:write', handler: (request, env, m) => handlePublishBack(request, env, m[1]), billable: true },
  // Living documents: a template a model rewrites from fresh data under an alias (src/api/living.js)
  { method: 'GET', path: '/api/living', access: SESSION, handler: handleGetLiving },
  { method: 'POST', path: '/api/living', access: ACCOUNT_SESSION, handler: handleCreateLiving, billable: true },
  { method: 'DELETE', path: /^\/api\/living\/([^/]+)$/, access: SESSION, handler: (request, env, m) => handleDeleteLiving(request, env, m[1]) },
  { method: 'POST', path: /^\/api\/living\/([^/]+)\/run$/, access: 'content:write', handler: (request, env, m) => handleRunLiving(request, env, m[1]), billable: true },
  // Import syncs: a devicebasedauth.org event route re-imports into an alias (src/api/import-syncs.js)
  { method: 'GET', path: '/api/imports/syncs', access: SESSION, handler: handleGetSyncs },
  { method: 'POST', path: /^\/api\/imports\/(github|microsoft|google)\/syncs$/, access: ACCOUNT_SESSION, handler: (request, env, m) => handleCreateSync(request, env, m[1]), billable: true },
  { method: 'DELETE', path: /^\/api\/imports\/syncs\/([^/]+)$/, access: SESSION, handler: (request, env, m) => handleDeleteSync(request, env, m[1]) },
  { method: 'POST', path: /^\/api\/imports\/sync\/([^/]+)$/, access: PUBLIC, handler: (request, env, m) => handleSyncEvent(request, env, m[1]) },
  // DBA GH8: leaked keys found by GitHub secret scanning, forwarded by devicebasedauth.org.
  { method: 'POST', path: '/api/dba/leaked-keys', access: PUBLIC, handler: handleLeakedKeys },

  // devicebasedauth.org provenance statements (DBA B17 VX12; src/api/content-provenance.js)
  { method: 'POST', path: /^\/api\/content\/([^/]+)\/provenance$/, access: 'content:write', handler: (request, env, m) => handleAttachProvenance(request, env, m[1]), billable: true },
  { method: 'GET', path: /^\/api\/content\/([^/]+)\/provenance$/, access: PUBLIC, handler: (request, env, m) => handleGetProvenance(request, env, m[1]) },
  { method: 'DELETE', path: /^\/api\/content\/([^/]+)\/provenance\/(prv_[0-9A-Z]{16})$/, access: 'content:write', handler: (request, env, m) => handleDeleteProvenance(request, env, m[1], m[2]) },

  // Disputes (public; signed-in users see contact details)
  { method: 'POST', path: '/api/disputes', access: PUBLIC, handler: handleCreateDispute },
  { method: 'GET', path: '/api/disputes', access: PUBLIC, handler: handleListDisputes },
  { method: 'POST', path: '/api/disputes/appeal', access: PUBLIC, handler: handleReporterAppeal },
  { method: 'POST', path: '/api/disputes/messages', access: PUBLIC, handler: handleReporterMessages },
  { method: 'GET', path: '/api/account/dispute-messages', access: SESSION, handler: handleDisputeNotices },
  { method: 'GET', path: /^\/api\/disputes\/([^/]+)$/, access: PUBLIC, handler: (request, env, m) => handleGetDispute(request, env, m[1], request.user?.userId || null) },

  // Suppliers
  { method: 'POST', path: '/api/suppliers', access: 'suppliers:write', handler: handleCreateSupplier },
  { method: 'GET', path: '/api/suppliers', access: 'suppliers:read', handler: handleListSuppliers },
  { method: 'GET', path: /^\/api\/suppliers\/([^/]+)$/, access: PUBLIC, handler: (request, env, m) => handleGetSupplier(request, env, m[1]) },
  { method: 'DELETE', path: /^\/api\/suppliers\/([^/]+)$/, access: 'suppliers:write', handler: (request, env, m) => handleDeleteSupplier(request, env, m[1]) },
  { method: 'PATCH', path: /^\/api\/suppliers\/([^/]+)$/, access: 'suppliers:write', handler: (request, env, m) => handleUpdateSupplier(request, env, m[1]) },
  { method: 'POST', path: /^\/api\/suppliers\/([^/]+)\/scan$/, access: 'suppliers:write', handler: (request, env, m) => handleRescanSupplier(request, env, m[1]) },

  // Admin
  { method: 'POST', path: '/api/admin/keys', access: ADMIN_SESSION, handler: handleCreateAdminKey },
  { method: 'GET', path: '/api/admin/keys', access: ADMIN_SESSION, handler: handleListAdminKeys },
  { method: 'DELETE', path: /^\/api\/admin\/keys\/([^/]+)$/, access: ADMIN_SESSION, handler: (request, env, m) => handleRevokeAdminKey(request, env, m[1]) },
  { method: 'GET', path: '/api/admin/disputes', access: 'admin:disputes', handler: handleAdminListDisputes },
  { method: 'PATCH', path: /^\/api\/admin\/disputes\/([^/]+)$/, access: 'admin:disputes', handler: (request, env, m) => handleAdminUpdateDispute(request, env, m[1]) },
  { method: 'GET', path: /^\/api\/admin\/disputes\/([^/]+)\/messages$/, access: 'admin:disputes', handler: (request, env, m) => handleAdminDisputeMessages(request, env, m[1]) },
  { method: 'POST', path: /^\/api\/admin\/content\/([^/]+)\/delete$/, access: 'admin:takedown', handler: (request, env, m) => handleAdminDeleteContent(request, env, m[1]) },
  { method: 'GET', path: '/api/admin/repeat-infringers', access: 'admin:disputes', handler: handleGetRepeatInfringers },
  { method: 'GET', path: '/api/admin/actions', access: 'admin:disputes', handler: handleGetAdminActions },
  { method: 'GET', path: '/api/admin/stats', access: 'admin:stats', handler: handleGetStats },
  { method: 'GET', path: '/api/admin/stats/financial', access: 'admin:stats', handler: handleGetFinancialStats },
  { method: 'GET', path: '/api/admin/stats/content', access: 'admin:stats', handler: handleGetContentStats },
  { method: 'GET', path: '/api/admin/stats/users', access: 'admin:stats', handler: handleGetUserStats },
  { method: 'GET', path: '/api/admin/health', access: 'admin:stats', handler: handleGetAdminHealth },
  { method: 'POST', path: '/api/admin/alerts/test', access: 'admin:stats', handler: handleTestAlertWebhook },
  { method: 'GET', path: '/api/admin/alerts', access: 'admin:stats', handler: handleGetAlerts },
  { method: 'POST', path: /^\/api\/admin\/alerts\/([^/]+)\/acknowledge$/, access: 'admin:stats', handler: (request, env, m) => handleAcknowledgeAlert(request, env, m[1]) },
  { method: 'GET', path: '/api/admin/audit-log', access: 'admin:stats', handler: handleGetAuditLog },
  { method: 'GET', path: '/api/admin/export', access: 'admin:export', handler: handleExportData },
  { method: ['GET', 'POST'], path: '/api/admin/cost-safety', access: 'admin:costs', handler: handleCostSafety },
  { method: 'POST', path: '/api/admin/cost-safety/run/refresh', access: 'admin:costs', handler: handleRefreshRunCost },
  { method: 'GET', path: '/api/admin/cost-safety/history', access: 'admin:costs', handler: handleCostSafety },
  { method: 'GET', path: '/api/admin/costs', access: 'admin:costs', handler: handleGetCosts },
  { method: 'GET', path: '/api/admin/costs/by-service', access: 'admin:costs', handler: handleGetCostsByService },
  { method: 'POST', path: '/api/admin/costs/record', access: 'admin:costs', handler: handleRecordCost },
  { method: 'GET', path: '/api/admin/profitability', access: 'admin:costs', handler: handleGetProfitability },
  { method: 'GET', path: '/api/admin/backups', access: 'admin:backups', handler: handleGetBackupStatus },
  { method: 'POST', path: '/api/admin/backups/run', access: 'admin:backups', handler: handleRunBackup },
  { method: 'GET', path: '/api/admin/backups/file', access: 'admin:backups', handler: handleGetBackupFile },
  { method: 'GET', path: /^\/api\/admin\/backups\/([^/]+)\/files$/, access: 'admin:backups', handler: (request, env, m) => handleListBackupFiles(request, env, m[1]) },
  { method: 'POST', path: '/api/admin/restore', access: 'admin:restore', handler: handleRestoreObject },
  { method: 'POST', path: '/api/admin/accounts/move', access: 'admin:accounts', handler: handleMoveAccount },

  // Public deletion records (transparency)
  { method: 'GET', path: '/api/public/deletions/stats', access: PUBLIC, handler: handleGetDeletionStats },
  { method: 'GET', path: /^\/api\/public\/deletions\/([^/]+)$/, access: PUBLIC, handler: (request, env, m) => handleGetDeletion(request, env, m[1]) },
  { method: 'GET', path: '/api/public/deletions', access: PUBLIC, handler: handleListDeletions }
];

/**
 * The declared API routes, for tests that check every route's access.
 */
export function apiRoutes() {
  return API_ROUTES;
}

function matchRoute(route, method, pathname) {
  const methods = Array.isArray(route.method) ? route.method : [route.method];
  if (!methods.includes(method)) return null;
  if (typeof route.path === 'string') return route.path === pathname ? [pathname] : null;
  return pathname.match(route.path);
}

/**
 * Run one API route in-process for an MCP tool, as the caller already verified on `outer`: the
 * route's own access (and any online DBA check) applies, so a tool can do no more than the API.
 */
async function invokeRoute(outer, env, method, path, { body, headers } = {}) {
  const url = new URL(path, outer.url);
  const route = API_ROUTES.find(candidate => candidate.path !== MCP_PATH && matchRoute(candidate, method, url.pathname));
  if (!route) return Response.json({ error: 'Not Found' }, { status: 404 });
  const match = matchRoute(route, method, url.pathname);
  const request = new Request(url, { method, headers, body });
  shareAuthentication(request, outer.auth);
  const online = await authorizeDbaOnline(outer, env, outer.auth, route.access);
  if (online) return online;
  const denied = checkAccess(outer.auth, route.access, () => requireAuth(outer.auth));
  if (denied) return denied;
  request.auth = outer.auth;
  request.waitUntil = outer.waitUntil;
  if (route.access !== PUBLIC || isSessionAuth(outer.auth)) request.user = outer.auth.user;
  return withConventions(await route.handler(request, env, match), route.billable);
}

/**
 * Handle API routes: find the declared route, enforce its access, then run it
 */
export async function handleApiRoutes(url, request, env, ctx) {
  for (const route of API_ROUTES) {
    const match = matchRoute(route, request.method, url.pathname);
    if (!match) continue;

    // Sensitive routes stay with the person, never an agent browser (src/auth/agent-traffic.js),
    // unless the route names a scope an agent's own delegated credential may use (B25 D5).
    const agentRefusal = refuseAgent(route, request, url.pathname);
    if (agentRefusal && !route.agentScope) return agentRefusal;

    const authResult = await authenticate(request, env);
    if (agentRefusal && (isSessionAuth(authResult) || !hasScope(authResult, route.agentScope))) return agentRefusal;
    // A devicebasedauth.org grant may allow this route's scope only online (src/auth/dba-auth.js)
    const online = await authorizeDbaOnline(request, env, authResult, route.access);
    if (online) return online;
    const denied = checkAccess(authResult, route.access, () => requireAuth(authResult));
    if (denied) return route.path === MCP_PATH ? withMcpChallenge(denied, env, request) : denied;

    // Handlers read the caller from request.user. On public routes only the account's
    // own session counts, so keys and app tokens never act as the user there.
    request.auth = authResult;
    // Work that may finish after the answer (automatic publish steps after an upload).
    request.waitUntil = promise => (ctx?.waitUntil ? ctx.waitUntil(promise) : promise.catch(() => {}));
    if (authResult.authenticated && (route.access !== PUBLIC || isSessionAuth(authResult))) {
      request.user = authResult.user;
    }
    return withConventions(await route.handler(request, env, match), route.billable);
  }

  return new Response(
    JSON.stringify({
      error: 'Not Found',
      message: 'API endpoint not found'
    }),
    {
      status: 404,
      headers: { 'content-type': 'application/json' }
    }
  );
}
