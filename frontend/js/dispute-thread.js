/**
 * Dispute message threads on /disputes/view.html (task B1). The reporter opens a thread with the
 * appeal token from their report; the uploader opens it signed in and pays a fraction of a cent
 * per message. Messages are private to the two of them and the site's owner.
 */
import { authenticatedFetch } from './utils.js';
import { formatDisputeDate } from './disputes.js';
import { escapeHtml } from './html.js';

const ERRORS = {
  INVALID_APPEAL_TOKEN: 'That token does not match this report.',
  NOT_UPLOADER: 'Only the account that uploaded this content can open this thread as the uploader.',
  MESSAGE_LIMIT_REACHED: 'You have sent the most messages allowed in this thread.',
  MESSAGE_TOO_LONG: 'Messages can be at most 2,000 characters.',
  MESSAGE_REQUIRED: 'Write a message first.',
  DISPUTE_CLOSED: 'This dispute is closed; its thread can be read but not added to.',
  insufficient_balance: 'Your balance is too low to send a message.'
};

let pricePromise;
/** The uploader's price per message, from the live price list. */
function messagePrice() {
  pricePromise ||= fetch('/v1/prices').then(r => r.json()).then(p => p.skus?.dispute_message?.price_microdollars).catch(() => null);
  return pricePromise;
}

/** The thread controls for one dispute (empty for disputes that have no thread). */
export function renderThreadControls(dispute, token) {
  if (dispute.claim_type === 'ncii' || dispute.target_type === 'alias') return '';
  return `
    <details class="dispute-thread" data-dispute="${escapeHtml(dispute.dispute_id)}">
      <summary>Messages between the uploader and the reporter</summary>
      <p class="form-text">Private to the two of them and the site's owner. Neither sees the other's address or account.</p>
      <form class="thread-open" data-party="reporter">
        <label>I reported this: appeal token <input name="appeal_token" autocomplete="off" required value="${escapeHtml(token)}"></label>
        <button type="submit" class="btn btn-secondary btn-sm">Open as reporter</button>
      </form>
      <form class="thread-open" data-party="uploader">
        <button type="submit" class="btn btn-secondary btn-sm">I uploaded this: open as uploader</button>
      </form>
      <div class="thread-body" aria-live="polite"></div>
    </details>`;
}

function renderThread(view, party, price) {
  const items = view.messages.map(m => `<li><strong>${m.from === party ? 'You' : escapeHtml(m.from === 'uploader' ? 'Uploader' : 'Reporter')}</strong>
    <span class="form-text">${escapeHtml(formatDisputeDate(m.at))}</span><div class="dispute-evidence">${escapeHtml(m.text)}</div></li>`).join('');
  const cost = party === 'uploader' && price ? ` Each message costs ${(price / 10_000).toFixed(4)}¢.` : '';
  const compose = view.open && view.remaining[party] > 0
    ? `<form class="thread-send"><label>Message <textarea name="text" maxlength="${view.limits.max_chars}" rows="3" required></textarea></label>
        <p class="form-text">${view.remaining[party]} of ${view.limits.per_party} messages left.${cost}</p>
        <button type="submit" class="btn btn-primary btn-sm">Send</button></form>`
    : `<p class="form-text">${view.open ? 'You have used all your messages.' : 'This dispute is closed.'}</p>`;
  return `${items ? `<ol class="thread-messages">${items}</ol>` : '<p>No messages yet.</p>'}${compose}<p class="thread-result" role="status"></p>`;
}

async function call(cid, disputeId, party, token, text) {
  if (party === 'reporter') {
    return fetch('/api/disputes/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cid, dispute_id: disputeId, appeal_token: token, ...(text === undefined ? {} : { text }) }) });
  }
  const url = `/api/content/${encodeURIComponent(cid)}/disputes/${encodeURIComponent(disputeId)}/messages`;
  return text === undefined ? authenticatedFetch(url) : authenticatedFetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
}

const failure = (response, answer) => ERRORS[answer.error] || (response.status === 401 ? 'Sign in first.' : `That did not work (${answer.error || response.status}).`);

/** Wire the thread controls inside `container` for content `cid`. */
export function attachThreads(container, cid) {
  const state = new WeakMap();
  container.addEventListener('submit', async event => {
    const panel = event.target.closest('.dispute-thread');
    if (!panel) return;
    event.preventDefault();
    const body = panel.querySelector('.thread-body');
    const disputeId = panel.dataset.dispute;
    if (event.target.classList.contains('thread-open')) {
      const party = event.target.dataset.party;
      const token = party === 'reporter' ? event.target.elements.appeal_token.value.trim() : '';
      const response = await call(cid, disputeId, party, token);
      const answer = await response.json().catch(() => ({}));
      if (!response.ok) { body.textContent = failure(response, answer); return; }
      state.set(panel, { party, token });
      for (const form of panel.querySelectorAll('.thread-open')) form.hidden = true;
      // eslint-disable-next-line no-unsanitized/property -- renderThread escapes every field
      body.innerHTML = renderThread(answer, party, party === 'uploader' ? await messagePrice() : null);
      return;
    }
    if (event.target.classList.contains('thread-send')) {
      const { party, token } = state.get(panel) || {};
      if (!party) return;
      const result = body.querySelector('.thread-result');
      const response = await call(cid, disputeId, party, token, event.target.elements.text.value);
      const answer = await response.json().catch(() => ({}));
      if (!response.ok) { result.textContent = failure(response, answer); return; }
      // eslint-disable-next-line no-unsanitized/property -- renderThread escapes every field
      body.innerHTML = renderThread(answer, party, party === 'uploader' ? await messagePrice() : null);
    }
  });
}
