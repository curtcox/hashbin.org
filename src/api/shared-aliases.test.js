import { beforeEach, expect, it } from 'vitest';
import { aliasFixture } from '../../test-utils/alias-fixture.js';
import { generate256tHash } from '../utils/hash256t.js';
import { COST_POLICY } from '../utils/cost-policy.js';
import { exportProfile } from '../durable-objects/user-profile-export.js';
import { closeAccountAliases } from '../services/alias-lifecycle.js';
import { moveAccount } from '../services/account-move.js';
import { INVITE_TRIES, normalizeInviteCode, openInvite } from '../utils/alias-invites.js';
import { handleUserAliases } from './aliases.js';
import { handleGetSharedAlias, handleInviteToAlias, handleJoinAlias, handleRemoveAliasMember } from './shared-aliases.js';

let f, one, two, three;
const cidOf = text => generate256tHash(new TextEncoder().encode(text));
beforeEach(async () => {
  f = aliasFixture(); f.env.OAUTH_SIGNING_KEY = 'test-signing-key-for-invitations';
  [one, two, three] = await Promise.all(['one', 'two', 'three'].map(cidOf));
});

async function send(handler, user, method, path, data, caveats) {
  const request = new Request(`https://hashbin.org/api/user/aliases${path}`, { method, ...(data ? { body: JSON.stringify(data) } : {}) });
  request.auth = { authenticated: true, user: { userId: user, session: true, scopes: ['aliases:read', 'aliases:write', 'aliases:share', 'aliases:purchase'], ...(caveats ? { caveats } : {}) } };
  request.user = request.auth.user;
  const parts = path.split('/');
  const response = await handler(request, f.env, ['', parts[2], parts[4]]);
  return { status: response.status, ...await response.json() };
}
const create = (user = 'ann', name = 'groceries', cid = one) => send(handleUserAliases, user, 'POST', '/personal', { name, cid, months: 1 });
const read = (user, name = 'groceries', caveats) => send(handleGetSharedAlias, user, 'GET', `/personal/${name}`, null, caveats);
const point = (user, cid, expected, name = 'groceries', caveats) => send(handleUserAliases, user, 'PUT', `/personal/${name}`, { cid, ...(expected ? { expected_cid: expected } : {}) }, caveats);
const invite = (user = 'ann', name = 'groceries') => send(handleInviteToAlias, user, 'POST', `/personal/${name}/invites`);
const join = (user, invitation, more = {}) => send(handleJoinAlias, user, 'POST', '/joined', { invite: invitation.invite, code: invitation.code, label: 'Ben', ...more });
const share = async (user = 'ben', more) => { await create(); return join(user, await invite(), more); };

it('refuses to replace a version the caller has not seen, and says what is there now', async () => {
  await create();
  expect(await point('ann', two, one)).toMatchObject({ status: 200, alias: { cid: two } });
  const refused = await point('ann', three, one);
  expect(refused).toMatchObject({ status: 409, error: 'alias_changed', current: { cid: two, changed_by: { you: true, label: null } } });
  expect((await read('ann')).alias).toMatchObject({ cid: two, role: 'owner', shared: false, members: [], open_invites: 0, history: [{ cid: one }] });
  // Without expected_cid the change is made as before, and the version it replaced is kept.
  expect((await point('ann', three)).status).toBe(200);
  expect((await read('ann')).alias.history.map(entry => entry.cid)).toEqual([two, one]);
});

it('answers a repeated save that already took effect without counting it again', async () => {
  await create(); await point('ann', two, one);
  const { changes_left: before } = await send(handleUserAliases, 'ann', 'GET', '');
  expect((await point('ann', two, one)).status).toBe(200);
  expect((await send(handleUserAliases, 'ann', 'GET', '')).changes_left).toBe(before);
});

it('lets an invited account read and change the one name, checked against the same version', async () => {
  expect(await share()).toMatchObject({ status: 201, alias: { name: 'groceries', cid: one, role: 'member', shared: true } });
  expect(await point('ben', two, one)).toMatchObject({ status: 200, alias: { cid: two, changed_by: { you: true, label: 'Ben' } } });
  expect(await point('ann', three, one)).toMatchObject({ status: 409, current: { cid: two, changed_by: { you: false, label: 'Ben' } } });
  expect((await point('ann', three, two)).status).toBe(200);
  const seen = await read('ben');
  expect(seen.alias).toMatchObject({ cid: three, changed_by: { you: false, label: null }, history: [{ cid: two, by: { you: true, label: 'Ben' } }, { cid: one }] });
  expect(seen.alias.members).toBeUndefined();
  expect((await read('ann')).alias.members).toMatchObject([{ label: 'Ben' }]);
  expect((await send(handleUserAliases, 'ben', 'GET', '')).joined).toMatchObject([{ name: 'groceries', label: 'Ben' }]);
  // Nobody else's names change or appear.
  expect((await read('cat')).status).toBe(404);
  expect((await point('cat', two)).status).toBe(404);
});

