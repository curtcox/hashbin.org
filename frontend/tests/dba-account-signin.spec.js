import { test, expect } from '@playwright/test';

// Sign in with devicebasedauth.org (todo/dba_only_accounts.md D1, D4): the button, the callback
// page and the bearer session, with the server's answers stubbed. src/api/dba-signin.test.js covers
// the server side against a fake DBA.

const SESSION = 'hbs_fixture.session.token';

async function fixture(page) {
  const seen = { finish: null, logout: 0, puts: [] };
  let methods = { clerk: true, dba_signin: true, dba_step_up: true };
  await page.route('https://cdn.jsdelivr.net/**', route => route.abort());
  await page.route('**/api/config', route => route.fulfill({ json: { authMode: 'clerk', clerkPublishableKey: 'pk_test_fixture', dba_issuer: 'https://devicebasedauth.org' } }));
  await page.route('**/api/**', async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const signedIn = request.headers().authorization === `Bearer ${SESSION}`;
    if (path === '/api/auth/dba/signin/start') {
      // DBA would return to the callback; skip straight there.
      return route.fulfill({ json: { url: '/auth/dba/callback?code=fixture-code&state=fixture-state', ticket: 'sealed-ticket', expires_in: 600 } });
    }
    if (path === '/api/auth/dba/signin/finish') {
      seen.finish = request.postDataJSON();
      return route.fulfill({ json: { session: SESSION, expires_in: 43200, user_id: 'dba_fixture', created: true, dba_account: 'fixture' } });
    }
    if (!signedIn) return route.fulfill({ status: 401, json: { error: 'AUTH_MISSING' } });
    if (path === '/api/auth/session') return route.fulfill({ json: { user_id: 'dba_fixture', auth_method: 'dba_signin', session_id: 'sis_fixture' } });
    if (path === '/api/auth/logout') { seen.logout++; return route.fulfill({ json: { success: true } }); }
    if (path === '/api/account/sign-in-methods') {
      if (request.method() === 'PUT') { methods = { ...methods, ...request.postDataJSON().methods }; seen.puts.push(methods); }
      return route.fulfill({ json: { methods, current: 'dba_signin', available: { clerk: true, dba_signin: true, dba_step_up: true } } });
    }
    if (path === '/api/balance') return route.fulfill({ json: { balance_cents: 0, balance_microdollars: 0 } });
    return route.fulfill({ json: {} });
  });
  return seen;
}

test('signs in with devicebasedauth.org without Clerk, then sets the ways in', async ({ page }) => {
  const seen = await fixture(page);
  await page.goto('/');
  await page.locator('#dba-account-sign-in-btn').click();
  await expect(page).toHaveURL(/\/account/);
  expect(seen.finish).toEqual({ code: 'fixture-code', state: 'fixture-state', ticket: 'sealed-ticket' });
  expect(await page.evaluate(() => sessionStorage.getItem('hashbin.dbaSignInTicket'))).toBeNull();
  const state = await page.evaluate(async () => (await import('/js/auth-loader.js')).getAuthState());
  expect(state).toMatchObject({ authenticated: true, signInSession: true, user: { id: 'dba_fixture' } });

  await expect(page.locator('#sign-in-methods input[name=dba_signin]')).toBeChecked();
  await expect(page.locator('#sign-in-methods')).toContainText('(you are signed in this way)');
  await page.locator('#sign-in-methods input[name=clerk]').uncheck();
  await page.locator('#sign-in-methods button[type=submit]').click();
  await expect.poll(() => seen.puts.length).toBe(1);
  expect(seen.puts[0]).toEqual({ clerk: false, dba_signin: true, dba_step_up: true });
});

test('the callback treats a code without this tab\'s ticket as linking, not sign-in', async ({ page }) => {
  const seen = await fixture(page);
  await page.goto('/auth/dba/callback?code=x&state=y');
  // Linking needs a signed-in account, so a signed-out visitor is sent to sign in.
  await expect(page).toHaveURL(/return=%2Fauth%2Fdba%2Fcallback/);
  expect(seen.finish).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('hashbin.signInSession'))).toBeNull();
});

test('sign out ends the session at the server', async ({ page }) => {
  const seen = await fixture(page);
  await page.goto('/');
  await page.locator('#dba-account-sign-in-btn').click();
  await expect(page).toHaveURL(/\/account/);
  // Before the page has let the user in, its sign-in gate could redirect ahead of the sign-out.
  await expect(page.locator('#sign-in-methods input[name=dba_signin]')).toBeVisible();
  await page.evaluate(async () => (await import('/js/auth-loader.js')).signOut());
  await expect(page).toHaveURL(/\/$/);
  expect(seen.logout).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('hashbin.signInSession'))).toBeNull();
});
