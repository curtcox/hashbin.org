import { withTally } from './fake-tally.js';
import { vi } from 'vitest';
import { UserProfile } from '../src/durable-objects/user-profile.js';
import { AliasRecord } from '../src/durable-objects/alias-record.js';
import { PaymentRecord } from '../src/durable-objects/payment-record.js';
import { PlatformStats } from '../src/durable-objects/platform-stats.js';
import { DisputeRecord } from '../src/durable-objects/dispute-record.js';
import { DisputeIndex } from '../src/durable-objects/dispute-index.js';
import { AlertStore } from '../src/durable-objects/alert-store.js';

export function memoryState(initial = {}) {
  const values = new Map(Object.entries(structuredClone(initial)));
  let alarm = null;
  const storage = {
    get: async key => Array.isArray(key)
      ? new Map(key.filter(k => values.has(k)).map(k => [k, structuredClone(values.get(k))]))
      : structuredClone(values.get(key)),
    put: async (key, value) => {
      const entries = typeof key === 'string' ? [[key, value]] : Object.entries(key);
      if (entries.length > 128) throw new Error('Too many keys');
      for (const [k, v] of entries) {
        if (new TextEncoder().encode(JSON.stringify(v)).length > 128 * 1024) throw new Error('Value exceeds SQLite DO limit');
        values.set(k, structuredClone(v));
      }
    },
    list: async ({ prefix = '', limit = Infinity, start, end, startAfter, reverse = false } = {}) => new Map([...values].filter(([key]) => key.startsWith(prefix) && (!start || key >= start) && (!end || key < end) && (!startAfter || key > startAfter)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0) * (reverse ? -1 : 1)).slice(0, limit).map(([k, v]) => [k, structuredClone(v)])),
    delete: async keys => { for (const key of Array.isArray(keys) ? keys : [keys]) values.delete(key); },
    deleteAll: vi.fn(async () => values.clear()),
    getAlarm: async () => alarm,
    setAlarm: vi.fn(async at => { alarm = Number(at); }),
    transaction: async fn => {
      const previous = structuredClone(values);
      try { return await fn(storage); }
      catch (cause) { values.clear(); for (const [k, v] of previous) values.set(k, v); throw cause; }
    }
  };
  return { storage, values, blockConcurrencyWhile: async fn => fn() };
}

export function aliasFixture({ tally: shared } = {}) {
  // Restored objects talk to the same tally as before: it is not part of hashbin's backups.
  const env = { ENVIRONMENT: 'local', ...(shared ? { TALLY: shared, TALLY_KEY: 'tly_hashbin_test' } : {}) };
  const tally = withTally(env);
  function namespace(Class, initial = () => ({})) {
    const objects = new Map();
    const get = name => {
      if (!objects.has(name)) {
        const state = memoryState(initial(name)), object = new Class(state, env);
        objects.set(name, { state, object, fetch: vi.fn(request => object.fetch(request)) });
      }
      return objects.get(name);
    };
    return { idFromName: name => name, get, objects };
  }
  env.USER_PROFILES = namespace(UserProfile, user_id => ({ profile: { user_id, balance_cents: 10000,
    api_keys: [], oauth_grants: [], total_spent_cents: 0, total_deposited_cents: 10000 } }));
  env.PAYMENT_RECORDS = namespace(PaymentRecord);
  env.PLATFORM_STATS = namespace(PlatformStats);
  env.ALIAS_RECORDS = namespace(AliasRecord);
  env.DISPUTE_RECORD = namespace(DisputeRecord);
  env.DISPUTE_INDEX = namespace(DisputeIndex);
  env.ALERT_STORE = namespace(AlertStore);
  const personal = (user, path = '', body, method = body ? 'POST' : 'GET') => env.USER_PROFILES.get(user).fetch(
    new Request(`https://internal/aliases${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }));
  const global = (name, action, body = {}, user_id = 'seller') => env.ALIAS_RECORDS.get(`alias:${name}`).fetch(
    new Request(`https://internal/${action}`, { method: 'POST', body: JSON.stringify({ name, user_id, ...body }) }));
  // A user's money in cents: their hashbin allowance (less unsettled use) plus what tally's service
  // credits returned to their tally balance (held offers and sale proceeds come back that way).
  const balance = async user => (await (await env.USER_PROFILES.get(user).fetch(new Request('https://internal/balance'))).json()).balance_cents +
    Math.floor(tally.balance(await account(user)) / 10000);
  // A moved-away profile owns nothing: its account's money is the new user's.
  const account = async user => {
    const profile = await env.USER_PROFILES.get(user).state.storage.get('profile');
    if (profile?.migrated_to) return null;
    return profile?.dba_link?.account ?? profile?.local_tally_account ?? `local_${user}`;
  };
  return { env, tally, personal, global, balance };
}
