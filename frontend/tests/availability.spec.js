import { test, expect } from '@playwright/test';

// S23: a 429 from 256t.us links to info.html?cid=…&limited=<reason>#availability.
const cid = 'AAAAAAPoKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKioqKg';
const window7d = { served: 8000, limited: 1900, limited_fraction: 1900 / 9900, limited_by: { allowance: 1800, brake: 0, requester: 100, budget: 0 }, unavailable: 0 };
const availability = { cid, counted_since: '2026-12-01T00:00:00Z', waf_counted: false, lower_bound: true,
  windows: { '24h': { ...window7d, served: 1200, limited: 300, limited_fraction: 0.2 }, '7d': window7d, '30d': window7d, lifetime: window7d },
  allowance: { included_remaining: 0, purchased_remaining: 0, projected_exhaustion_at: null },
  cost_to_cover: { '7d_limited_requests': 1800, price_cents: 1 } };

test('the info page explains a 429 and links to a pre-filled bandwidth purchase', async ({ page }) => {
  await page.route(`**/api/content/${cid}`, route => route.fulfill({ json: { size_bytes: 1000, expires_at: '2027-12-01T00:00:00Z' } }));
  await page.route(`**/api/content/${cid}/availability`, route => route.fulfill({ json: availability }));
  await page.goto(`/info.html?cid=${cid}&limited=allowance#availability`);
  const card = page.locator('#availability');
  await expect(card).toContainText('Your download was rate limited (allowance)');
  await expect(card).toContainText('1,200 served · 300 limited (20%)');
  await expect(card).toContainText('requester: 100');
  await expect(card).toContainText('not counted');
  await expect(card.getByRole('link', { name: /Buy bandwidth/ })).toHaveAttribute('href',
    `/dashboard/uploads/detail?cid=${cid}&requests=1800#purchase-form-card`);
  await expect(card.getByRole('link', { name: 'Use your download budget' })).toHaveAttribute('href', `https://256t.us/a/${cid}`);
});
