import { describe, expect, it } from 'vitest';
import { mkdtemp, readFile, rm, mkdir, writeFile, cp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildNpmSdk, latestRelease } from './build-npm-sdk.mjs';

const ROOT = new URL('../', import.meta.url);
const folderUrl = path => pathToFileURL(`${path}/`);

describe('hashbin-sdk npm package (B3)', () => {
  it('is the newest immutable release, byte for byte, with its integrity values', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'hashbin-npm-'));
    try {
      const version = await latestRelease();
      const pkg = await buildNpmSdk({ out: folderUrl(folder) });
      expect(pkg).toMatchObject({ name: 'hashbin-sdk', version: version.slice(1), type: 'module' });
      for (const file of ['hashbin.js', 'hashbin-cache.js', 'integrity.json']) {
        expect(await readFile(join(folder, file))).toEqual(await readFile(new URL(`frontend/sdk/${version}/${file}`, ROOT)));
      }
      expect(pkg.files.sort()).toEqual(['LICENSE', 'README.md', 'hashbin-cache.js', 'hashbin.js', 'integrity.json']);
    } finally { await rm(folder, { recursive: true, force: true }); }
  });

  it('refuses a release whose files do not match its integrity.json', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hashbin-npm-root-'));
    try {
      await mkdir(join(root, 'frontend/sdk'), { recursive: true });
      await cp(new URL('frontend/sdk/v0.8.0', ROOT), join(root, 'frontend/sdk/v0.8.0'), { recursive: true });
      await writeFile(join(root, 'frontend/sdk/v0.8.0/hashbin.js'), 'tampered');
      await expect(buildNpmSdk({ version: 'v0.8.0', root: folderUrl(root), out: folderUrl(join(root, 'out')) })).rejects.toThrow('does not match');
      await expect(buildNpmSdk({ version: '0.8', root: folderUrl(root) })).rejects.toThrow('Usage');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
