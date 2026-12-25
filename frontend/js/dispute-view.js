/**
 * Dispute detail page (/disputes/view.html?cid=...)
 * Shows every dispute filed against one CID, newest first
 */

import { authenticatedFetch } from './utils.js';
import { attachThreads, renderThreadControls } from './dispute-thread.js';
import {
  NCII_CLAIM_TYPE,
  claimTypeLabel,
  decisionText,
  disputeDeadlineText,
  formatDisputeDate,
  isActiveStatus,
  isHttpsUrl,
  statusLabel
} from './disputes.js';
import { escapeHtml } from './html.js';

const cid = new URLSearchParams(window.location.search).get('cid') || '';
const historyEl = document.getElementById('dispute-history');
const errorEl = document.getElementById('view-error');

function showError(message) {
  historyEl.innerHTML = '';
  errorEl.textContent = message;
  errorEl.classList.remove('hidden');
}

function renderEvidenceLinks(urls) {
  const safe = (urls || []).filter(isHttpsUrl);
  if (safe.length === 0) return '';
  const items = safe
    .map(url => `<li><a href="${escapeHtml(url)}" rel="nofollow noopener noreferrer ugc" target="_blank">${escapeHtml(url)}</a></li>`)
    .join('');
  return `<h4>Supporting links</h4><ul>${items}</ul>`;
}

// The reporter's appeal token arrives in the fragment from the report form, never sent to a server
const fragmentToken = new URLSearchParams(window.location.hash.slice(1)).get('appeal_token') || '';

function renderDecisions(dispute) {
  const decisions = dispute.decisions || [];
  if (decisions.length === 0) return '';
  const items = decisions.map(d => `<li>${escapeHtml(decisionText(d))}</li>`).join('');
  const last = decisions[decisions.length - 1];
  let appeal = '';
  if ((dispute.status === 'upheld' || dispute.status === 'denied') && !last.appealed_at) {
    const reporter = dispute.status === 'denied';
    const who = reporter ? 'If you filed this report, you' : 'If you uploaded this content, you';
    appeal = `
      <form class="appeal-form" data-dispute="${escapeHtml(dispute.dispute_id)}" data-party="${reporter ? 'reporter' : 'uploader'}">
        <p>${who} can appeal once before ${escapeHtml(formatDisputeDate(dispute.final_after))}; the next tier then decides${reporter ? ' and the content is blocked again meanwhile' : ''}.${reporter ? '' : ' Sign in first.'}</p>
        ${reporter ? `<label>Appeal token <input name="appeal_token" required autocomplete="off" value="${escapeHtml(fragmentToken)}"></label>` : ''}
        <label>Why the decision is wrong <textarea name="reason" maxlength="1000" rows="3"></textarea></label>
        <button type="submit" class="btn btn-secondary">Appeal</button>
        <p class="appeal-result" role="status"></p>
      </form>`;
  }
  return `<h4>Decisions</h4><ul class="dispute-decisions">${items}</ul>${appeal}`;
}

async function submitAppeal(form) {
  const result = form.querySelector('.appeal-result');
  const reason = form.elements.reason.value.trim() || undefined;
  const reporter = form.dataset.party === 'reporter';
  const body = reporter
    ? { cid, dispute_id: form.dataset.dispute, appeal_token: form.elements.appeal_token.value.trim(), reason }
    : { dispute_id: form.dataset.dispute, reason };
  const send = reporter ? fetch : authenticatedFetch;
  const url = reporter ? '/api/disputes/appeal' : `/api/content/${encodeURIComponent(cid)}/disputes/appeal`;
  try {
    const response = await send(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) {
      const messages = { INVALID_APPEAL_TOKEN: 'That appeal token does not match this report.', NOT_UPLOADER: 'Only the account that uploaded this content can appeal.', APPEAL_WINDOW_CLOSED: 'The appeal window has closed.', ALREADY_APPEALED: 'This decision was already appealed.' };
      result.textContent = messages[answer.error] || (response.status === 401 ? 'Sign in to appeal.' : `The appeal failed (${answer.error || response.status}).`);
      return;
    }
    result.textContent = 'Appeal received. The next tier will decide.';
    setTimeout(load, 1500);
  } catch {
    result.textContent = 'The appeal could not be sent. Try again.';
  }
}

attachThreads(historyEl, cid);

