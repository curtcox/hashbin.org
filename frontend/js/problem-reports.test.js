// What a problem report holds, opened as its owner would. The pages are tested in tests/problem-reports.spec.js.
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';
import { apiRoutes } from '../../src/api-routes.js';
import { reportsOwner } from '../../test-utils/reports-relay.js';
import { createReports, ownPath, WORDS } from './problem-reports.js';

async function setup() {
  const owner = await reportsOwner(); const requests = [];
  const fetch = async (url, init) => { requests.push(url); return Response.json(await owner.take(JSON.parse(init.body)), { status: 201 }); };
  const reports = createReports({ options: { fetch, storage: null } });
  return {
    reports, requests,
    on: () => reports.configure({ build: 'abc123', problem_reports: owner.settings }),
    send: async note => { await reports.send(reports.build(note)); return owner.reports.at(-1).text; }
  };
}

it('knows the words of every route and page, so that a report says which failed', () => {
  const pages = dir => readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return ['docs', 'sdk', 'tests', 'docs-kit', 'mcp'].includes(name) ? [] : pages(path);
    return name.endsWith('.html') && name !== 'sfwa-markdown-editor.html' ? [relative('frontend', path).replace(/\.html$/, '')] : [];
  });
  // A pattern's fixed parts: /^\/api\/aliases\/([^/]+)\/(claim|renew)$/ has api, aliases, claim and renew.
  const parts = path => path instanceof RegExp ? path.source.replace(/^\^|\$$/g, '').replace(/\[\^[^\]]*\]\+?/g, '').split(/\\\/|[(|)?:]/) : path.split('/');
  const routes = apiRoutes().flatMap(route => String(route.path).startsWith('/.well-known') ? [] : parts(route.path));
  const words = [...routes, ...pages('frontend').flatMap(parts)].map(word => word.replace(/\\/g, '')).filter(word => /^[a-z][a-z-]*$/.test(word));
  expect([...new Set(words)].filter(word => !WORDS.has(word)).sort()).toEqual([]);
});

it('keeps only HashBin\'s own words of a path', () => {
  expect(ownPath('/api/content/AAAAAAAFaGVsbG8/exists')).toBe('/api/content/*/exists');
  expect(ownPath('/dashboard/uploads/detail.html')).toBe('/dashboard/uploads/detail.html');
  expect(ownPath('/a/my-diary')).toBe('/*/*');
});

it('is off without a topic, and requests nothing before it is sent', async () => {
  const { reports, requests, on, send } = await setup();
  expect(reports.configure({ build: 'abc123', problem_reports: null })).toBe(false);
  await expect(reports.send(reports.build())).rejects.toMatchObject({ code: 'off' });
  reports.step('upload', { files: 2 });
  expect(on()).toBe(true);
  expect(requests).toEqual([]);
  expect(JSON.parse(await send())).toMatchObject({ app: 'HashBin', version: 'abc123', steps: [{ what: 'upload', detail: { files: 2 } }] });
  expect(requests).toEqual(['https://subetha.us/v1/reports']);
});

const SECRETS = {
  amount: '$1,234.56', micros: '1234560000', card: '4242 4242 4242 4242', checkout: 'cs_live_a1B2c3D4e5F6g7H8',
  session: 'hbs_QwErTy123456', apiKey: 'hbk_QwErTy123456', jwt: 'eyJhbGciOiJFUzI1NiJ9.eyJhY2N0IjoiYSJ9.c2ln', email: 'payer@example.com',
  draft: 'an unpublished confession', cid: 'AAAAAAAbYW4gdW5wdWJsaXNoZWQgY29uZmVzc2lvbg', file: 'resignation letter.txt'
};

it('leaves out money, keys, file names and unpublished content, wherever an error carries them', async () => {
  const { reports, send, on } = await setup();
  on();
  for (const secret of Object.values(SECRETS)) {
    const stacked = new Error('x'); stacked.name = `Error ${secret}`; stacked.stack = `Error: ${secret}\n    at ${secret}\n    at f (https://hashbin.example/js/upload.js?${secret}:1:2)`;
    for (const error of [new Error(`Refused: ${secret}`), new TypeError(`"${secret}" isn't valid`), new SyntaxError(`Unexpected token in ${secret}`), stacked, secret]) reports.failed('upload file', error);
  }
  const text = await send();
  for (const [name, secret] of Object.entries(SECRETS)) expect(text, name).not.toContain(secret);
});

it('says what failed and where, and sends an amount only from the note', async () => {
  const { reports, send, on } = await setup();
  on();
  const failure = new TypeError("Cannot read properties of undefined (reading 'cost')");
  failure.stack = `TypeError: ${failure.message}\n    at async handleUpload (https://hashbin.example/js/upload.js:300:21)`;
  reports.failed('upload file', failure);
  reports.failed('approve save', Object.assign(new Error('Add $5.00'), { expected: true }));
  const { steps, errors, note } = JSON.parse(await send('charged $12.34 twice'));
  expect(steps.map(step => step.detail)).toEqual([{ doing: 'upload file', expected: false }, { doing: 'approve save', expected: true }]);
  expect(errors).toHaveLength(1);
  expect(errors[0]).toMatchObject({ name: 'TypeError', message: failure.message });
  expect(errors[0].stack).toContain('handleUpload (https://hashbin.example/js/upload.js:300:21)');
  expect(note).toBe('charged $12.34 twice');
});
