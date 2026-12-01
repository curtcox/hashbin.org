/**
 * Agent browsers (devicebasedauth.org STATUS B17 VX13; its src/services/agent-traffic.js): an
 * agent browser (ChatGPT agent, Google's agents) may read and use a signed-in session, but the
 * sensitive actions stay with the person on their own device: making credentials or keys that
 * outlive the visit, approving apps, linking accounts, deposits, account settings and deletion,
 * and every admin change. The same rule holds on all four sites.
 *
 * Refusing needs no proof of which agent it is: a request carrying Web Bot Auth headers
 * (Signature-Agent, or a Signature-Input tagged web-bot-auth) or that Cloudflare marks as a
 * verified bot is treated as an agent whether or not its signature verifies, so nothing is
 * fetched to refuse. The name is the one it claims, used only in the message. Unsigned agents
 * look like any browser and are not caught here.
 */

/** Agents that sign with Web Bot Auth, by their Signature-Agent origin. */
export const KNOWN_AGENTS = Object.freeze({
  'https://chatgpt.com': 'ChatGPT agent',
  'https://agent.bot.goog': 'Google agent'
});

/** { agent, name } for agent traffic (agent: a known Signature-Agent origin, else null), or null. */
export function agentOf(request) {
  const raw = request.headers.get('signature-agent');
  const tagged = /;\s*tag="web-bot-auth"/.test(request.headers.get('signature-input') || '');
  const category = request.cf?.verifiedBotCategory;
  if (raw === null && !tagged && !category) return null;
  const claimed = /"(https:\/\/[^"]{1,200})"/.exec(raw || '')?.[1];
  const agent = claimed && Object.hasOwn(KNOWN_AGENTS, claimed) ? claimed : null;
  return { agent, name: agent ? KNOWN_AGENTS[agent] : 'an agent browser' };
}

/** Is this route one an agent browser may not use? Marked routes, and every admin change. */
export function isSensitiveRoute(route, pathname) {
  if (route.sensitive === true) return true;
  const methods = Array.isArray(route.method) ? route.method : [route.method];
  return pathname.startsWith('/api/admin/') && methods.some(m => m !== 'GET');
}

/** 403 agent_not_allowed for a sensitive route reached by an agent browser, else null. */
export function refuseAgent(route, request, pathname) {
  if (!isSensitiveRoute(route, pathname)) return null;
  const agent = agentOf(request);
  if (!agent) return null;
  return new Response(JSON.stringify({
    error: 'Forbidden', code: 'agent_not_allowed',
    message: `${agent.name === 'an agent browser' ? 'An agent browser' : agent.name} cannot do this for you; open hashbin.org yourself to finish it`
  }), { status: 403, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}
