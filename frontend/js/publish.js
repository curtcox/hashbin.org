import { initializeAuth, getAuthState, authFetch, signIn } from '/js/auth-loader.js';
import { exactCents, formatBalance } from '/js/utils.js';
import { reports } from '/js/problem-reports.js';
import { verifyCID } from '/sdk/hashbin.js';

reports.start();

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const clientId = params.get('client_id');
const redirectUri = params.get('redirect_uri');
const state = params.get('state');
const mode = params.get('mode') || 'popup';
const handoffKey = `hashbin:publish:handoff:${state}`;
let bytes, contentType, quote, app, accepted = false, busy = false;
const redirectOrigin = (() => { try { return new URL(redirectUri).origin; } catch { return null; } })();
const status = text => { $('status').textContent = text; };

async function accept(payload) {
  if (accepted || busy || !app || payload?.state !== state) return;
  if (payload.allowanceUrl) {
    const url = new URL(payload.allowanceUrl);
    if (url.origin !== location.origin || url.pathname !== '/oauth/authorize' || url.searchParams.get('client_id') !== clientId || url.searchParams.get('redirect_uri') !== redirectUri) throw new Error('Invalid allowance request');
    $('document-review').hidden = true;
    $('allowance').hidden = false;
    $('allowance-link').href = url.href;
    accepted = true;
    status('Review the allowance on HashBin to continue.');
    return;
  }
  if (payload.encoding === 'file') { awaitFile(payload); return; }
  const input = payload.encoding === 'base64url' ? Uint8Array.from(atob(payload.bytes.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)) : payload.bytes;
  const blob = input instanceof Blob ? input : new Blob([input]);
  if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error('Documents must contain 1 byte to 5 MiB.');
  busy = true;
  show(await blob.arrayBuffer(), payload.contentType);
}

// Large redirect saves: the app downloaded the file, and only bytes matching its CID are accepted.
function awaitFile(payload) {
  if (typeof payload.cid !== 'string' || !Number.isInteger(payload.size) || payload.size < 1 || payload.size > 5 * 1024 * 1024) throw new Error('Invalid file handoff.');
  accepted = true;
  $('document-review').hidden = true;
  $('file-handoff').hidden = false;
  $('file-name').textContent = `${String(payload.fileName || 'hashbin-document')} (${payload.size} bytes)`;
  status('Choose the file your app saved.');
  $('file').addEventListener('change', async () => {
    const file = $('file').files[0];
    if (!file || busy) return;
    if (file.size !== payload.size) { status('That file is a different size from the one your app saved. Choose the saved file.'); return; }
    busy = true;
    const data = await file.arrayBuffer();
    if (!await verifyCID(payload.cid, data)) { busy = false; status('That file does not match the document your app saved. Choose the saved file.'); return; }
    $('file-handoff').hidden = true;
    $('document-review').hidden = false;
    show(data, payload.contentType);
  });
}

function show(data, type) {
  bytes = data;
  contentType = type || 'application/octet-stream';
  accepted = true;
  $('details').textContent = `${bytes.byteLength} bytes, ${contentType}`;
  // Never render user HTML, SVG, scripts or embedded resources. Preview only text.
  $('preview').textContent = new TextDecoder().decode(bytes.slice(0, 16384));
  $('review').disabled = false;
  busy = false;
  reports.step('document received');
  status('Review the document, retention and price before approving.');
}

// A fault, not a choice or a limit the message explains: the app gets its text, because the app
// has the bug report form and this page cannot be seen from there.
let fault = '';
function offerReport(doing, error) {
  reports.failed(doing, error);
  fault = error.expected ? '' : String(error.message || 'Unknown error').slice(0, 300);
  $('report').hidden = !fault;
}
function refused(response, data) {
  const error = new Error(data.message || data.error || `HashBin answered ${response.status}`);
  error.expected = response.status < 500;
  return error;
}
$('report-error').addEventListener('click', () => finish({ error: `HashBin save failed: ${fault}` }));

function finish(result) {
  try { sessionStorage.removeItem(handoffKey); } catch { /* Storage can be disabled. */ }
  if (mode === 'popup') {
    if (!window.opener) throw new Error('The opener connection was lost. Use redirect mode.');
    window.opener.postMessage({ type: 'hashbin:publish:result', state, ...result }, redirectOrigin);
    window.close();
  } else {
    const url = new URL(redirectUri);
    url.hash = new URLSearchParams({ hashbin_publish: state, ...(result.error ? { error: result.error } : { cid: result.cid }) }).toString();
    location.replace(url.href);
  }
}

