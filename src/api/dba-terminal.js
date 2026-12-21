import { signOAuthJwt, verifyOAuthJwt } from '../auth/oauth.js';
import { jsonNoStore as json } from './conventions.js';

const PREFIX = 'hbdt_';
const TYPE = 'dba-terminal-callback';
const validPort = port => Number.isInteger(port) && port >= 1024 && port <= 65535;

/** Read an optional loopback port without changing starts that carry no body. */
export async function terminalPort(request, env) {
  if (!request.body) return null;
  const input = await request.json().catch(() => ({}));
  if (input?.terminal_port === undefined) return null;
  if (!validPort(input.terminal_port)) throw Object.assign(new Error('terminal_port must be an integer from 1024 to 65535'), { status: 400, code: 'invalid_terminal_port' });
  if (!env.OAUTH_SIGNING_KEY) throw Object.assign(new Error('Sign-in signing key is not configured'), { status: 503, code: 'sign_in_unavailable' });
  return input.terminal_port;
}

/** Keep the existing DBA redirect URI and sign the state/port pair sent through it. */
export async function terminalAuthorization(env, url, port, seconds) {
  if (port === null) return { url };
  const authorization = new URL(url);
  const state = authorization.searchParams.get('state');
  const exp = Math.floor(Date.now() / 1000) + seconds;
  const token = await signOAuthJwt({ token_type: TYPE, state, port, exp }, env.OAUTH_SIGNING_KEY);
  authorization.searchParams.set('state', PREFIX + token);
  return { url: authorization.href, terminal_state: state };
}

/** Handle the terminal redirect, or let the browser callback page finish as before. */
export async function handleDbaCallback(request, env) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') ?? '';
  if (!state.startsWith(PREFIX)) {
    return env.ASSETS ? env.ASSETS.fetch(request) : json({ error: 'not_found' }, 404);
  }
  const ticket = env.OAUTH_SIGNING_KEY && state.length <= 2048
    ? await verifyOAuthJwt(state.slice(PREFIX.length), env.OAUTH_SIGNING_KEY).catch(() => null)
    : null;
  if (ticket?.token_type !== TYPE || !validPort(ticket.port) || typeof ticket.state !== 'string') {
    return json({ error: 'invalid_state', message: 'This terminal authorization expired or is invalid; start again' }, 400);
  }
  const local = new URL(`http://127.0.0.1:${ticket.port}/dba/callback`);
  local.searchParams.set('state', ticket.state);
  for (const field of ['code', 'error']) {
    const value = url.searchParams.get(field);
    if (value) local.searchParams.set(field, value);
  }
  return new Response(null, {
    status: 303,
    headers: { Location: local.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
  });
}
