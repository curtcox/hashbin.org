/**
 * Every request UserProfile answers (sent by ./clients/user-profile.js), as ./router.js routes.
 */
import { consentedTypes, recordConsent, stageAliasExpiring } from '../services/site-event-producer.js';
import { handleCircleBinding } from './circle-binding.js';
import { handleDownloadBudget } from './download-budget.js';
import { handlePersonalAliases } from './personal-aliases.js';
import { ANY, withBody } from './router.js';
import { handleSharedAliases } from './shared-aliases.js';
import { handleUploadOperations } from './upload-operations.js';
import { handleUploadSlots } from './upload-slots.js';
import { ALIAS_LIFECYCLE_ROUTES } from './user-profile-alias-lifecycle.js';
import { DBA_ROUTES } from './user-profile-dba.js';
import { handleDisputeNotices } from './user-profile-disputes.js';
import { exportProfile } from './user-profile-export.js';
import { SIGN_IN_ROUTES } from './user-profile-sign-in.js';

const API_KEY = /^\/apikeys\/([^/]+)$/;
const ADMIN_KEY = /^\/admin-keys\/([^/]+)$/;
const OAUTH_GRANT = /^\/oauth\/grants\/([^/]+)$/;

/** A route another function takes from here, with its own paths and methods. */
const routedBy = handler => (user, { request }) => handler(user, request);
const subroute = method => (user, { request, url }) => user[method](url.pathname, request.method, request);

async function getExport(user) {
  const exported = await exportProfile(user.state.storage);
  return exported ? Response.json(exported) : Response.json({ error: 'Profile not found' }, { status: 404 });
}

async function expireAlias(user, { name, paid_through: paidThrough }) {
  return Response.json({ staged: !!await stageAliasExpiring(user, { name, paid_through: paidThrough }) });
}

export const USER_PROFILE_ROUTES = [
  [ANY, /^\/circle(\/|$)/, routedBy(handleCircleBinding)],
  ['POST', /^\/upload-operations\//, routedBy(handleUploadOperations)],
  ['POST', /^\/upload-slots/, routedBy(handleUploadSlots)],
  [ANY, /^\/dispute-messages(\/|$)/, routedBy(handleDisputeNotices)],
  ['POST', /^\/aliases\/shared\//, routedBy(handleSharedAliases)],
  ...ALIAS_LIFECYCLE_ROUTES,
  [ANY, /^\/aliases(\/|$)/, routedBy(handlePersonalAliases)],
  [ANY, /^\/download\//, routedBy(handleDownloadBudget)],
  ['POST', '/site-events/consent', withBody(async (user, data) => Response.json(await recordConsent(user, data)))],
  ['GET', '/site-events/consent', async user => Response.json({ types: await consentedTypes(user) })],
  ['POST', '/site-events/alias-expiring', withBody(expireAlias)],
  ...DBA_ROUTES,
  ...SIGN_IN_ROUTES,
  [ANY, /^\/steps\//, subroute('handleSteps')],
  [ANY, /^\/provenance\//, subroute('handleProvenance')],
  [ANY, /^\/imports\//, subroute('handleImports')],

  ['GET', '/profile', user => user.getProfile()],
  ['POST', '/profile', withBody((user, data) => user.createProfile(data))],
  ['PUT', '/profile', withBody((user, data) => user.updateProfile(data))],
  ['DELETE', '/profile', user => user.deleteProfile()],
  ['GET', '/export', getExport],
  ['GET', '/settings', user => user.getSettings()],
  ['PATCH', '/settings', withBody((user, data) => user.updateSettings(data))],
  ['POST', '/suppliers/add', withBody((user, data) => user.addSupplier(data))],
  ['POST', '/suppliers/remove', withBody((user, data) => user.removeSupplier(data))],

  ['POST', '/uploads', withBody((user, data) => user.addUpload(data))],
  ['GET', '/uploads', (user, { url }) => user.getUploads(url)],
  ['POST', '/inline-upload', user => user.countInlineUpload()],

  ['GET', '/balance', user => user.getBalance()],
  ['POST', '/balance/deposit', withBody((user, data) => user.depositBalance(data))],
  ['POST', '/balance/debit', withBody((user, data) => user.debitBalance(data))],
  ['POST', '/balance/receipt', withBody((user, data) => user.getBalanceReceipt(data))],
  ['POST', '/balance/ack', withBody((user, data) => user.ackBalanceReceipt(data))],
  ['POST', '/balance/dev-fund', withBody((user, data) =>
    user.env.ENVIRONMENT === 'local' ? user.devFundBalance(data) : new Response('Not Found', { status: 404 }))],

  ['POST', '/apikeys', withBody((user, data) => user.createApiKey(data))],
  ['GET', '/apikeys', user => user.listApiKeys()],
  ['GET', API_KEY, (user, { params }) => user.getApiKey(params[0])],
  ['DELETE', API_KEY, (user, { params }) => user.revokeApiKey(params[0])],
  ['POST', /^\/apikeys\/([^/]+)\/use$/, (user, { params }) => user.updateLastUsed(params[0])],
  ['PATCH', /^\/apikeys\/([^/]+)\/update$/, (user, { params, request }) => user.updateApiKey(params[0], request)],
  ['POST', '/admin-keys', withBody((user, data) => user.createAdminKey(data))],
  ['GET', '/admin-keys', user => user.listAdminKeys()],
  ['GET', ADMIN_KEY, (user, { params }) => user.getAdminKey(params[0])],
  ['DELETE', ADMIN_KEY, (user, { params }) => user.revokeAdminKey(params[0])],
  ['POST', /^\/admin-keys\/([^/]+)\/use$/, (user, { params }) => user.recordAdminKeyUse(params[0])],
  ['POST', '/leaked-key', withBody((user, data) => user.leakedKey(data))],

  ['GET', '/oauth/grants', user => user.listOAuthGrants()],
  ['POST', '/oauth/grants', withBody((user, data) => user.createOAuthGrant(data))],
  ['DELETE', '/oauth/grants', user => user.revokeAllOAuthGrants()],
  ['GET', OAUTH_GRANT, (user, { params }) => user.getOAuthGrant(params[0])],
  ['PATCH', OAUTH_GRANT, withBody((user, data, { params }) => user.narrowOAuthGrant(params[0], data))],
  // A grant ID revokes that grant; an app ID revokes every grant the app holds
  ['DELETE', OAUTH_GRANT, (user, { params: [id] }) => id.startsWith('grant_') ? user.revokeOAuthGrantById(id) : user.revokeOAuthGrantByApp(id)],
  ['POST', /^\/oauth\/grants-by-id\/([^/]+)$/, (user, { params }) => user.revokeOAuthGrantById(params[0])],
  ['POST', /^\/oauth\/activity\/([^/]+)$/, (user, { params }) => user.useOAuthGrant(params[0])],
  ['POST', '/oauth/codes/redeem', withBody((user, data) => user.redeemOAuthCode(data))],
  ['POST', '/oauth/refresh-tokens', withBody((user, data) => user.storeOAuthRefreshToken(data))],
  ['POST', '/oauth/refresh-tokens/rotate', withBody((user, data) => user.rotateOAuthRefreshToken(data))],
  ['POST', '/oauth/refresh-tokens/revoke', withBody((user, data) => user.revokeOAuthRefreshToken(data))],
];