$('cancel').addEventListener('click', () => finish({ error: 'access_denied' }));
$('retention').addEventListener('input', () => { quote = null; $('approve').disabled = true; $('quote').textContent = 'Review the new price before approving.'; });
$('review').addEventListener('click', async () => {
  reports.step('review price');
  $('review').disabled = true;
  $('retention').disabled = true;
  $('report').hidden = true;
  try {
    await initializeAuth();
    if (!(await getAuthState()).authenticated) await signIn();
    if (!(await getAuthState()).authenticated) throw Object.assign(new Error('Sign in to review this save.'), { expected: true });
    const url = new URL('/api/publish', location.origin);
    url.search = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, retention_months: $('retention').value });
    const response = await authFetch(url, { method: 'POST', headers: { 'content-type': contentType }, body: bytes });
    const data = await response.json();
    if (!response.ok) throw refused(response, data);
    if (!await verifyCID(data.cid, bytes)) throw new Error('Content ID mismatch');
    quote = data;
    const cost = exactCents(data.cost_microdollars, data.cost_cents), price = formatBalance(cost);
    const affordable = exactCents(data.balance_microdollars, data.balance_cents) >= cost;
    $('quote').textContent = `CID: ${data.cid}. Retention: ${data.retention_months} months. Exact price: ${price}. Balance: ${formatBalance(data.balance_cents)}. Approval expires in five minutes.`;
    $('approve').textContent = `Approve this save (${price})`;
    $('approve').disabled = !affordable;
    status(affordable ? 'Approve to pay this exact price and publish these bytes.' : 'Add funds to your HashBin balance before saving.');
  } catch (error) { status(error.message); offerReport('review price', error); }
  finally { $('review').disabled = false; $('retention').disabled = false; }
});
$('approve').addEventListener('click', async () => {
  if (!quote || busy) return;
  reports.step('approve save');
  busy = true;
  $('approve').disabled = true;
  $('review').disabled = true;
  $('retention').disabled = true;
  $('cancel').disabled = true;
  try {
    const response = await authFetch('/api/publish', { method: 'POST', headers: { 'content-type': contentType, 'x-hashbin-approval': quote.approval }, body: bytes });
    const result = await response.json();
    if (!response.ok) throw refused(response, result);
    if (!await verifyCID(result.cid, bytes)) throw new Error('Returned content ID mismatch');
    finish(result);
  } catch (error) { status(error.message + '. Review the price again before retrying.'); offerReport('approve save', error); }
  finally { quote = null; busy = false; $('review').disabled = false; $('retention').disabled = false; $('cancel').disabled = false; }
});

try {
  const response = await fetch('/api/publish/app?' + new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri }));
  if (!response.ok) throw Object.assign(new Error('This app or redirect URI is not registered.'), { expected: response.status < 500 });
  app = await response.json();
  $('app').textContent = `${app.app_name} (${redirectOrigin === 'null' ? redirectUri : redirectOrigin})`;
  $('warnings').textContent = app.origin_warnings.map(warning => `Shared origin: ${warning.origin}. ${warning.apps.length} other registered apps${warning.apps.length ? ' (' + warning.apps.map(other => other.app_name).join(', ') + ')' : ''}. Apps on this origin share storage.`).join(' ');
  if (mode === 'redirect') {
    let payload;
    if (location.hash) {
      payload = JSON.parse(decodeURIComponent(location.hash.slice(1)));
      // Social sign-in may return to this URL in a new navigation. Keep the
      // small redirect handoff first-party; popup handoffs are resent by opener.
      try {
        sessionStorage.setItem(handoffKey, JSON.stringify({ payload, createdAt: Date.now() }));
        history.replaceState(null, '', location.pathname + location.search);
      } catch { /* Preserve the fragment when session storage is unavailable. */ }
    } else {
      const stored = JSON.parse(sessionStorage.getItem(handoffKey) || 'null');
      if (!stored || Date.now() - stored.createdAt > 10 * 60 * 1000) throw Object.assign(new Error('Publish handoff expired. Return to the app and retry.'), { expected: true });
      payload = stored.payload;
    }
    await accept(payload);
  } else {
    window.addEventListener('message', event => {
      if (event.source !== window.opener || event.origin !== redirectOrigin || event.data?.type !== 'hashbin:publish:request') return;
      accept(event.data).catch(error => { status(error.message); reports.failed('receive document', error); });
    });
    if (!window.opener) throw Object.assign(new Error('Popup connection unavailable. Use redirect mode.'), { expected: true });
    window.opener.postMessage({ type: 'hashbin:publish:ready', state }, redirectOrigin);
  }
} catch (error) { status(error.message); reports.failed('open save', error); }
