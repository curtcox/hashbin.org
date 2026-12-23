import { reports } from './problem-reports.js';

/** Draws the site's header, and starts recording for "Report a problem", which every page with a header has. */
export function renderNavHeader() {
  reports.start();
  const header = document.querySelector('header.nav-header');
  if (!header) return;

  header.innerHTML = `
    <a href="/" class="logo"><img src="/img/hashbin-logo.png" alt="HashBin logo"></a>
    <nav>
      <a href="/dashboard.html" class="auth-only">Dashboard</a>
      <a href="/upload.html"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>Upload</a>
      <a href="/retrieve.html"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Retrieve</a>
      <a href="/docs/"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>Docs</a>
    </nav>
    <div id="auth-section">
      <!-- Auth UI will be rendered here by app.js -->
    </div>
  `;
}
