import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

const FIRST = '1234567890abcdef1234567890abcdef12345678';
const SECOND = 'fedcba0987654321fedcba0987654321fedcba09';
const PAGES = {
  'doctype.html': '<!DOCTYPE html>\n<html><body>Test</body></html>\n',
  'bare.html': '<html><body>Test</body></html>\n',
  'nested pages/with spaces.html': '<!DOCTYPE html>\r\n<html></html>\r\n',
};
let root;

const inject = sha => execFileSync('bash', ['inject-git-sha.sh', sha], { cwd: root, stdio: 'pipe' });
const page = name => readFileSync(join(root, 'frontend', name), 'utf8');

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'git-sha-'));
  cpSync('scripts/inject-git-sha.sh', join(root, 'inject-git-sha.sh'));
  for (const [name, html] of Object.entries(PAGES)) {
    mkdirSync(dirname(join(root, 'frontend', name)), { recursive: true });
    writeFileSync(join(root, 'frontend', name), html);
  }
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it('puts the revision after the doctype, or first when there is none', () => {
  inject(FIRST);
  expect(page('doctype.html')).toBe(`<!DOCTYPE html>\n<!-- git-sha: ${FIRST} -->\n<html><body>Test</body></html>\n`);
  expect(page('bare.html')).toBe(`<!-- git-sha: ${FIRST} -->\n<html><body>Test</body></html>\n`);
  expect(page('nested pages/with spaces.html')).toBe(`<!DOCTYPE html>\r\n<!-- git-sha: ${FIRST} -->\r\n<html></html>\r\n`);
});

it('replaces an earlier revision instead of adding a second', () => {
  inject(FIRST);
  inject(SECOND);
  for (const name of Object.keys(PAGES)) expect(page(name).match(/git-sha: \w+/g)).toEqual([`git-sha: ${SECOND}`]);
});

it('refuses anything but a hexadecimal revision, before touching a file', () => {
  expect(() => inject('<script>invalid</script>')).toThrow();
  for (const [name, html] of Object.entries(PAGES)) expect(page(name)).toBe(html);
});
