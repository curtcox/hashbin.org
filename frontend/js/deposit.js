/**
 * Add Funds page: money is kept by tally (shared with devicebasedauth.org, cronly.org and
 * subetha.us), so the page links there. In local mode it also adds play money to the local tally.
 */

import { authenticatedFetch, showToast } from './utils.js';

async function init() {
  const config = await fetch('/api/config').then(r => r.json()).catch(() => ({}));
  const link = document.getElementById('topup-link');
  if (link && config.topup_url) link.href = config.topup_url;
  if (!config.isLocalMode) return;

  const form = document.getElementById('dev-deposit-form');
  const amount = document.getElementById('amount');
  const done = document.getElementById('success-message');
  const error = document.getElementById('error-message');
  form.classList.remove('hidden');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    error.classList.add('hidden');
    // Whole cents from the typed dollars, without floating-point arithmetic.
    const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(amount.value.trim());
    const cents = match ? Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0')) : 0;
    if (!cents) { error.textContent = 'Enter an amount such as 10.00'; error.classList.remove('hidden'); return; }
    const response = await authenticatedFetch('/api/balance/dev-deposit', { method: 'POST', body: JSON.stringify({ amount_cents: cents }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) { error.textContent = body.message || body.error || 'Could not add play money'; error.classList.remove('hidden'); return; }
    done.textContent = `Added. Your HashBin allowance is now $${Math.floor(body.balance_cents / 100)}.${String(body.balance_cents % 100).padStart(2, '0')}.`;
    done.classList.remove('hidden');
    showToast('Play money added', 'success');
  });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
