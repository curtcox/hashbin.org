import { describe, expect, it, vi } from 'vitest';
import { HashBinClient, computeCID, retrieveContent, createSelfHostedContent, parseSelfHostedManifest, SELF_HOSTED_FORMAT } from './hashbin.js';

const bytes = new TextEncoder().encode('x'.repeat(100));
const cid = await computeCID(bytes);
const manifest = { format: SELF_HOSTED_FORMAT, cids: [cid] };

function server(routes) {
  return vi.fn(async url => {
    const route = routes[url];
    if (route instanceof Error) throw route;
    return route === undefined ? new Response('missing', { status: 404 }) : new Response(route);
  });
}

describe('self-hosted 256t content', () => {
  it('serves a listed CID from the site and never asks the content host', async () => {
    const fetch = server({ 'https://app.test/256t/index.json': JSON.stringify(manifest), [`https://app.test/256t/${cid}`]: bytes });
    const response = await retrieveContent(cid, { fetch, selfHosted: { manifestUrl: 'https://app.test/256t/index.json' } });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
    expect(fetch.mock.calls.map(call => call[0])).toEqual(['https://app.test/256t/index.json', `https://app.test/256t/${cid}`]);
  });

  it('falls back to the content host when the copy is missing, wrong or unreachable', async () => {
    for (const local of [undefined, 'tampered', new TypeError('offline')]) {
      const fetch = server({ [`https://app.test/c/${cid}`]: local, [`https://256t.test/${cid}`]: bytes });
      const response = await retrieveContent(cid, { fetch, contentBaseUrl: 'https://256t.test/', selfHosted: { baseUrl: 'https://app.test/c', cids: [cid] } });
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
      expect(fetch).toHaveBeenLastCalledWith(`https://256t.test/${cid}`);
    }
  });

  it('only tries unlisted CIDs on the content host and retries an unreadable manifest later', async () => {
    const routes = { 'https://app.test/index.json': undefined, [`https://256t.us/${cid}`]: bytes };
    const fetch = server(routes);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const selfHosted = createSelfHostedContent({ manifestUrl: 'https://app.test/index.json', fetch });
    expect(await selfHosted.has(cid)).toBe(false);
    routes['https://app.test/index.json'] = JSON.stringify(manifest);
    expect(await selfHosted.has(cid)).toBe(true);
    expect(selfHosted.url(cid)).toBe(`https://app.test/${cid}`);
    expect(await createSelfHostedContent({ baseUrl: 'https://app.test/', cids: [], fetch }).has(cid)).toBe(false);
  });

  it('rejects malformed manifests', () => {
    expect(parseSelfHostedManifest([cid]).has(cid)).toBe(true);
    for (const bad of [{ cids: [cid] }, { format: SELF_HOSTED_FORMAT, cids: ['../x'] }, { format: SELF_HOSTED_FORMAT }, null]) {
      expect(() => parseSelfHostedManifest(bad)).toThrow('Self-hosted manifest');
    }
    expect(() => createSelfHostedContent({})).toThrow('manifestUrl or cids');
  });

  it('client retrieve uses the self-hosted option and still verifies the content host', async () => {
    const fetch = server({ [`https://app.test/s/${cid}`]: bytes, [`https://256t.us/${cid}`]: 'wrong' });
    const client = new HashBinClient({ clientId: 'c', redirectUri: 'https://app.test/cb', fetch, selfHosted: { baseUrl: 'https://app.test/s/', cids: [cid] } });
    expect(new Uint8Array(await (await client.retrieve(cid)).arrayBuffer())).toEqual(bytes);
    const plain = new HashBinClient({ clientId: 'c', redirectUri: 'https://app.test/cb', fetch });
    await expect(plain.retrieve(cid)).rejects.toThrow('does not match CID');
    expect(plain.getContentUrl(cid, { extension: '.txt', download: true })).toBe(`https://256t.us/${cid}.txt?download=true`);
  });
});

describe('rate-limited downloads (hashbin.org S23)', () => {
  it('says why a 429 happened and where its availability numbers are', async () => {
    const page = `https://hashbin.org/info.html?cid=${cid}&limited=allowance#availability`;
    const fetch = vi.fn(async () => new Response('Download allowance unavailable', { status: 429,
      headers: { 'X-HashBin-Limit-Reason': 'allowance', Link: `<${page}>; rel="help"`, 'Retry-After': '60' } }));
    const error = await retrieveContent(cid, { fetch }).catch(caught => caught);
    expect(error).toMatchObject({ status: 429, reason: 'allowance', availabilityUrl: page, retryAfter: 60 });
  });
});
