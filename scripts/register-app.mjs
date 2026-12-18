#!/usr/bin/env node
/**
 * Register an app (OAuth client) on HashBin without a browser (task B25,
 * todo/agent_app_registration.md), and print only its client ID so a script can use it:
 *
 *   HASHBIN_API_KEY=hbk_... node scripts/register-app.mjs --name Todo --redirect https://you.github.io/todo/
 *
 * The key needs the apps:register scope, and every --redirect (repeat it for more than one) must
 * be on an origin named in the key's app_origins caveat (docs/api-keys-setup.md). Asking again
 * with the same name and redirect URIs prints the same client ID. --logo and --website set the
 * app's logo_url and website_url. HASHBIN_URL overrides https://hashbin.org (e.g. for
 * npm run dev:local). Errors go to stderr with a non-zero exit.
 */

import { pathToFileURL } from 'node:url';

export const DEFAULT_BASE_URL = 'https://hashbin.org';

const USAGE = 'Usage: HASHBIN_API_KEY=hbk_... node scripts/register-app.mjs --name <app name> --redirect <https URL> [--redirect …] [--logo <url>] [--website <url>]';

/**
 * Parse command-line arguments into the registration body.
 * @param {string[]} argv Arguments after the script name
 * @returns {{ body?: object, error?: string }} The body, or what is wrong
 */
export function parseArgs(argv) {
  const body = { redirect_uris: [] };
  const fields = { '--name': 'app_name', '--logo': 'logo_url', '--website': 'website_url' };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (flag === '--help' || flag === '-h') return { error: USAGE };
    if (!Object.hasOwn(fields, flag) && flag !== '--redirect') return { error: `Unknown argument ${flag}\n${USAGE}` };
    if (value === undefined || value.startsWith('--')) return { error: `${flag} needs a value\n${USAGE}` };
    if (flag === '--redirect') body.redirect_uris.push(value);
    else body[fields[flag]] = value;
    i += 1;
  }
  if (!body.app_name) return { error: `--name is required\n${USAGE}` };
  if (!body.redirect_uris.length) return { error: `At least one --redirect is required\n${USAGE}` };
  return { body };
}

/**
 * Register (or find again) an app with an API key.
 * @param {object} options What to register and where
 * @param {object} options.body The registration: app_name, redirect_uris, logo_url?, website_url?
 * @param {string} options.apiKey An hbk_ key holding apps:register
 * @param {string} [options.baseUrl] The HashBin origin
 * @param {typeof fetch} [options.fetchImpl] fetch, for tests
 * @returns {Promise<{ clientId?: string, existing?: boolean, error?: string }>} The client ID, or why not
 */
export async function registerApp({ body, apiKey, baseUrl = DEFAULT_BASE_URL, fetchImpl = fetch }) {
  const response = await fetchImpl(new URL('/api/developers/apps', baseUrl), {
    method: 'POST',
    headers: { authorization: `ApiKey ${apiKey}`, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  let data = {};
  try { data = await response.json(); } catch { /* reported below */ }
  if (!response.ok || !data.client_id) {
    const detail = data.refused_redirect_uris?.length ? ` (allowed origins: ${(data.allowed_origins || []).join(', ') || 'none'})` : '';
    return { error: `HTTP ${response.status} ${data.error || ''}: ${data.message || 'registration failed'}${detail}`.replace('  ', ' ') };
  }
  return { clientId: data.client_id, existing: data.existing === true };
}

async function main() {
  const { body, error } = parseArgs(process.argv.slice(2));
  if (error) {
    console.error(error);
    process.exit(2);
  }
  const apiKey = process.env.HASHBIN_API_KEY;
  if (!apiKey) {
    console.error(`HASHBIN_API_KEY is not set: make a key with apps:register on your API keys page.\n${USAGE}`);
    process.exit(2);
  }
  const result = await registerApp({ body, apiKey, baseUrl: process.env.HASHBIN_URL || DEFAULT_BASE_URL });
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  console.log(result.clientId);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch(error => {
    console.error(error.message || error);
    process.exit(1);
  });
}
