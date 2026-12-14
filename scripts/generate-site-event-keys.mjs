#!/usr/bin/env node
/**
 * Generate a fresh `SITE_EVENT_KEYS` keyring (one active P-256 signing key) for shared site
 * events (docs/site-events.md; devicebasedauth.org joined accounts J7, task B22-events-live).
 *
 * The keyring goes to stdout only, so pipe it straight into the GitHub secret and it never
 * touches disk, the terminal or a chat:
 *
 *   node scripts/generate-site-event-keys.mjs | gh secret set SITE_EVENT_KEYS --repo curtcox/hashbin.org
 *
 * It refuses to print to a terminal. The public key id goes to stderr. `--kid <id>` names the
 * key (default hashbin-events-1); cronly and subetha accept the same format with their own kid,
 * but each site needs its own independent key.
 */
import { pathToFileURL } from 'node:url';

const KID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A keyring holding one new active signing key.
 * @param {string} [kid]
 * @returns {Promise<Array<{kid: string, jwk: {kty: string, crv: string, x: string, y: string, d: string}}>>}
 */
export async function generateKeyring(kid = 'hashbin-events-1') {
  if (!KID.test(kid)) throw new Error('kid must be 1-64 letters, digits, - or _');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return [{ kid, jwk: { kty, crv, x, y, d } }];
}

async function main(argv) {
  const at = argv.indexOf('--kid');
  const kid = at >= 0 ? argv[at + 1] : undefined;
  if (process.stdout.isTTY) {
    console.error('Refusing to print a private key to the terminal. Pipe it, e.g.:\n  node scripts/generate-site-event-keys.mjs | gh secret set SITE_EVENT_KEYS --repo curtcox/hashbin.org');
    return 2;
  }
  const keyring = await generateKeyring(kid);
  process.stdout.write(JSON.stringify(keyring));
  console.error(`Generated site event key ${keyring[0].kid}. After the next deploy it appears in /.well-known/jwks.json.`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
