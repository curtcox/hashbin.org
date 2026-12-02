/**
 * The content page's "Where it came from" card: devicebasedauth.org provenance statements the
 * publisher attached (GET /api/content/:cid/provenance) and the notes their publish steps wrote
 * (GET /api/content/:cid/notes). Everything here comes from publishers or their models, so it is
 * written with textContent only, and `publisher` sources are shown as claims, never as verified.
 */

const SOURCE_LABELS = {
  upload: () => 'Uploaded',
  'github.actions': s => `Built by GitHub Actions in ${s.repository} at ${short(s.sha)} (run ${s.run_id})`,
  'github.commit': s => `From ${s.repository}${s.path ? `/${s.path}` : ''} at ${short(s.sha)}`,
  'github.release': s => `From ${s.repository} release ${s.tag}${s.asset ? ` (${s.asset})` : ''}`,
  'github.gist': s => `From gist ${s.gist_id} at revision ${short(s.revision)}`
};
const short = v => String(v || '').slice(0, 7);
const HOW = { proxy: 'fetched by devicebasedauth.org', workload: 'proved by a workload credential devicebasedauth.org verified', publisher: 'as the publisher says' };

/** One line describing a statement, e.g. "Built by GitHub Actions in alice/site at a94a8fe (run 42)". */
export function describeSource(view) {
  const label = SOURCE_LABELS[view.kind];
  if (label) return label(view.source || {});
  const made = view.made_with ? `Made with ${view.made_with}` : `From ${view.kind}`;
  return view.source?.url ? `${made} (${view.source.url})` : made;
}

/** How DBA knows it, in words. */
export const describeAssertion = view => HOW[view.asserted_by] || 'unknown';

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/** The publish-step notes (src/services/publish-steps.js stepNote shapes) as [label, text] rows. */
export function noteLines(notes) {
  const lines = [
    ['Title', notes.metadata?.title],
    ['Summary', notes.summary?.summary],
    ['Alt text', notes.alt_text?.alt_text],
    ['Keywords', Array.isArray(notes.metadata?.keywords) ? notes.metadata.keywords.join(', ') : null],
    [`Translation${notes.translation?.language ? ` (${notes.translation.language})` : ''}`, notes.translation?.text]
  ];
  return lines.filter(([, v]) => typeof v === 'string' && v);
}

/** Fill `card` (hidden until there is something to show) for `cid`. */
export async function renderProvenance(card, cid, fetcher = fetch) {
  const id = encodeURIComponent(cid);
  const [provenance, notes] = await Promise.all([
    fetcher(`/api/content/${id}/provenance`).then(r => (r.ok ? r.json() : null)).catch(() => null),
    fetcher(`/api/content/${id}/notes`).then(r => (r.ok ? r.json() : null)).catch(() => null)
  ]);
  const statements = provenance?.statements || [];
  const lines = notes?.notes ? noteLines(notes.notes) : [];
  if (!statements.length && !lines.length) return false;
  card.replaceChildren(el('h3', 'Where it came from'));
  for (const view of statements) {
    const item = el('div', undefined, 'provenance-item');
    item.append(el('p', describeSource(view), 'provenance-source'));
    const how = el('p', `${describeAssertion(view)}${view.source_verified ? '' : ' (not verified)'} · signed by devicebasedauth.org ${new Date(view.signed_at * 1000).toISOString().slice(0, 10)}`, 'form-text');
    item.append(how);
    card.append(item);
  }
  if (lines.length) {
    const by = notes.written_by ? ` (written by ${notes.written_by.model}, chosen by the publisher)` : '';
    card.append(el('h4', `Publisher’s notes${by}`));
    const list = el('dl', undefined, 'provenance-notes');
    for (const [k, v] of lines) { list.append(el('dt', k)); list.append(el('dd', v)); }
    card.append(list);
  }
  card.style.display = '';
  return true;
}
