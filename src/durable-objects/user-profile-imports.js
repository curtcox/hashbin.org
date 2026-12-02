/**
 * UserProfile storage for import sources (src/api/imports.js): per vendor, the settings and the
 * sealed devicebasedauth.org key and credential that read the account's files there. Installed on
 * UserProfile.prototype (user-profile.js), so `this` is the Durable Object.
 */
const KEY = 'imports-config:';
const VENDOR = /^(?:github|microsoft|google)$/;

export const importsMethods = {
  async handleImports(pathname, method, request) {
    if (pathname === '/imports/configs' && method === 'GET') {
      return Response.json({ configs: Object.fromEntries([...(await this.state.storage.list({ prefix: KEY })).entries()].map(([k, v]) => [k.slice(KEY.length), v])) });
    }
    const match = /^\/imports\/config\/([^/]+)$/.exec(pathname);
    if (!match || !VENDOR.test(match[1])) return Response.json({ error: 'Not found' }, { status: 404 });
    const key = KEY + match[1];
    if (method === 'GET') return Response.json({ config: (await this.state.storage.get(key)) || null });
    if (method === 'PUT') { await this.state.storage.put(key, await request.json()); return Response.json({ ok: true }); }
    if (method === 'DELETE') { const old = (await this.state.storage.get(key)) || null; await this.state.storage.delete(key); return Response.json({ config: old }); }
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
};
