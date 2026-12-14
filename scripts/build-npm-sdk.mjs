#!/usr/bin/env node
// Build the hashbin-sdk npm package (task B3) from one immutable browser SDK release, so npm and
// https://hashbin.org/sdk/vX.Y.Z/ serve the same bytes. Output: dist/npm/hashbin-sdk/ (gitignored).
// The owner publishes it: `npm publish dist/npm/hashbin-sdk`.
import { readFile, readdir, mkdir, rm, writeFile, copyFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ROOT = new URL('../', import.meta.url);
const RELEASE = /^v(\d+)\.(\d+)\.(\d+)$/;

/** The newest release folder under frontend/sdk/, e.g. 'v0.8.0'. */
export async function latestRelease(sdk = new URL('frontend/sdk/', ROOT)) {
  const versions = (await readdir(sdk)).filter(name => RELEASE.test(name));
  const key = name => RELEASE.exec(name).slice(1).map(Number);
  return versions.sort((a, b) => { const [x, y] = [key(a), key(b)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; }).at(-1);
}

/**
 * Write the package for `version` into `out`, after checking every file against the release's
 * integrity.json. Returns the package.json written.
 */
export async function buildNpmSdk({ version, out = new URL('dist/npm/hashbin-sdk/', ROOT), root = ROOT } = {}) {
  version ||= await latestRelease(new URL('frontend/sdk/', root));
  if (!RELEASE.test(version || '')) throw new Error('Usage: node scripts/build-npm-sdk.mjs [vMAJOR.MINOR.PATCH]');
  const release = new URL(`frontend/sdk/${version}/`, root);
  const integrity = JSON.parse(await readFile(new URL('integrity.json', release), 'utf8'));
  if (integrity.version !== version) throw new Error(`${version}/integrity.json names ${integrity.version}`);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  for (const [file, expected] of Object.entries(integrity.files)) {
    const bytes = await readFile(new URL(file, release));
    const sha384 = `sha384-${createHash('sha384').update(bytes).digest('base64')}`;
    if (sha384 !== expected.integrity || createHash('sha256').update(bytes).digest('hex') !== expected.sha256) throw new Error(`${version}/${file} does not match its integrity.json`);
    await writeFile(new URL(file, out), bytes);
  }
  await copyFile(new URL('frontend/sdk/' + version + '/integrity.json', root), new URL('integrity.json', out));
  await copyFile(new URL('packages/hashbin-sdk/README.md', root), new URL('README.md', out));
  await copyFile(new URL('LICENSE', root), new URL('LICENSE', out));
  const template = JSON.parse(await readFile(new URL('packages/hashbin-sdk/package.template.json', root), 'utf8'));
  const pkg = { name: template.name, version: version.slice(1), ...template };
  await writeFile(new URL('package.json', out), `${JSON.stringify(pkg, null, 2)}\n`);
  return pkg;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pkg = await buildNpmSdk({ version: process.argv[2] });
  console.log(`Built ${pkg.name}@${pkg.version} in dist/npm/hashbin-sdk/. Publish with: npm publish dist/npm/hashbin-sdk`);
}
