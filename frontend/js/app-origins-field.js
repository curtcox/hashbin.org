/**
 * The app_origins field (task B25, todo/agent_app_registration.md): where the owner names the
 * HTTPS origins a credential with apps:register may register apps on, and accepts any of them
 * that are shared (a host such as github.io, or other apps already there). Used by the API key
 * form and the OAuth consent page. Built with textContent only.
 */

/** Whether `value` is an origin such as https://example.github.io, written exactly. */
export function isExactHttpsOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value;
  } catch {
    return false;
  }
}

/** Origins from text, one per line or separated by spaces or commas; duplicates dropped. */
export function parseOrigins(text) {
  return [...new Set(String(text || '').split(/[\s,]+/).map(entry => entry.trim().replace(/\/$/, '')).filter(Boolean))];
}

/**
 * Render the field into `container`.
 * @param {HTMLElement} container Where the field goes
 * @param {{ initial?: string[], fetchWarnings: (origins: string[]) => Promise<Array<{origin: string, known_shared_host: boolean, apps: Array<{app_name: string}>}>> }} options Origins to start with, and how to look up which are shared
 * @returns {{ read: () => { origins: string[], acknowledged: string[], error: string|null }, setVisible: (visible: boolean) => void }}
 */
export function appOriginsField(container, { initial = [], fetchWarnings }) {
  const wrapper = document.createElement('div');
  wrapper.className = 'app-origins-field';
  const label = document.createElement('label');
  label.className = 'form-label';
  label.textContent = 'Origins its apps may use (one per line) *';
  const input = document.createElement('textarea');
  input.className = 'form-input';
  input.rows = 2;
  input.placeholder = 'https://you.github.io';
  input.value = initial.join('\n');
  label.append(input);
  const help = document.createElement('p');
  help.className = 'form-help hint';
  help.textContent = 'Every redirect URI of an app registered this way must be on one of these HTTPS origins. ' +
    'It can register new apps there, never change or delete them; client IDs are public and spend nothing until a user approves.';
  const warnings = document.createElement('div');
  warnings.className = 'app-origins-warnings';
  const error = document.createElement('span');
  error.className = 'form-error hidden';
  wrapper.append(label, help, warnings, error);
  container.append(wrapper);

  let checked = '';
  async function refresh() {
    const origins = parseOrigins(input.value).filter(isExactHttpsOrigin);
    const key = origins.join(' ');
    if (key === checked) return;
    checked = key;
    const previous = new Set([...warnings.querySelectorAll('input:checked')].map(box => box.value));
    warnings.replaceChildren();
    if (!origins.length) return;
    let list = [];
    try {
      list = await fetchWarnings(origins);
    } catch {
      list = origins.filter(origin => /\.(github|gitlab)\.io$/.test(new URL(origin).hostname)).map(origin => ({ origin, known_shared_host: true, apps: [] }));
    }
    if (key !== checked) return;
    for (const warning of list) {
      const note = document.createElement('label');
      note.className = 'checkbox-container';
      note.setAttribute('role', 'note');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.value = warning.origin;
      box.checked = previous.has(warning.origin);
      const text = document.createElement('span');
      const strong = document.createElement('strong');
      strong.textContent = warning.origin;
      const others = warning.apps?.length ? ` It already hosts ${warning.apps.length} other HashBin app${warning.apps.length === 1 ? '' : 's'}: ${warning.apps.map(app => app.app_name).join(', ')}.` : '';
      text.append(strong, ` is shared${warning.known_shared_host ? ' by everyone who publishes on that host' : ''}.${others} Any page there can read the storage of apps registered on it. Tick to accept this for apps registered with this access. `);
      const guide = document.createElement('a');
      guide.href = '/docs/browser-client-safety';
      guide.textContent = 'Browser client safety guide';
      text.append(guide);
      note.append(box, text);
      warnings.append(note);
    }
  }
  input.addEventListener('change', refresh);
  input.addEventListener('blur', refresh);
  if (initial.length) refresh();

  return {
    read() {
      const origins = parseOrigins(input.value);
      const bad = origins.find(origin => !isExactHttpsOrigin(origin));
      let message = null;
      if (!origins.length) message = 'Name at least one https origin, such as https://you.github.io';
      else if (bad) message = `${bad} is not an https origin (scheme and host only, no path)`;
      else if (origins.length > 20) message = 'Name at most 20 origins';
      error.textContent = message || '';
      error.classList.toggle('hidden', !message);
      const acknowledged = [...warnings.querySelectorAll('input:checked')].map(box => box.value).filter(origin => origins.includes(origin));
      return { origins, acknowledged, error: message };
    },
    setVisible(visible) {
      wrapper.hidden = !visible;
    }
  };
}
