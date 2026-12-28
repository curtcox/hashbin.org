/* global pagesApp, Project, PythonOnline, NotebookOnline */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { writeFile, mkdir } from 'node:fs/promises';
import { EXAMPLE_APPS, OWNED_APPS, ownedAppOrigin } from './owned-apps.mjs';

const browser = await chromium.launch({ executablePath: process.env.OWNED_CHROMIUM_PATH || chromium.executablePath() });
const evidence = [];
try {
  for (const slug of [...Object.keys(OWNED_APPS), ...Object.keys(EXAMPLE_APPS)]) {
    const context = await browser.newContext({ serviceWorkers: 'allow' });
    try {
      const page = await context.newPage(); page.setDefaultTimeout(30000);
      const response = await page.goto(ownedAppOrigin(slug) + '/');
      assert.equal(response.status(), 200, slug);
      assert.match(response.headers()['strict-transport-security'] || '', /includeSubDomains/);
      if (slug === 'pages') {
        await page.waitForSelector('body[data-ready="true"]');
        await page.evaluate(() => pagesApp.setProject(Project.single('<h1>Domain verification</h1><script>console.log("preview eval",eval("1+2"));</script>')));
        const preview = page.frameLocator('#preview').frameLocator('iframe');
        // Previews run on their own origin; offline, the editor's own copy stands in.
        const previewShown = async origin => {
          await preview.getByRole('heading', {name:'Domain verification',exact:true}).waitFor();
          assert.equal(await preview.locator('h1').textContent(), 'Domain verification');
          assert.equal(new URL(await page.locator('#preview').getAttribute('src')).origin, origin);
        };
        await previewShown(ownedAppOrigin('pages-preview'));
        assert.equal(await preview.locator('h1').evaluate(() => self.origin), 'null');
        await page.evaluate(() => { const script = document.createElement('script'); script.textContent = 'globalThis.injected=true'; document.head.append(script); });
        assert.equal(await page.evaluate(() => globalThis.injected), undefined);
        await page.waitForURL(url => url.searchParams.has('compressed') || url.hash.length > 1);
        await page.waitForFunction(() => document.getElementById('offline-status').textContent === 'Available offline');
        await context.setOffline(true); await page.reload(); await page.waitForSelector('body[data-ready="true"]');
        await previewShown(ownedAppOrigin('pages'));
        await context.setOffline(false);
      } else if (slug === 'gripeline') {
        await page.waitForFunction(() => document.getElementById('status').textContent.includes('Checked'));
        await page.locator('#source').fill('a square printf canonical');
        await page.waitForFunction(() => document.getElementById('bash').textContent.includes('printf canonical'));
        assert.equal(await page.locator('#local').isEnabled(), true);
        await page.waitForFunction(() => !document.getElementById('apptron').disabled, null, { timeout: 15000 });
        assert.equal(await page.locator('#apptron').isEnabled(), true);
        assert.equal(context.pages().length, 1);
      } else if (slug === 'slides') {
        await page.waitForSelector('body[data-editor-ready="true"]');
        await page.locator('#preview iframe').first().waitFor();
        assert.equal(await page.locator('meta[name="hashbin-client-id"]').getAttribute('content'), OWNED_APPS.slides.appId);
      } else if (slug === 'notebook') {
        await page.waitForSelector('body[data-ready="true"]');
        assert.equal(await page.locator('meta[name="hashbin-client-id"]').getAttribute('content'), OWNED_APPS.notebook.appId);
        await page.evaluate(() => { NotebookOnline.setSource('```{python}\n21*2\n```\n'); return NotebookOnline.run(); });
        await page.waitForFunction(() => document.querySelector('.cell-output').textContent.trim() === '42', null, { timeout: 90000 });
      } else if (slug === 'gnuplot') {
        await page.waitForFunction(() => /^Rendered in/.test(document.getElementById('status').textContent));
        assert.ok(await page.locator('#preview svg').count());
      } else if (slug === 'python') {
        await page.waitForFunction(() => globalThis.PythonOnline);
        await page.evaluate(() => { PythonOnline.editor.setValue('print("new domain works")', -1); PythonOnline.run(); });
        await page.waitForFunction(() => document.getElementById('output').textContent.includes('new domain works'), null, { timeout: 90000 });
      } else if (slug === 'audio') {
        await page.waitForFunction(() => /^Rendered/.test(document.getElementById('status').textContent), null, { timeout: 90000 });
      } else if (slug === 'manim') {
        await page.locator('#review svg').waitFor();
      } else if (slug === 'modl' || slug === 'diagram') {
        await page.locator('#svg').waitFor();
        await page.locator('#svg g').first().waitFor();
      } else if (slug === 'sheets') {
        await page.goto(ownedAppOrigin(slug) + '/?example=quarto-edge');
        await page.waitForFunction(() => /^Ready/.test(document.getElementById('render-status').textContent), null, { timeout: 100000 });
        const plot = page.locator('#fig-measurements img');
        await plot.waitFor();
        await page.waitForFunction(() => {
          const image = document.querySelector('#fig-measurements img');
          return image && image.complete && image.naturalWidth > 0;
        });
        assert.equal(await page.locator('a[href="#fig-measurements"]').textContent(), 'Figure 1');
      } else if (slug === 'textpad') {
        await page.waitForFunction(() => document.getElementById('account').textContent.includes('Not connected'));
        await page.locator('#editor').fill('New domain text');
        assert.equal(await page.locator('#save').isEnabled(), true);
      } else if (slug === 'todo') {
        await page.locator('#task').fill('Verify the example');
        await page.getByRole('button', { name: 'Add' }).click();
        await page.reload();
        assert.match(await page.locator('#tasks').textContent(), /Verify the example/);
      } else if (slug === 'upload') {
        assert.equal(await page.locator('#client-id').inputValue(), OWNED_APPS.upload.appId);
      }
      evidence.push({ app: slug, origin: ownedAppOrigin(slug), title: await page.title(), status: 'passed' });
      console.log(`PASS ${slug}: HTTPS and live app rendering`);
    } catch (error) {
      evidence.push({ app: slug, origin: ownedAppOrigin(slug), status: 'failed', error: error.message });
      console.error(`FAIL ${slug}: ${error.message}`); process.exitCode = 1;
    } finally { await context.close(); }
  }
} finally {
  await browser.close();
  await mkdir('build-reports/owned-apps', { recursive: true });
  await writeFile('build-reports/owned-apps/live-verification.json', JSON.stringify({ checkedAt: new Date().toISOString(), apps: evidence }, null, 2));
}
