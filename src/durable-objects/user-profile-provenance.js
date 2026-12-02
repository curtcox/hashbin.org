/**
 * UserProfile storage for provenance statements (src/api/content-provenance.js): the verified
 * devicebasedauth.org statements a publisher attached to each CID they published. Installed on
 * UserProfile.prototype (user-profile.js), so `this` is the Durable Object.
 */
const KEY = 'provenance:';
const CID = /^[A-Za-z0-9_-]{1,200}$/;
const JTI = /^prv_[0-9A-Z]{16}$/;
/** Statements kept per CID; a new one past this replaces the oldest. */
export const MAX_STATEMENTS_PER_CID = 8;

export const provenanceMethods = {
  async handleProvenance(pathname, method, request) {
    const match = /^\/provenance\/([^/]+)(?:\/([^/]+))?$/.exec(pathname);
    if (!match || !CID.test(match[1]) || (match[2] !== undefined && !JTI.test(match[2]))) return Response.json({ error: 'Not found' }, { status: 404 });
    const key = KEY + match[1];
    if (method === 'GET' && !match[2]) return Response.json({ statements: (await this.state.storage.get(key)) || [] });
    if (method === 'POST' && !match[2]) {
      const entry = await request.json();
      // Read, change and write in one turn so two attaches cannot drop each other.
      return await this.state.blockConcurrencyWhile(async () => {
        const old = (await this.state.storage.get(key)) || [];
        const list = old.filter(e => e.payload.jti !== entry.payload.jti);
        const added = list.length === old.length;
        list.push(entry);
        while (list.length > MAX_STATEMENTS_PER_CID) list.shift();
        await this.state.storage.put(key, list);
        return Response.json({ added, count: list.length });
      });
    }
    if (method === 'DELETE' && match[2]) {
      return await this.state.blockConcurrencyWhile(async () => {
        const list = (await this.state.storage.get(key)) || [];
        const kept = list.filter(e => e.payload.jti !== match[2]);
        if (kept.length) await this.state.storage.put(key, kept); else await this.state.storage.delete(key);
        return Response.json({ removed: kept.length !== list.length });
      });
    }
    return Response.json({ error: 'Not found' }, { status: 404 });
  }
};
