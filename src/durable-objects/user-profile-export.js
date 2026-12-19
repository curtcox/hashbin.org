// Account export (PRINCIPLES.md §3.1.1): everything the user's profile Durable Object holds about
// them, in the documented `hashbin-account-export/1` format (docs/account-export.md). Money and
// its history live in tally, so balances are a pointer to the tally statement, as in cronly.
// Every stored record is included, so a new field is exported without touching this file; only
// credential secrets and single-use protocol state are withheld.

export const EXPORT_FORMAT = 'hashbin-account-export/1';
export const REDACTED = '[redacted]';

// Field names whose values are credential material: hashes of keys and tokens, OIDC verifiers,
// sealed (encrypted) import credentials and poll tokens.
const SECRET_FIELD = /(^|_)(hash|secret|verifier|nonce|password|private_key|private_jwk|sealed|token)$/i;
// Hash-named fields that are public identifiers of the user's own content, not secrets.
const PUBLIC_FIELDS = new Set(['content_hash']);

// Storage records that are single-use protocol state or internal counters, not user data; keys
// starting with __ are internal bookkeeping (backup registration).
const WITHHELD_KEYS = new Set(['dba-oidc-state', 'inline-upload-window']);
// Profile fields that only hold spent one-time codes.
const WITHHELD_PROFILE_FIELDS = new Set(['oauth_used_codes']);

/** A shared alias names other people's accounts by ID, which is theirs to share, not this user's. */
function withoutOtherAccounts({ owner: _owner, ...alias }) {
  return { ...alias,
    ...(alias.members ? { members: alias.members.map(({ user_id: _id, ...member }) => member) } : {}),
    ...(alias.invites ? { invites: alias.invites.map(({ used_by: usedBy, ...invite }) => ({ ...invite, used: Boolean(usedBy) })) } : {}) };
}

/** A copy of value with every secret field replaced by REDACTED. */
export function redactSecrets(value) {
  if (Array.isArray(value)) return value.map(redactSecrets);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, field]) =>
    [key, SECRET_FIELD.test(key) && !PUBLIC_FIELDS.has(key) && field != null ? REDACTED : redactSecrets(field)]));
}

/**
 * Build the export from the Durable Object's storage.
 * @param {DurableObjectStorage} storage
 * @returns {Promise<object|null>} null when there is no profile
 */
export async function exportProfile(storage) {
  const profile = await storage.get('profile');
  if (!profile) return null;
  const visible = Object.fromEntries(Object.entries(profile).filter(([key]) => !WITHHELD_PROFILE_FIELDS.has(key)));
  const records = {};
  for (const [key, value] of await storage.list()) {
    if (key === 'profile' || key.startsWith('__') || WITHHELD_KEYS.has(key)) continue;
    records[key] = redactSecrets(key.startsWith('personal-alias:') || key.startsWith('joined-alias:') ? withoutOtherAccounts(value) : value);
  }
  return {
    format: EXPORT_FORMAT,
    exported_at: new Date().toISOString(),
    account: { id: profile.user_id, created_at: profile.created_at || null, deleted_at: profile.deleted_at || null },
    profile: redactSecrets(visible),
    records,
    // Deposits, charges and the balance are the user's tally statement.
    ledger: { statement: 'tally', history: '/api/balance/history' },
  };
}
