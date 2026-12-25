/** The upload detail page (/dashboard/uploads/{cid}), shared by its cards. */
import { validate256tCID } from './hash256t.js';

/** @returns {string|null} The CID the page is about, from `?cid=` or its path */
export function cidFromPage() {
  const fromQuery = new URLSearchParams(window.location.search).get('cid');
  if (fromQuery && validate256tCID(fromQuery)) return fromQuery;
  const parts = window.location.pathname.split('/').filter(Boolean);
  const candidate = parts[0] === 'dashboard' && parts[1] === 'uploads' ? parts[2] : null;
  return candidate && !candidate.endsWith('.html') && validate256tCID(candidate) ? candidate : null;
}
