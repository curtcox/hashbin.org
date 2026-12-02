/**
 * UserProfile storage for publish steps (src/api/publish-steps.js): the account's step settings
 * with their sealed devicebasedauth.org key and credential, and the notes the steps wrote for
 * each CID. Installed on UserProfile.prototype (user-profile.js), so `this` is the Durable Object.
 */
const CONFIG = 'steps-config';
const NOTE = 'steps-note:';
const CID = /^[A-Za-z0-9_-]{1,200}$/;

export const stepsMethods = {
  async handleSteps(pathname, method, request) {
    if (pathname === '/steps/config') {
      if (method === 'GET') return Response.json({ config: (await this.state.storage.get(CONFIG)) || null });
      if (method === 'PUT') { await this.state.storage.put(CONFIG, await request.json()); return Response.json({ ok: true }); }
      if (method === 'DELETE') { const old = (await this.state.storage.get(CONFIG)) || null; await this.state.storage.delete(CONFIG); return Response.json({ config: old }); }
    }
    const note = /^\/steps\/notes\/([^/]+)$/.exec(pathname);
    if (note && CID.test(note[1])) {
      if (method === 'GET') return Response.json({ note: (await this.state.storage.get(NOTE + note[1])) || null });
      if (method === 'PUT') { await this.state.storage.put(NOTE + note[1], await request.json()); return Response.json({ ok: true }); }
      if (method === 'DELETE') { await this.state.storage.delete(NOTE + note[1]); return Response.json({ ok: true }); }
    }
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
};