historyEl.addEventListener('submit', event => {
  const form = event.target.closest('.appeal-form');
  if (!form) return;
  event.preventDefault();
  submitAppeal(form);
});

function renderDispute(dispute) {
  const status = dispute.status || 'open';
  const resolution = dispute.resolution_reason
    ? `<dt>Resolution</dt><dd>${escapeHtml(dispute.resolution_reason)}</dd>`
    : '';
  const closed = dispute.closed_at
    ? `<dt>Closed</dt><dd>${escapeHtml(formatDisputeDate(dispute.closed_at))}</dd>`
    : `<dt>Ends</dt><dd>${escapeHtml(disputeDeadlineText(dispute))}</dd>`;
  // The API withholds intimate image reports' details from everyone but administrators
  const details = dispute.claim_type === NCII_CLAIM_TYPE
    ? '<p class="dispute-evidence">The details of intimate image reports are private. See <a href="/take-it-down.html">how these reports are handled</a>.</p>'
    : `<h4>Reporter's explanation</h4>
      <div class="dispute-evidence">${escapeHtml(dispute.evidence)}</div>
      ${renderEvidenceLinks(dispute.evidence_urls)}`;

  return `
    <section class="card dispute-detail ${isActiveStatus(status) ? 'dispute-banner' : ''}" style="margin-bottom: 1.5rem;">
      <div class="dispute-header">
        <h2 style="margin: 0;">${escapeHtml(claimTypeLabel(dispute.claim_type))}</h2>
        <span class="dispute-badge status-${escapeHtml(status)}">${escapeHtml(dispute.target_type === 'alias' && status === 'closed_deleted' ? 'Alias suspended or reclaimed' : statusLabel(status))}</span>
      </div>
      <dl>
        <dt>Reference</dt><dd><code>${escapeHtml(dispute.dispute_id)}</code></dd>
        <dt>Filed</dt><dd>${escapeHtml(formatDisputeDate(dispute.created_at))}</dd>
        ${closed}
        ${resolution}
      </dl>
      ${details}
      ${renderDecisions(dispute)}
      ${renderThreadControls(dispute, fragmentToken)}
    </section>
  `;
}

async function load() {
  const alias = cid.startsWith('@') ? cid.slice(1) : null;
  if (alias ? !/^[a-z0-9](?:[a-z0-9._-]{0,61}[a-z0-9])?$/.test(alias) || alias.includes('..') : !/^[A-Za-z0-9_-]{8,94}$/.test(cid)) {
    showError('No valid content ID was provided.');
    return;
  }

  document.getElementById('cid-display').textContent = cid;
  document.getElementById('content-info-link').href = alias ? `/aliases/view.html?name=${encodeURIComponent(alias)}` : `/info.html?cid=${encodeURIComponent(cid)}`;
  if (alias) document.getElementById('content-info-link').textContent = 'Alias info';

  try {
    const response = await fetch(alias ? `/api/aliases/${encodeURIComponent(alias)}/disputes` : `/api/content/${encodeURIComponent(cid)}/disputes`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    const disputes = [...(data.disputes || [])]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));

    const hasActive = disputes.some(d => isActiveStatus(d.status));
    const reportLink = document.getElementById('report-link');
    reportLink.href = alias ? `/disputes/submit.html?target_type=alias&name=${encodeURIComponent(alias)}` : `/disputes/submit.html?cid=${encodeURIComponent(cid)}`;
    reportLink.classList.toggle('hidden', hasActive);
    // An intimate image report replaces any other open dispute, so it is always available
    const nciiLink = document.getElementById('ncii-report-link');
    nciiLink.href = `/disputes/submit.html?cid=${encodeURIComponent(cid)}&reason=${NCII_CLAIM_TYPE}`;
    nciiLink.classList.toggle('hidden', Boolean(alias) || disputes.some(d => isActiveStatus(d.status) && d.claim_type === NCII_CLAIM_TYPE));

    // eslint-disable-next-line no-unsanitized/property -- renderDispute escapes every field
    historyEl.innerHTML = disputes.length === 0
      ? '<p class="dispute-empty">No disputes have been filed for this content.</p>'
      : disputes.map(renderDispute).join('');
  } catch (error) {
    console.error('Failed to load disputes:', error);
    showError('Unable to load disputes for this content right now.');
  }
}

load();
