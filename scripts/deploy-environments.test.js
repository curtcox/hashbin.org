import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const folder = new URL('../.github/workflows/', import.meta.url);

/** Each job of a workflow with its text, split on the two-space job names under `jobs:`. */
function jobs(text) {
  const body = text.split(/^jobs:\n/m)[1] ?? '';
  return body.split(/^(?= {2}[\w-]+:\s*$)/m).filter(part => /^ {2}[\w-]+:/.test(part))
    .map(part => ({ name: part.trim().split(':')[0], text: part }));
}

const withToken = readdirSync(folder).filter(file => file.endsWith('.yml')).flatMap(file =>
  jobs(readFileSync(new URL(file, folder), 'utf8'))
    .filter(job => job.text.includes('secrets.CLOUDFLARE_API_TOKEN'))
    .map(job => ({ job: `${file} ${job.name}`, environment: job.text.match(/^ {4}environment:(?:\n {6}name:)? *([\w-]+)/m)?.[1] })));

describe('Cloudflare token in workflows', () => {
  it('is used only in jobs of an environment limited to main, one per kind of deployment', () => {
    expect(Object.fromEntries(withToken.map(({ job, environment }) => [job, environment]))).toEqual({
      'deploy-ai-host.yml deploy': 'ai-host-production',
      'deploy-owned-apps.yml deploy': 'owned-apps',
      'deploy.yml deploy': 'production',
      'deploy.yml deploy-run-origin': 'production',
      'purge-cache.yml purge-cache': 'production',
    });
  });

  it('is never used to create R2 buckets, which needs a token for every bucket', () => {
    for (const file of readdirSync(folder)) {
      expect(readFileSync(new URL(file, folder), 'utf8'), file).not.toMatch(/r2 bucket/);
    }
  });
});