it('lets only one of two simultaneous saves through', async () => {
  await share();
  const results = await Promise.all([point('ann', two, one), point('ben', three, one)]);
  expect(results.map(result => result.status).sort()).toEqual([200, 409]);
});

it('never shows account IDs, code hashes or invitations', async () => {
  await create(); const invitation = await invite(); await join('ben-account', invitation); await invite(); await point('ben-account', two, one);
  const shown = JSON.stringify([await read('ann-account'), await read('ann'), await read('ben-account'), await send(handleUserAliases, 'ann', 'GET', ''), await send(handleUserAliases, 'ben-account', 'GET', ''), await point('ann', three), await point('ann', one, two)]);
  expect(shown).not.toMatch(/ben-account|"ann"|code_hash|user_id|used_by|owner_name/);
  expect(invitation.invite).not.toContain('ann');
  const exported = JSON.stringify([await exportProfile(f.env.USER_PROFILES.get('ann').state.storage)]);
  expect(exported).toContain('"label":"Ben"');
  expect(exported).not.toContain('ben-account');
  const other = await exportProfile(f.env.USER_PROFILES.get('ben-account').state.storage);
  expect(other.records['joined-alias:groceries']).toMatchObject({ name: 'groceries', label: 'Ben' });
  expect(other.records['joined-alias:groceries'].owner).toBeUndefined();
});

it('needs both halves of an invitation, once, and allows few guesses', async () => {
  await create(); const invitation = await invite();
  expect(invitation.code).toMatch(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/);
  expect(normalizeInviteCode(` ${invitation.code.toLowerCase()} `)).toBe(invitation.code.replace('-', ''));
  expect(await join('ben', { ...invitation, invite: invitation.invite.slice(0, -2) + 'AA' })).toMatchObject({ status: 404, error: 'invite_not_found' });
  expect(await join('ben', { ...invitation, code: '' })).toMatchObject({ status: 403, error: 'wrong_code', tries_left: INVITE_TRIES - 1 });
  expect((await join('ben', invitation, { label: ' ' })).error).toBe('invalid_label');
  expect((await join('ben', invitation)).status).toBe(201);
  // A lost answer may be retried by the same account; nobody else can reuse it.
  expect((await join('ben', invitation)).status).toBe(201);
  expect((await join('cat', invitation)).error).toBe('invite_not_found');
  const guessed = await invite();
  for (let i = 0; i < INVITE_TRIES; i++) expect((await join('cat', { ...guessed, code: '00000-00000' })).error).toBe('wrong_code');
  expect((await join('cat', guessed)).error).toBe('invite_not_found');
  expect((await join('ann', await invite())).error).toBe('own_alias');
});

it('lets a person with their own groceries join under another name', async () => {
  await create(); await create('ben'); const invitation = await invite();
  expect(await join('ben', invitation)).toMatchObject({ status: 409, error: 'name_taken' });
  expect(await join('ben', invitation, { name: 'family-groceries' })).toMatchObject({ status: 201, alias: { name: 'family-groceries' } });
  expect((await point('ben', two, one, 'family-groceries')).status).toBe(200);
  expect((await read('ann')).alias.cid).toBe(two);
  expect((await read('ben')).alias.cid).toBe(one);
  expect((await create('ben', 'family-groceries')).error).toBe('name_taken');
});

