// "Report a problem" (docs/problem-reports.md): SubEtha is faked, and opens each report as its owner would.
import { test, expect } from '@playwright/test';
import { reportsOwner } from '../../test-utils/reports-relay.js';

const RELAY = 'https://subetha.us/v1/reports';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
const DRAFT = 'an unpublished confession';
const ACCOUNT = 'harriet-lakehouse';

async function setup(page, { topic = true, signedIn = false } = {}) {
  const owner = await reportsOwner(); const requests = [];
  await page.route('**/api/config', route => route.fulfill({
    json: { authMode: 'local', isLocalMode: true, build: 'abc123', problem_reports: topic ? owner.settings : null }
  }));
  await page.route('https://subetha.us/**', async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    requests.push(request.url());
    return route.fulfill({ status: 201, headers: CORS, json: await owner.take(request.postDataJSON()) });
  });
  if (signedIn) {
    await page.addInitScript(userId => localStorage.setItem('hashbin.localAuthUser', JSON.stringify({ userId })), ACCOUNT);
    await page.route('**/api/balance', route => route.fulfill({ json: { balance_cents: 43719 } }));
  }
  return { owner, requests };
}

/** Sends what the dialog shows, and returns it once the owner has opened the same text. */
async function sendReport(page, owner) {
  const shown = await page.locator('dialog pre').textContent();
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByRole('heading', { name: 'Report sent' })).toBeVisible();
  expect(owner.reports).toEqual([{ topic: owner.settings.topic, text: shown }]);
  return JSON.parse(shown);
}

test('a report can be sent signed out, and nothing is requested before Send', async ({ page }) => {
  const { owner, requests } = await setup(page);
  await page.goto('/retrieve?cid=AAAAAAAbYW4gdW5wdWJsaXNoZWQ#hbs_secretsecret');
  await page.getByRole('button', { name: 'Report a problem' }).click();
  await expect(page.locator('dialog')).toContainText('deleted after 14 days');
  await page.getByLabel('What went wrong? (optional)').fill('I paid $12.34 twice');
  expect(requests).toEqual([]);
  const report = await sendReport(page, owner);
  expect(report).toMatchObject({ app: 'HashBin', page: '/retrieve', note: 'I paid $12.34 twice' });
  expect(owner.reports[0].text).not.toMatch(/AAAAAAAb|secretsecret/);
  expect(requests).toEqual([RELAY]);
});

test('without a topic there is no button and no offer', async ({ page }) => {
  const { requests } = await setup(page, { topic: false });
  await page.goto('/');
  await expect(page.locator('#dba-account-sign-in-btn')).toBeVisible();
  await page.evaluate(() => { setTimeout(() => { throw new Error('broken'); }); });
  await page.waitForTimeout(300);
  await expect(page.locator('#report-problem')).toHaveCount(0);
  await expect(page.locator('[data-subetha-report]')).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('a failed upload brings an offer, without the file, its content id, the account or the money', async ({ page }) => {
  const { owner, requests } = await setup(page, { signedIn: true });
  let asked;
  await page.route('**/api/content/*/exists', route => { asked = route.request().url(); return route.fulfill({ json: { exists: false } }); });
  await page.route('**/api/content', route => route.fulfill({ status: 503, json: { error: 'tally_unavailable', message: `Could not charge $437.19 for "${DRAFT}"` } }));
  await page.goto('/upload');
  await expect(page.locator('#current-balance')).toHaveText('$437.19');
  await page.locator('#file-input').setInputFiles([{ name: 'resignation letter.txt', mimeType: 'text/plain', buffer: Buffer.from(DRAFT) }]);
  await page.getByRole('button', { name: 'Upload 1 File', exact: true }).click();
  await page.getByRole('button', { name: 'Report it…' }).click();
  expect(requests).toEqual([]);
  const report = await sendReport(page, owner);
  expect(report.steps.map(step => step.what)).toContain('upload');
  expect(report.requests).toContainEqual(expect.objectContaining({ method: 'POST', path: '/api/content', status: 503, code: 'tally_unavailable' }));
  expect(report.requests).toContainEqual(expect.objectContaining({ path: '/api/content/*/exists', status: 200 }));
  const cid = asked.split('/').at(-2);
  for (const secret of [cid, DRAFT, 'resignation', '437', '43719', ACCOUNT, 'balance_cents']) expect(owner.reports[0].text, secret).not.toContain(secret);
});

test('a refused sign-in brings an offer', async ({ page }) => {
  const { owner } = await setup(page);
  await page.route('**/api/auth/dba/signin/start', route => route.fulfill({ status: 403, json: { error: 'dba_refused', ticket: 'tkt_4242secret' } }));
  await page.goto('/');
  await page.locator('#dba-account-sign-in-btn').click();
  await page.getByRole('button', { name: 'Report it…' }).click();
  const report = await sendReport(page, owner);
  expect(report.steps.map(step => step.what)).toContain('sign in with devicebasedauth.org');
  expect(report.requests).toContainEqual(expect.objectContaining({ path: '/api/auth/dba/signin/start', status: 403, code: 'dba_refused' }));
  expect(owner.reports[0].text).not.toContain('4242secret');
});

test('a publishing approval that fails reports neither the document nor the app that sent it', async ({ page }) => {
  const { owner } = await setup(page, { signedIn: true });
  await page.route('**/api/publish/app?*', route => route.fulfill({ json: { app_name: 'Diary of Omar', origin_warnings: [] } }));
  await page.route('**/api/publish?*', route => route.fulfill({ status: 500, json: { error: 'internal_error', message: `Broke at ${DRAFT}` } }));
  const query = new URLSearchParams({ client_id: 'client-omar', redirect_uri: 'https://omar.example/cb', state: 'state-omar', mode: 'redirect' });
  const payload = { state: 'state-omar', encoding: 'base64url', bytes: Buffer.from(DRAFT).toString('base64url'), contentType: 'text/plain' };
  await page.goto(`/publish?${query}#${encodeURIComponent(JSON.stringify(payload))}`);
  await expect(page.locator('#preview')).toHaveText(DRAFT);
  await page.locator('#review').click();
  await page.getByRole('button', { name: 'Report it…' }).click();
  const report = await sendReport(page, owner);
  expect(report.page).toBe('/publish');
  expect(report.steps.map(step => step.what)).toEqual(expect.arrayContaining(['document received', 'review price', 'failed']));
  expect(report.requests).toContainEqual(expect.objectContaining({ method: 'POST', path: '/api/publish', status: 500, code: 'internal_error' }));
  expect(owner.reports[0].text).not.toMatch(new RegExp(`omar|confession|${payload.bytes}|${ACCOUNT}`, 'i'));
});
