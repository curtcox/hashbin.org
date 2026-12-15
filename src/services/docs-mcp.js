/**
 * The docs for agents (devicebasedauth.org todo/interactive_docs.md DX10; task ^docs-second): the
 * `docs_search` MCP tool, answered by the vendored docs kit's
 * docs-mcp.js (the same module devicebasedauth.org and the other sibling sites use) from the static
 * files scripts/docs/build-docs.mjs publishes, read through the assets binding: free, like the
 * files themselves, with the same ranking as the docs' search box. HashBin's MCP has no prompts, so
 * the kit's example prompts are not offered here.
 */
import { createDocsMcp, DocsMcpError } from '../../frontend/docs-kit/docs-mcp.js';
import { gitShaInfo } from '../build-info.js';

let latestEnv = null; // the env of the request being answered; load() reads through its assets
let docs = null;

/** The kit's docs answers over this deploy's assets binding (one instance per isolate). */
function docsFor(env) {
  latestEnv = env;
  docs ??= createDocsMcp({
    siteName: 'hashbin.org',
    // Each deploy publishes a new index, so the cached copy is keyed by the deployed commit.
    cacheKey: () => gitShaInfo(latestEnv).sha,
    load: async path => {
      if (!latestEnv?.ASSETS) throw new DocsMcpError('docs_unavailable', 'The docs files are not served here', 503);
      const response = await latestEnv.ASSETS.fetch(new Request(new URL(path, 'https://hashbin.org')));
      if (!response.ok) throw new DocsMcpError('docs_unavailable', `${path} is not available (${response.status})`, 503);
      return response.json();
    }
  });
  return docs;
}

/** The kit's answer as a JSON response, its refusals as HashBin's `{ error, message }` with their status. */
async function answer(run) {
  try { return Response.json(await run()); } catch (error) {
    if (error instanceof DocsMcpError) return Response.json({ error: error.code, message: error.message }, { status: error.status });
    throw error;
  }
}

/**
 * Search hashbin.org's docs: concepts, API operations, error codes, prices, MCP tools and guides.
 * @param {object} env Worker environment (needs ASSETS)
 * @param {{ query: string, kind?: string, limit?: number }} args
 * @returns {Promise<Response>}
 */
export const docsSearch = (env, args) => answer(() => docsFor(env).search(args));

/** Forget the cached index (tests). */
export function resetDocsCache() { docs = null; }
