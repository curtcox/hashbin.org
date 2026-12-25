import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Pages that show an account's own data: auth-gate.js sends signed-out visitors home.
const SIGNED_IN_PAGES = [
  'api-keys.html', 'api-keys-create.html', 'api-keys-detail.html', 'dashboard.html', 'deposit.html',
  'transactions.html', 'upload.html', 'dashboard/uploads/index.html', 'dashboard/suppliers/index.html',
];

it.each(SIGNED_IN_PAGES)('%s asks for a signed-in user in the page, not by a meta redirect', name => {
  const html = readFileSync(`frontend/${name}`, 'utf8');
  expect(html).toMatch(/import \{ requireAuth \} from '\.?\/js\/auth-gate\.js'/);
  expect(html).toMatch(/^\s*(await )?requireAuth\(\);/m);
  expect(html).not.toMatch(/<meta[^>]*http-equiv[^>]*refresh/i);
});
