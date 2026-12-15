import { requireAuth } from '/js/auth-gate.js';
import { authenticatedFetch, handleApiError } from '/js/utils.js';
import { renderNavHeader } from '/js/nav-header.js';

renderNavHeader();
await requireAuth();
const form = document.getElementById('circle-form'), status = document.getElementById('circle-status');
const review = document.getElementById('circle-review'), details = document.getElementById('circle-details');
const text = document.getElementById('circle-draft'), gate = document.getElementById('circle-gate');
let selected = null, generation = 0;
const read = async (path, options) => {
  const response = await authenticatedFetch(path, options); await handleApiError(response); return response.json();
};
const clear = () => { generation++; selected = null; review.hidden = true; text.value = ''; details.replaceChildren(); };
gate.addEventListener('input', clear);
function showDraft(value, chosen) {
  const d = value.draft;
  if (!d || d.service_account !== value.account_id || d.gate !== chosen || !Number.isSafeInteger(d.price_microdollars) || d.price_microdollars < 0) throw new Error('The exact draft was not confirmed.');
  selected = { version: 1, service: 'hashbin.org', binding: d.id, gate: d.gate, account_id: d.service_account,
    dba_account: d.account, issuer: d.issuer, price_microdollars: d.price_microdollars, scopes: d.scopes };
  for (const [label, value] of Object.entries({ 'HashBin account': d.service_account, 'Original DBA account': d.account, 'Circle gate': d.gate,
    'Binding ID': d.id, 'Initial binding fee (micro-dollars)': d.price_microdollars, 'Protected actions': 'Publishing and retention extension' })) {
    const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = label; dd.textContent = String(value); details.append(dt, dd);
  }
  text.value = JSON.stringify(selected, null, 2); review.hidden = false;
}
form.addEventListener('submit', async event => {
  event.preventDefault(); clear();
  const token = generation, chosen = gate.value.trim(), submit = form.querySelector('button'); submit.disabled = true;
  try {
    const value = await read('/api/account/circle/prepare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ gate: chosen }) });
    if (generation !== token || gate.value.trim() !== chosen) return;
    showDraft(value, chosen);
    status.textContent = 'Prepared here. No binding fee was charged. Review and turn on separately in P2PMFA.';
  } catch (error) { if (generation === token) status.textContent = error.message || 'Preparation was not confirmed.'; }
  finally { submit.disabled = false; }
});
document.getElementById('circle-download').addEventListener('click', () => {
  if (!selected) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(selected, null, 2) + '\n'], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = `p2pmfa-circle-${selected.binding}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
try {
  const saved = await read('/api/account/circle');
  if (generation === 0) {
    if (saved.draft) { gate.value = saved.draft.gate; showDraft(saved, saved.draft.gate); }
    status.textContent = saved.available ? saved.binding && saved.binding.state !== 'released' ? 'This account already has a pending or active binding. Open its saved draft in P2PMFA to review it.' : 'Ready to prepare. Nothing has been sent to DBA.' : 'Account-circle activation is not available on this server.';
    if (!saved.available) form.hidden = true;
  }
} catch (error) { if (generation === 0) status.textContent = error.message || 'Account status was not confirmed.'; }
