/**
 * UserProfile storage for import sources (src/api/imports.js): per vendor, the settings and the
 * sealed devicebasedauth.org key and credential that read the account's files there. Installed on
 * UserProfile.prototype (user-profile.js), so `this` is the Durable Object.
 */
const KEY = 'imports-config:';
const SYNC = 'imports-sync:';
const LIVING = 'living:';
const LIVING_FIELDS = ['last_error', 'last_cid', 'last_run_at', 'updated_at', 'running_until'];
const SEEN = 50; // event ids remembered per sync, against DBA's retry
const NOTE_FIELDS = ['last_error', 'last_cid', 'last_run_at', 'updated_at'];
const VENDOR = /^(?:github|microsoft|google)$/;

export const importsMethods = {
  async handleImports(pathname, method, request) {
    if (pathname === '/imports/configs' && method === 'GET') {
      return Response.json({ configs: Object.fromEntries([...(await this.state.storage.list({ prefix: KEY })).entries()].map(([k, v]) => [k.slice(KEY.length), v])) });
    }
    if (pathname === '/imports/syncs' && method === 'GET') return Response.json({ syncs: [...(await this.state.storage.list({ prefix: SYNC })).values()] });
    if (pathname === '/imports/living' && method === 'GET') return Response.json({ living: [...(await this.state.storage.list({ prefix: LIVING })).values()] });
    const living = /^\/imports\/living\/(liv_[a-z0-9]{16})(?:\/(claim|note))?$/.exec(pathname);
    if (living) return this.handleLiving(LIVING + living[1], living[2], method, request);
    const sync = /^\/imports\/sync\/(syn_[a-z0-9]{16})(?:\/(claim|note))?$/.exec(pathname);
    if (sync) return this.handleImportSync(SYNC + sync[1], sync[2], method, request);
    const match = /^\/imports\/config\/([^/]+)$/.exec(pathname);
    if (!match || !VENDOR.test(match[1])) return Response.json({ error: 'Not found' }, { status: 404 });
    const key = KEY + match[1];
    if (method === 'GET') return Response.json({ config: (await this.state.storage.get(key)) || null });
    if (method === 'PUT') { await this.state.storage.put(key, await request.json()); return Response.json({ ok: true }); }
    if (method === 'DELETE') { const old = (await this.state.storage.get(key)) || null; await this.state.storage.delete(key); return Response.json({ config: old }); }
    return Response.json({ error: 'Not found' }, { status: 404 });
  },

  /**
   * One living document (src/api/living.js). `claim` starts a run unless one is still running
   * (`running_until` in the future), so a retried or doubled trigger does not publish twice.
   */
  async handleLiving(key, action, method, request) {
    const storage = this.state.storage;
    if (!action && method === 'GET') return Response.json({ living: (await storage.get(key)) || null });
    if (!action && method === 'PUT') { await storage.put(key, await request.json()); return Response.json({ ok: true }); }
    if (!action && method === 'DELETE') { const old = (await storage.get(key)) || null; await storage.delete(key); return Response.json({ living: old }); }
    if (method !== 'POST') return Response.json({ error: 'Not found' }, { status: 404 });
    const body = await request.json();
    const record = await storage.get(key);
    if (!record) return Response.json({ claimed: false, missing: true });
    if (action === 'claim') {
      if ((record.running_until || 0) > body.now) return Response.json({ claimed: false, running_until: record.running_until });
      await storage.put(key, { ...record, running_until: body.until });
      return Response.json({ claimed: true });
    }
    await storage.put(key, { ...record, ...Object.fromEntries(LIVING_FIELDS.filter(f => f in body).map(f => [f, body[f]])), runs: record.runs + (body.runs ? 1 : 0) });
    return Response.json({ ok: true });
  },

  /** One import sync (src/api/import-syncs.js); claim and note are atomic in this object. */
  async handleImportSync(key, action, method, request) {
    const storage = this.state.storage;
    if (!action && method === 'GET') return Response.json({ sync: (await storage.get(key)) || null });
    if (!action && method === 'PUT') { await storage.put(key, await request.json()); return Response.json({ ok: true }); }
    if (!action && method === 'DELETE') { const old = (await storage.get(key)) || null; await storage.delete(key); return Response.json({ sync: old }); }
    if (method !== 'POST') return Response.json({ error: 'Not found' }, { status: 404 });
    const body = await request.json();
    const record = await storage.get(key);
    if (!record) return Response.json({ claimed: false });
    if (action === 'claim') {
      if (record.seen.includes(body.jti)) return Response.json({ claimed: false });
      await storage.put(key, { ...record, seen: [...record.seen, body.jti].slice(-SEEN) });
      return Response.json({ claimed: true });
    }
    // note: the outcome of one run; `release` forgets an event so DBA's retry runs it again.
    const next = { ...record, ...Object.fromEntries(NOTE_FIELDS.filter(f => f in body).map(f => [f, body[f]])), runs: record.runs + (body.runs ? 1 : 0) };
    if (body.release) next.seen = record.seen.filter(j => j !== body.release);
    await storage.put(key, next);
    return Response.json({ ok: true });
  }
};
