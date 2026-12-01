import { describe, expect, it } from 'vitest';
import { apiRoutes, handleApiRoutes } from '../api-routes.js';
import { agentOf, isSensitiveRoute } from './agent-traffic.js';

// devicebasedauth.org B17 VX13: agent browsers may not use the sensitive routes.

const ORIGIN = 'https://hashbin.org';
const chatgpt = { 'Signature-Agent': '"https://chatgpt.com"', 'Signature-Input': 'sig1=("@authority" "signature-agent");created=1;keyid="k";tag="web-bot-auth"', Signature: 'sig1=:AAAA:' };
const send = (method, path, headers = {}) => {
  const url = new URL(path, ORIGIN);
  return handleApiRoutes(url, new Request(url, { method, headers: { 'content-type': 'application/json', ...headers }, ...(method === 'GET' ? {} : { body: '{}' }) }), { ENVIRONMENT: 'test' });
};
const samplePath = route => typeof route.path === 'string' ? route.path : route.path.source.replace(/\\\//g, '/').replace(/^\^|\$$/g, '').replace(/\(\[\^\/\]\+\)|\[\^\/\]\+/g, 'x').replace(/\(([^()|]+)(\|[^()]*)?\)/g, '$1');

describe('agent browsers', () => {
  it('are recognised by their Web Bot Auth headers or Cloudflare\'s verified-bot mark', () => {
    expect(agentOf(new Request(ORIGIN, { headers: chatgpt }))).toEqual({ agent: 'https://chatgpt.com', name: 'ChatGPT agent' });
    expect(agentOf(new Request(ORIGIN, { headers: { 'Signature-Input': 'a=();tag="web-bot-auth"' } }))).toEqual({ agent: null, name: 'an agent browser' });
    const cf = new Request(ORIGIN); Object.defineProperty(cf, 'cf', { value: { verifiedBotCategory: 'AI Assistant' } });
    expect(agentOf(cf)).toMatchObject({ name: 'an agent browser' });
    expect(agentOf(new Request(ORIGIN))).toBeNull();
  });

  it('are refused every sensitive route before any sign-in is checked', async () => {
    const sensitive = apiRoutes().filter(r => isSensitiveRoute(r, samplePath(r)));
    expect(sensitive.length).toBeGreaterThan(20);
    for (const route of sensitive) {
      const method = Array.isArray(route.method) ? route.method[0] : route.method;
      const response = await send(method, samplePath(route), chatgpt);
      expect(response.status, `${method} ${route.path}`).toBe(403);
      expect((await response.json()).code).toBe('agent_not_allowed');
    }
  });

  it('the list covers credentials, consent, linking, deposits and account changes', () => {
    const marked = apiRoutes().filter(r => r.sensitive).map(r => `${r.method} ${samplePath(r)}`);
    for (const expected of ['POST /api/auth/apikeys', 'POST /oauth/authorize', 'POST /api/auth/dba/link/start', 'POST /api/balance/deposit', 'DELETE /api/auth/account', 'PATCH /api/account/settings', 'POST /api/developers/apps']) {
      expect(marked).toContain(expected);
    }
    // Revoking stays open to anyone signed in, agent or not.
    expect(marked.some(m => m.startsWith('DELETE /api/auth/apikeys') || m.startsWith('DELETE /api/account/authorizations'))).toBe(false);
  });

  it('may still use ordinary routes', async () => {
    const response = await send('GET', '/api/public/deletions/stats', chatgpt);
    expect(response.status).not.toBe(403);
  });
});
