import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { handleConfig } from './health.js';
import { problemReports } from './problem-reports.js';

const key = { kty: 'EC', crv: 'P-256', x: 'x'.repeat(43), y: 'y'.repeat(43) };
const good = { topic: '@example/app-reports', key, days: 30 };
const read = value => problemReports({ PROBLEM_REPORTS: typeof value === 'string' ? value : JSON.stringify(value) });

it('takes the line `subetha reports init` prints, and gives it to the pages', async () => {
  expect(read(good)).toEqual(good);
  expect((await handleConfig({ ENVIRONMENT: 'local', PROBLEM_REPORTS: JSON.stringify(good) }).json()).problem_reports).toEqual(good);
  expect((await handleConfig({ ENVIRONMENT: 'local' }).json()).problem_reports).toBeNull();
});

it('is off when missing or wrong in any way', () => {
  expect(problemReports()).toBeNull();
  const wrong = [
    '', 'not json', 'null', '[]', '"@example/app-reports"',
    { topic: good.topic, key }, { topic: good.topic, days: 30 }, { key, days: 30 }, { ...good, relay: 'https://example.com' },
    ...['app-reports', '@Example/app', '@example/', '@example/a b', '@example/app/more', 7].map(topic => ({ ...good, topic })),
    ...[0, 91, 1.5, '30', null].map(days => ({ ...good, days })),
    ...[{ d: 'z'.repeat(43) }, { kty: 'RSA' }, { crv: 'P-384' }, { x: 'short' }, { y: `${'y'.repeat(42)}=` }, { x: 7 }, { use: 'enc' }].map(change => ({ ...good, key: { ...key, ...change } })),
    { ...good, key: null }, { ...good, key: [key] }
  ];
  for (const value of wrong) expect(read(value), JSON.stringify(value)).toBeNull();
});

// A fork copies these files, so a topic in one would take the fork's reports to the first operator.
it('has no topic in the repository\'s own configuration', () => {
  for (const file of ['wrangler.toml', 'wrangler.local.toml']) expect(readFileSync(file, 'utf8')).not.toMatch(/^\s*PROBLEM_REPORTS\s*=/m);
});

it('pins SubEtha\'s report client, unmodified, with its licence', () => {
  const hash = createHash('sha256').update(readFileSync('frontend/js/subetha-reports.js')).digest('hex');
  expect(hash).toBe('7b60a867e95a2e853d42538bc038ac06d96ddc04df028d3f9d488d1ff27d423c');
  const licence = readFileSync('frontend/js/subetha-reports.LICENSE', 'utf8');
  expect(licence).toContain(hash);
  expect(licence).toContain('MIT License');
});
