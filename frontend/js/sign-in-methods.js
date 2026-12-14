/**
 * Account Settings → Ways to sign in (todo/dba_only_accounts.md D3): turn Clerk, Sign in with
 * devicebasedauth.org, or step-up device grants off for this account. At least one stays on.
 */

import { authenticatedFetch, handleApiError, showToast } from '/js/utils.js';

const LABELS = {
  clerk: 'Google or GitHub (through Clerk)',
  dba_signin: 'Sign in with devicebasedauth.org',
  dba_step_up: 'Device credentials with hashbin:account, approved on another device each time'
};

/** Show the methods as checkboxes and save changes. */
export async function mountSignInMethods() {
  const form = document.getElementById('sign-in-methods');
  const status = document.getElementById('sign-in-methods-status');
  if (!form || !status) return;
  let loaded;
  try {
    const response = await authenticatedFetch('/api/account/sign-in-methods');
    await handleApiError(response);
    loaded = await response.json();
  } catch (error) {
    status.textContent = `Could not load sign-in methods: ${error.message}`;
    return;
  }
  form.replaceChildren();
  for (const [name, label] of Object.entries(LABELS)) {
    const row = document.createElement('label');
    row.className = 'account-checkbox-row';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.name = name;
    box.checked = loaded.methods[name] !== false;
    box.disabled = loaded.available?.[name] === false;
    const text = document.createElement('span');
    text.textContent = loaded.current === name ? `${label} (you are signed in this way)` : label;
    row.append(box, text);
    form.append(row);
  }
  const save = document.createElement('button');
  save.type = 'submit';
  save.className = 'btn btn-secondary';
  save.textContent = 'Save';
  form.append(save);
  status.textContent = '';
  form.onsubmit = async event => {
    event.preventDefault();
    const methods = Object.fromEntries([...form.querySelectorAll('input[type=checkbox]')].map(box => [box.name, box.checked]));
    save.disabled = true;
    try {
      const response = await authenticatedFetch('/api/account/sign-in-methods', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ methods })
      });
      await handleApiError(response);
      showToast('Sign-in methods saved', 'success');
      // Turning off the way you signed in ends this session.
      if (!methods[loaded.current]) window.location.replace('/');
    } catch (error) {
      status.textContent = error.message;
    } finally {
      save.disabled = false;
    }
  };
}
