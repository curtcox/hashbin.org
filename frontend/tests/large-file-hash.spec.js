import { expect, test } from '@playwright/test';
import { generate256tHash } from '../../src/utils/hash256t.js';

test('a file over 1 MiB is hashed in a Web Worker to the CID the server computes', async ({ page }) => {
  const size = 2 * 1024 * 1024 + 3;
  await page.goto('/terms.html');
  const started = page.waitForEvent('worker');
  const result = await page.evaluate(async length => {
    const { generate256tHash: hash } = await import('/js/hash256t.js');
    const progress = [];
    const cid = await hash(new Blob([new Uint8Array(length).fill(7)]), percent => progress.push(percent));
    return { cid, progress };
  }, size);
  expect((await started).url()).toContain('/js/hash-worker.js');
  expect(result).toEqual({ cid: await generate256tHash(new Uint8Array(size).fill(7)), progress: [0, 50, 100] });
});
