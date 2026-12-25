// Registered-app safety check (H4): reads an app's published page and its same-origin scripts and
// reports the problems documented in /docs/security/. Findings are advice for the developer; they
// never block publishing.
import { originWarnings, webOrigin } from './auth/shared-origins.js';
import { runEmbedders, runOrigin } from './utils/run-origin.js';
import sdk03 from '../frontend/sdk/v0.3.0/integrity.json' with { type: 'json' };
import sdk04 from '../frontend/sdk/v0.4.0/integrity.json' with { type: 'json' };

import sdk05 from '../frontend/sdk/v0.5.0/integrity.json' with { type: 'json' };

import sdk06 from '../frontend/sdk/v0.6.0/integrity.json' with { type: 'json' };
import sdk07 from '../frontend/sdk/v0.7.0/integrity.json' with { type: 'json' };
import sdk08 from '../frontend/sdk/v0.8.0/integrity.json' with { type: 'json' };

const LATEST_SDK = 'v0.8.0';
const SDK_HASHES = new Set([sdk03, sdk04, sdk05, sdk06, sdk07, sdk08].flatMap(release => Object.values(release.files).map(file => file.sha256)));
export async function isReleasedSdk(source) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source));
  return SDK_HASHES.has([...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join(''));
}
const MAX_BYTES = 1024 * 1024;
// Each script is a subrequest; the nightly run checks 20 apps in one invocation.
const MAX_SCRIPTS = 24;
const NOTES = '/docs/security/';
// Calls that obtain or keep an allowance. Reading the SDK's old token key only to revoke it
// (retiring a pre-publish() flow) is not one.
const ALLOWANCE = /\.(authorize|handleCallback|exchangeCode|authorizedFetch)\(|setItem\(\s*[`'"]hashbin:tokens:/;

function finding(level, id, message, link = '/docs/browser-client-safety') {
  return { level, id, message, link };
}

/** The effective Content-Security-Policy text from a header or meta tag, or null. */
export function contentSecurityPolicy(html, headers = {}) {
  const header = headers['content-security-policy'];
  if (header) return header;
  const meta = /<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/i.exec(html)?.[0];
  return meta ? /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(meta)?.slice(1).find(Boolean) || null : null;
}

function directive(policy, name) {
  const match = policy.split(';').map(part => part.trim().split(/\s+/)).find(([key]) => key?.toLowerCase() === name);
  return match ? match.slice(1) : null;
}

function sameOrigin(specifiers, baseUrl) {
  const origin = new URL(baseUrl).origin;
  return [...new Set(specifiers
    .map(specifier => { try { return new URL(specifier, baseUrl); } catch { return null; } })
    .filter(url => url && url.origin === origin).map(url => url.href))];
}

/** Same-origin script URLs the page loads, resolved against the page. */
export function scriptUrls(html, pageUrl) {
  return sameOrigin([...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(match => match[1]), pageUrl);
}

/**
 * Same-origin modules and worker files a script reaches through static or dynamic imports and
 * `new URL(..., import.meta.url)`. Bare import specifiers are skipped: they need an import map.
 */
export function moduleUrls(source, scriptUrl) {
  const specifiers = [...source.matchAll(/\b(?:import|export)\s*(?:[\w$*{}\s,]+?\s*from\s*)?["']([^"'\n]+)["']|\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)|\bnew\s+URL\s*\(\s*["']([^"'\n]+)["']\s*,\s*import\.meta\.url/g)]
    // new URL() resolves any path; an import needs ./, ../, / or a full URL.
    .map(match => match[3] || (/^(\.{0,2}\/|https?:)/.test(match[1] || match[2]) ? match[1] || match[2] : null))
    .filter(specifier => specifier && /\.m?js(?:[?#]|$)/.test(specifier));
  return sameOrigin(specifiers, scriptUrl);
}

const VENDORED = /\/(vendor|node_modules)\//;
// Ace's bundle starts its own syntax-checking workers, which run Ace's code, not the user's.
const EDITOR_BUNDLE = /\bvar ACE_NAMESPACE\s*=/;
// Interpreters for code that may come from users or links.
const CODE_RUNTIME = /\bloadPyodide\s*\(|\bnew\s+WebR\s*\(/;

function scriptSources(policy) {
  return directive(policy, 'script-src') || directive(policy, 'default-src');
}

/** Whether these sources let an injected inline script run: a hash or nonce turns 'unsafe-inline' off. */
function allowsInline(sources) {
  return sources.includes("'unsafe-inline'") && !sources.some(source => /^'(nonce|sha(256|384|512))-/.test(source));
}

function policyFindings(policy, headers) {
  if (!policy) return [finding('warn', 'csp-missing', 'No Content-Security-Policy. Keep scripts in files and restrict script-src to your site and pinned paths.')];
  const findings = [];
  const scriptSrc = scriptSources(policy) || [];
  if (allowsInline(scriptSrc)) findings.push(finding('warn', 'csp-unsafe-inline', "script-src allows 'unsafe-inline', so injected inline scripts run."));
  if (scriptSrc.includes("'unsafe-eval'")) findings.push(finding('info', 'csp-unsafe-eval', "script-src allows 'unsafe-eval'. Prefer 'wasm-unsafe-eval' if only WebAssembly needs it."));
  if (scriptSrc.some(source => source === '*' || source === 'https:' || source === 'http:')) findings.push(finding('warn', 'csp-wildcard', 'script-src allows scripts from any host.'));
  if (!directive(policy, 'object-src') && !directive(policy, 'default-src')) findings.push(finding('info', 'csp-object-src', "Add object-src 'none'."));
  if (!headers['content-security-policy'] && /frame-ancestors/i.test(policy)) findings.push(finding('info', 'csp-meta-frame-ancestors', 'frame-ancestors has no effect in a meta tag; send it as a response header.'));
  findings.push(finding('ok', 'csp-present', 'A Content-Security-Policy is present.'));
  return findings;
}

function inlineScriptFindings(policy, html) {
  const findings = [];
  // A hash or nonce (or no 'unsafe-inline') already stops injected inline scripts.
  const inlineSources = policy && scriptSources(policy);
  const inlineAllowed = !inlineSources || allowsInline(inlineSources);
  if (inlineAllowed && /<script\b(?![^>]*\bsrc\s*=)[^>]*>\s*\S/i.test(html)) findings.push(finding('info', 'inline-script', 'The page has inline scripts. Move them to files so the policy can forbid inline script.'));
  return findings;
}

function sdkFindings(code) {
  const findings = [];
  const sdk = [...code.matchAll(/hashbin\.org\/sdk\/(v\d+\.\d+\.\d+\/)?hashbin\.js/g)].map(match => match[1]?.slice(0, -1) || 'latest');
  const vendored = [...code.matchAll(/hashbin-sdk-(v\d+\.\d+\.\d+)\.m?js/g)].map(match => match[1]);
  for (const version of new Set([...sdk, ...vendored])) {
    if (version === 'latest') findings.push(finding('info', 'sdk-unpinned', 'The page imports the unversioned SDK, which updates automatically. Pin a release for apps that spend money.', '/docs/sdk#load'));
    else if (version !== LATEST_SDK) findings.push(finding('info', 'sdk-outdated', `The page uses SDK ${version}; ${LATEST_SDK} is current. Upgrade deliberately to get its fixes.`, '/docs/sdk#load'));
    else findings.push(finding('ok', 'sdk-current', `The page uses the current SDK release (${version}).`, '/docs/sdk#load'));
  }
  return findings;
}

/** Where untrusted code runs: same-origin workers and frames keep this origin's storage. */
function isolationFindings({ url, html, scripts, code, policy, app, appId, runDomain }) {
  const findings = [];
  const usesSandbox = /createSandbox\s*\(/.test(code);
  if (/allow-scripts[^"'>]*allow-same-origin|allow-same-origin[^"'>]*allow-scripts/.test(code)) findings.push(finding('warn', 'sandbox-same-origin', 'An iframe combines allow-scripts with allow-same-origin, which lets its content remove the sandbox.', `${NOTES}sn-2026-001`));
  const appCode = [html, ...Object.values(scripts).filter(source => !EDITOR_BUNDLE.test(source))].join('\n');
  if (CODE_RUNTIME.test(appCode) && !usesSandbox) findings.push(finding('info', 'worker-origin', 'The page runs an interpreter (Pyodide or webR) with its own origin, so code from users or links can read this origin\'s IndexedDB and Cache Storage. Run it with createSandbox() instead.', `${NOTES}sn-2026-001`));
  else if (/new\s+(Shared)?Worker\s*\(/.test(appCode) && !usesSandbox) findings.push(finding('info', 'worker-origin', 'The page starts workers with its own origin. If they run code from users or links, run it with createSandbox() instead.', `${NOTES}sn-2026-001`));
  const expected = appId && runDomain ? runOrigin(appId, runDomain) : null;
  const hosted = usesSandbox && expected && (directive(policy || '', 'frame-src') || []).includes(expected);
  if (hosted) findings.push(finding('ok', 'sandbox-hosted', 'The page allows the hosted sandbox origin and calls createSandbox(). Keep no secrets in shared run storage.', '/docs/sdk#hosted-sandbox'));
  else if (usesSandbox) findings.push(finding('ok', 'sandbox', 'The page calls the SDK sandbox. Opaque mode is the default.', '/docs/sdk#sandbox'));
  if (app?.run?.status === 'active' && !runEmbedders(app).includes(new URL(url).origin)) findings.push(finding('warn', 'run-embedder-mismatch', 'Hosted mode is enabled, but this page origin is not a registered embedder. Update the app redirect URIs or allow_local.', '/docs/sdk#hosted-sandbox'));
  return findings;
}

/**
 * Analyse one page. `scripts` maps same-origin script URLs to their text, and `serviceWorker` is
 * the registered worker's text when one was found. `apps` is the registry, for shared origins.
 */
export function analyzePage({ url, html, headers = {}, scripts = {}, serviceWorker = null, apps = [], appId = null, app = apps.find(app => app.app_id === appId), runDomain = null }) {
  const findings = [];
  const code = [html, ...Object.values(scripts)].join('\n');
  const shared = originWarnings([url], apps, appId)[0];
  // Hosting on a shared origin is only something to fix when this page keeps a credential or an
  // unverified cache there; a per-save publish() app has nothing on the origin to steal.
  const usesAllowance = ALLOWANCE.test(code);
  const swUnverified = serviceWorker !== null && !/HashBinCache|crypto\.subtle\.digest\(\s*['"]SHA-256/.test(serviceWorker);
  if (shared) findings.push(finding(usesAllowance || swUnverified ? 'warn' : 'info', 'shared-origin', `${shared.origin} is shared${shared.known_shared_host ? ' by every project on this host' : ` with ${shared.apps.length} other registered app(s)`}. Other apps there can read this app's storage and caches, so keep no HashBin credential here and isolate code you run.`, `${NOTES}sn-2026-003`));

  const policy = contentSecurityPolicy(html, headers);
  findings.push(...policyFindings(policy, headers), ...inlineScriptFindings(policy, html), ...sdkFindings(code));
  if (usesAllowance && shared) findings.push(finding('warn', 'allowance-on-shared-origin', 'The page appears to use an allowance (stored tokens) on a shared origin. Prefer per-save approval with publish().', `${NOTES}sn-2026-003`));

  findings.push(...isolationFindings({ url, html, scripts, code, policy, app, appId, runDomain }));

  if (serviceWorker !== null) {
    if (!swUnverified) findings.push(finding('ok', 'sw-verified', 'The service worker verifies cached bytes.', '/docs/sdk#offline-cache'));
    else if (shared) findings.push(finding('warn', 'sw-unverified', 'The service worker caches files without checking hashes. Other apps on this origin can write its Cache Storage.', '/docs/sdk#offline-cache'));
  }
  return findings;
}

function publicHttps(uri) {
  try {
    const url = new URL(uri);
    // Loopback and literal addresses are local development callbacks, not published pages.
    return url.protocol === 'https:' && !/^(localhost|\[.*\]|\d+\.\d+\.\d+\.\d+)$/.test(url.hostname) && !url.hostname.endsWith('.localhost') ? url : null;
  } catch { return null; }
}

async function readText(fetchImpl, url, accept) {
  const response = await fetchImpl(url, { headers: { accept, 'user-agent': 'HashBin app safety check (+https://hashbin.org/docs/security/)' }, redirect: 'follow', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const text = await response.text();
  return { text: text.slice(0, MAX_BYTES), headers: Object.fromEntries([...response.headers].map(([key, value]) => [key.toLowerCase(), value])) };
}

/** Fetch and analyse every published redirect URI of one app. */
export async function checkApp(app, apps, { fetch: fetchImpl = fetch, now = new Date(), runDomain = null } = {}) {
  const pages = [];
  const seen = new Set();
  for (const uri of app.redirect_uris || []) {
    const url = publicHttps(uri);
    if (!url || seen.has(url.href)) continue;
    seen.add(url.href);
    try {
      const page = await readText(fetchImpl, url.href, 'text/html');
      const scripts = {};
      // Breadth-first, the app's own files before vendored libraries, whose imports are not
      // followed: a bundled library's chunks would use up the budget before the app's code.
      const own = [], vendored = [], queued = new Set();
      const enqueue = next => {
        if (queued.has(next)) return;
        queued.add(next);
        (VENDORED.test(new URL(next).pathname) ? vendored : own).push(next);
      };
      [...scriptUrls(page.text, url.href), ...moduleUrls(page.text, url.href)].forEach(enqueue);
      for (let fetched = 0; fetched < MAX_SCRIPTS && (own.length || vendored.length); fetched++) {
        const scriptUrl = own.shift() || vendored.shift();
        try {
          const source = (await readText(fetchImpl, scriptUrl, '*/*')).text;
          // Hash the bytes, never the filename: a renamed SDK is still trusted,
          // while an edited file named hashbin.js must still be scanned.
          if (await isReleasedSdk(source)) continue;
          scripts[scriptUrl] = source;
          if (!VENDORED.test(new URL(scriptUrl).pathname)) moduleUrls(source, scriptUrl).forEach(enqueue);
        } catch { /* Missing scripts are not findings. */ }
      }
      const code = [page.text, ...Object.values(scripts)].join('\n');
      const registration = /serviceWorker\s*\.\s*register\(\s*['"]([^'"]+)['"]/.exec(code)?.[1];
      let serviceWorker = null;
      if (registration) try { serviceWorker = (await readText(fetchImpl, new URL(registration, url).href, '*/*')).text; } catch { /* Reported as unverified only when readable. */ }
      pages.push({ url: url.href, findings: analyzePage({ url: url.href, html: page.text, headers: page.headers, scripts, serviceWorker, apps, app, runDomain, appId: app.app_id }) });
    } catch (error) {
      pages.push({ url: url.href, error: `Could not read the page: ${error.message}` });
    }
  }
  const skipped = (app.redirect_uris || []).filter(uri => !publicHttps(uri) && webOrigin(uri));
  return { app_id: app.app_id, checked_at: now.toISOString(), pages, skipped };
}
