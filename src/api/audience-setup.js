import { DBA_AUDIENCE } from '../auth/dba.js';

/**
 * The actions a devicebasedauth.org credential can be granted here, as DBA's approval pages show them.
 * DBA's own copy (src/services/first-party.js there) must match; its production check compares them.
 */
export const DBA_CATALOG = {
  'session': 'Sign in to hashbin.org.',
  'account': 'Do what otherwise needs your own sign-in, such as making API keys, approving apps, or deleting the account. You approve each use.',
  'circle:read': 'Read one exact HashBin circle attachment and its announced release timing, without publishing or circle-edit powers.',
  'circle:check': 'Update one exact HashBin attachment from its original DBA status. This cannot request release or skip its wait.',
  'circle:manage': 'Attach your HashBin account to one exact DBA circle. This does not grant publishing or circle-edit powers.',
  'aliases:read': 'Read your personal aliases and owned global aliases.',
  'aliases:write': 'Change alias values and renewal settings; delete personal aliases.',
  'aliases:share': 'Invite other accounts to read and change your personal aliases, remove them, and join aliases shared with you.',
  'aliases:purchase': 'Buy and renew aliases and make or withdraw offers, paid from your hashbin balance.',
  'aliases:sell': 'List global aliases for sale and accept or decline offers.',
  'content:write': 'Publish content, paid from your hashbin balance.',
  'content:extend': 'Extend how long content is kept, paid from your hashbin balance.',
  'content:delete': 'Delete content you uploaded.',
  'uploads:read': 'List the content you uploaded.',
  'availability:read': 'Read how often files you paid for were served or rate limited.',
  'balance:read': 'Read your hashbin balance.',
  'account:read': 'Read your hashbin account summary and balance (the cross-site name for balance:read).',
  'transactions:read': 'Read your hashbin balance history.',
  'ratelimit:purchase': 'Buy download allowances, paid from your hashbin balance.',
  'downloads:spend': 'Pay for downloads from your hashbin balance, within your caps.',
  'suppliers:read': 'List your alternate suppliers.',
  'suppliers:write': 'Register, change and remove alternate suppliers.',
  'apps:read': 'List the apps (OAuth clients) you registered.',
  'apps:register': 'Register new apps (OAuth clients) that send people back only to the websites named with it (resources: exact origins such as "https://you.example"). It cannot change or delete an app.'
};

/**
 * Actions DBA must have a person approve at each use (its spec/evaluation.md §3.8). hashbin:account
 * counts here only when one did (../auth/dba-auth.js), so DBA refuses a grant that forgot to ask.
 */
const GATED_ACTIONS = { 'account': { require: true, fail_open: false } };

/**
 * GET /.well-known/dba-audience.json: this site's audience, so its owner registers or updates it at
 * devicebasedauth.org by entering the domain (DBA spec/audience-setup.md). DBA_AUDIENCE_ACCOUNTS
 * (comma-separated DBA account ids, not a secret) names who may register it. Credentials are only
 * accepted for hashbin.org, so no other public host, such as staging or www, offers itself.
 */
export function handleAudienceSetup(request, env) {
  const url = new URL(request.url);
  if (url.origin !== env.DBA_DOMAIN_PROOF_ORIGIN || (env.ENVIRONMENT !== 'local' && url.hostname !== DBA_AUDIENCE)) {
    return Response.json({ code: 'not_found', error: 'No devicebasedauth.org audience on this origin' }, { status: 404 });
  }
  const at = (path) => new URL(path, url.origin).href;
  return Response.json({
    format: 'dba-audience/1',
    hostname: url.host,
    accounts: (env.DBA_AUDIENCE_ACCOUNTS ?? '').split(',').map(id => id.trim()).filter(Boolean),
    link_url: at('/account#dba'),
    audience: {
      namespace: 'hashbin',
      description: 'HashBin: pay-to-publish content addressed by 256t hashes.',
      catalog: Object.entries(DBA_CATALOG).map(([action, description]) => ({ action: `hashbin:${action}`, description, ...(GATED_ACTIONS[action] ? { gates: GATED_ACTIONS[action] } : {}) })),
      redirect_uris: [at('/auth/dba/callback'), at('/oauth/dba/callback')],
      revocation_webhook: at('/api/dba/events')
    }
  }, { headers: { 'Cache-Control': 'no-store' } });
}
