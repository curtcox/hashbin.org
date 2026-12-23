/**
 * /auth/dba/callback: devicebasedauth.org returns here with ?code&state (or ?error) after the
 * user approves signing in (frontend/js/dba-signin.js) or linking. The server holds the matching state and PKCE verifier, so this page
 * only forwards what it was given, then goes back to the account page.
 */

import { requireAuth } from '/js/auth-gate.js';
import { authenticatedFetch } from '/js/utils.js';
import { renderNavHeader } from '/js/nav-header.js';
import { reports } from '/js/problem-reports.js';
import { finishDbaSignIn, signInPending } from '/js/dba-signin.js';

const status = document.getElementById('dba-callback-status');
const params = new URLSearchParams(window.location.search);
const body = {};
for (const name of ['code', 'state', 'error']) if (params.has(name)) body[name] = params.get(name);
// Keep the one-time code out of history and out of any later page's Referer.
window.history.replaceState(null, '', window.location.pathname);

renderNavHeader();
// Signing in (started from the sign-in buttons) rather than linking (started from Account Settings)
if (signInPending()) {
  document.querySelector('h1').textContent = 'Signing in with devicebasedauth.org';
  status.textContent = 'Finishing sign-in…';
  try {
    const { created } = await finishDbaSignIn(body);
    status.textContent = created ? 'Your HashBin account is ready. Opening Account Settings…' : 'Signed in. Opening Account Settings…';
    window.location.replace(created ? '/account?welcome=dba' : '/account');
  } catch (error) {
    status.textContent = error.message;
    reports.failed('finish sign-in', error);
  }
} else if (await requireAuth()) {
  try {
    if (!body.state) throw new Error('This page needs the response from devicebasedauth.org. Start linking from Account Settings.');
    const response = await authenticatedFetch('/api/auth/dba/link/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || result.error || `Linking failed (HTTP ${response.status})`);
    status.textContent = `Linked devicebasedauth.org account ${result.account}. Returning to Account Settings…`;
    window.location.replace('/account?dba=linked#dba');
  } catch (error) {
    status.textContent = error.message;
    reports.failed('link account', error);
  }
}