it('ends access when the owner removes someone, and lets anyone leave', async () => {
  await share(); const invitation = await invite(); await join('cat', invitation, { label: 'Cat' });
  const [ben] = (await read('ann')).alias.members;
  expect((await send(handleRemoveAliasMember, 'cat', 'DELETE', `/personal/groceries/members/${ben.id}`)).status).toBe(404);
  expect((await send(handleRemoveAliasMember, 'ann', 'DELETE', `/personal/groceries/members/${ben.id}`)).alias.members).toMatchObject([{ label: 'Cat' }]);
  expect(await read('ben')).toMatchObject({ status: 410, error: 'share_ended' });
  expect((await point('ben', two, one)).status).toBe(410);
  // Leaving a share that has ended clears the name for something else.
  expect(await send(handleUserAliases, 'ben', 'DELETE', '/personal/groceries')).toMatchObject({ status: 200, left: true });
  expect((await create('ben')).status).toBe(201);
  expect((await send(handleUserAliases, 'cat', 'DELETE', '/personal/groceries')).status).toBe(200);
  expect((await join('cat', invitation)).error).toBe('invite_not_found');
  expect((await read('ann')).alias).toMatchObject({ members: [], shared: false, cid: one });
});

it('counts every change against the owner, whoever makes it', async () => {
  await share();
  await f.env.USER_PROFILES.get('ann').state.storage.put('alias-changes', { day: Math.floor(Date.now() / 86400000), count: COST_POLICY.aliasChangesPerDay });
  expect(await point('ben', two, one)).toMatchObject({ status: 429, error: 'change_limit' });
  expect((await invite()).status).toBe(429);
  expect((await read('ben')).alias.cid).toBe(one);
  expect((await send(handleUserAliases, 'ben', 'DELETE', '/personal/groceries')).status).toBe(200);
});

it('stops changes when the paid term ends, but still shows the list', async () => {
  await share();
  const storage = f.env.USER_PROFILES.get('ann').state.storage, alias = await storage.get('personal-alias:groceries');
  await storage.put('personal-alias:groceries', { ...alias, paid_through: new Date(Date.now() - 1000).toISOString() });
  expect(await point('ben', two, one)).toMatchObject({ status: 410, error: 'alias_expired' });
  expect((await invite()).error).toBe('alias_expired');
  expect((await read('ben')).alias.cid).toBe(one);
});

it('keeps a credential limited to some content out of the rest', async () => {
  await share();
  expect((await read('ben', 'groceries', { cids: [two] })).status).toBe(403);
  expect((await point('ben', two, one, 'groceries', { cids: [two] })).status).toBe(403);
  expect((await send(handleInviteToAlias, 'ann', 'POST', '/personal/groceries/invites', null, { cids: [one] })).error).toBe('caveat_denied');
  expect((await send(handleUserAliases, 'ben', 'GET', '', null, { cids: [one] })).joined).toEqual([]);
});

it('takes a closed account off other people’s lists and ends what it shared', async () => {
  await share(); await create('ben', 'chores');
  await join('ann', await invite('ben', 'chores'), { label: 'Ann' });
  await closeAccountAliases(f.env, 'ben');
  expect((await read('ann')).alias.members).toEqual([]);
  await f.env.USER_PROFILES.get('ben').fetch(new Request('https://internal/profile', { method: 'DELETE' }));
  expect((await f.env.USER_PROFILES.get('ben').state.storage.list({ prefix: 'joined-alias:' })).size).toBe(0);
  expect(await read('ann', 'chores')).toMatchObject({ status: 410, error: 'share_ended' });
});

it('seals the owner in the locator, which expires with the invitation', async () => {
  await create(); const { invite: locator } = await invite();
  expect(await openInvite(f.env, locator)).toMatchObject({ owner: 'ann', name: 'groceries' });
  expect(await openInvite({ OAUTH_SIGNING_KEY: 'another key' }, locator)).toBeNull();
});

it('keeps shared names working when either account moves to a new ID', async () => {
  await share();
  for (const binding of ['CONTENT_METADATA', 'SUPPLIER_REGISTRY', 'APPLICATION_REGISTRY']) f.env[binding] ??= { idFromName: name => name, get: () => ({ fetch: async () => Response.json({ entries: {} }) }) };
  for (const [from, to] of [['ann', 'ann-2'], ['ben', 'ben-2']]) {
    await f.env.USER_PROFILES.get(to).state.storage.delete('profile');
    await f.env.USER_PROFILES.get(from).object.alarm(); // delivers the purchase's accounting, which a move waits for
    expect((await moveAccount(f.env, { from, to })).shared_aliases).toBe(1);
  }
  expect((await point('ben-2', two, one)).status).toBe(200);
  expect((await read('ann-2')).alias).toMatchObject({ cid: two, members: [{ label: 'Ben' }] });
  expect((await read('ben')).status).not.toBe(200);
});
