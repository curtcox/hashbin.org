/**
 * Monthly spending by a delegated credential (an API key, an OAuth grant or a
 * devicebasedauth.org credential).
 *
 * A credential's caveats may set monthly_spend_limit_cents. Every balance debit and
 * download lease made with the credential counts against it: uploads, extensions,
 * rate-limit purchases and funded downloads alike. Usage resets monthly.
 */

/**
 * Move a grant's spending fields from the original dollar amounts to cents caveats.
 * Returns true when the grant changed.
 */
export function migrateGrantSpending(grant) {
  let changed = false;
  if (grant.spending_limit !== undefined) {
    if (grant.spending_limit !== null && grant.caveats?.monthly_spend_limit_cents === undefined) {
      grant.caveats = { ...(grant.caveats || {}), monthly_spend_limit_cents: Math.round(grant.spending_limit * 100) };
    }
    delete grant.spending_limit;
    changed = true;
  }
  if (grant.spending_used !== undefined) {
    grant.spend_used_cents = (grant.spend_used_cents || 0) + grant.spending_used * 100;
    delete grant.spending_used;
    changed = true;
  }
  if (grant.spending_reset !== undefined) {
    grant.spend_reset = grant.spend_reset || grant.spending_reset;
    delete grant.spending_reset;
    changed = true;
  }
  return changed;
}

// Bound profile size without ever forgetting a live monthly spend counter
const MAX_DBA_CREDENTIALS = 100;

/**
 * The spending record of a devicebasedauth.org credential. The credential itself lives at
 * DBA, so its scopes and caveats arrive with the spender (from the verified credential) and
 * are kept on the record; the record holds the month's usage. It exists only while the
 * profile is linked to the credential's DBA account, so unlinking stops it spending.
 */
function findDbaSpender(profile, spender, now) {
  const account = profile.dba_link?.account;
  if (!account || (spender.account !== undefined && spender.account !== account)) return null;
  const records = profile.dba_credentials ||= [];
  let record = records.find(entry => entry.credential_id === spender.id && entry.account === account);
  // A spender stored for later (auto-renewals: storedSpender) carries no scopes; one from
  // this request's verified credential does.
  const fresh = Array.isArray(spender.scopes);
  // Revoked (seen by dba-spend-check.js), or past the expiry of the version last presented
  if (!fresh && record && (record.revoked_at || (Number.isSafeInteger(record.exp) && record.exp * 1000 <= now.getTime()))) return null;
  if (!record && !fresh) return null;
  if (!record) {
    if (records.length >= MAX_DBA_CREDENTIALS) {
      // Evicting a current-month spender would let the same credential return with a fresh
      // allowance. Retire only counters that have reset or never incurred any spending.
      const reusable = records.findIndex(entry => !(entry.spend_used_cents > 0 && Date.parse(entry.spend_reset) > now.getTime()));
      if (reusable < 0) return null;
      records.splice(reusable, 1);
    }
    record = { credential_id: spender.id, account, last_used_at: now.toISOString() };
    records.push(record);
  }
  if (fresh) {
    record.scopes = spender.scopes;
    record.caveats = spender.caveats || {};
    record.last_used_at = now.toISOString();
    if (spender.status) record.status = { uri: spender.status.uri, idx: spender.status.idx };
    if (Number.isSafeInteger(spender.exp)) record.exp = spender.exp;
    delete record.revoked_at;
  }
  return record;
}

/**
 * The form of a spender to keep for later charges (auto-renewals). A DBA credential is then
 * identified only: its scopes, caveats, status and expiry are read from the profile's record
 * at charge time, not from a copy that would go stale.
 */
export function storedSpender(spender) {
  if (!spender) return null;
  return spender.kind === 'dba' ? { kind: 'dba', id: spender.id, account: spender.account } : spender;
}

/**
 * The live credential record a spender refers to, or null when it is missing,
 * revoked or expired. spender: { kind: 'key' | 'oauth', id }, or
 * { kind: 'dba', id, account, scopes, caveats } for a devicebasedauth.org credential.
 */
export function findSpender(profile, spender, now = new Date()) {
  if (spender?.kind === 'dba' && typeof spender.id === 'string') return findDbaSpender(profile, spender, now);
  if (spender?.kind === 'key') {
    const key = (profile.api_keys || []).find(entry => entry.key_id === spender.id);
    return key && !key.revoked_at && new Date(key.expires_at) > now ? key : null;
  }
  if (spender?.kind === 'oauth') {
    const grant = (profile.oauth_grants || []).find(entry => entry.grant_id === spender.id);
    if (!grant || grant.revoked_at) return null;
    migrateGrantSpending(grant);
    return grant.caveats?.expires_at && new Date(grant.caveats.expires_at) <= now ? null : grant;
  }
  return null;
}

/**
 * Start a new month of usage when the last one has ended.
 */
export function rollSpend(credential, now, nextReset) {
  if (!credential.spend_reset || new Date(credential.spend_reset) <= now) {
    credential.spend_used_cents = 0;
    credential.spend_reset = nextReset;
  }
}

/**
 * Cents the credential may still spend this month (Infinity without a limit).
 */
export function spendRoomCents(credential) {
  const limit = credential.caveats?.monthly_spend_limit_cents;
  return limit === undefined || limit === null ? Infinity : Math.max(0, limit - (credential.spend_used_cents || 0));
}

export function recordSpend(credential, cents) {
  credential.spend_used_cents = Math.max(0, (credential.spend_used_cents || 0) + cents);
}
