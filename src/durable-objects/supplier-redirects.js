// Verified alternate suppliers that 256t.us may redirect to once a file has expired here (B10).
// Looked up only while refusing a reservation for an expired file, which the content Worker
// caches for a minute per isolate, so a popular expired file costs at most one lookup a minute
// per isolate. Deleted and disputed files never redirect: a takedown must not point elsewhere.

/** Most suppliers checked per lookup; each check is one SupplierRegistry request. */
export const SUPPLIER_CHECKS = 3;

/** True when an expired (not deleted or disputed) file may be redirected to its suppliers. */
export function redirectable(content, now = Date.now()) {
  return Boolean(content && !content.deleted_at && !content.disputed && !content.contested &&
    new Date(content.expires_at).getTime() <= now && content.alternate_suppliers?.length);
}

function shuffled(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function httpsUrl(value) {
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

/**
 * Returns up to SUPPLIER_CHECKS https URLs of active suppliers that were verified to hold this
 * file, in random order. An unreachable registry skips that supplier.
 * @param {object} env Main Worker env with SUPPLIER_REGISTRY
 * @param {object} content The ContentMetadata `content` row
 * @returns {Promise<string[]>}
 */
export async function activeSupplierUrls(env, content) {
  if (!redirectable(content) || !env.SUPPLIER_REGISTRY) return [];
  const candidates = shuffled(content.alternate_suppliers.filter(s => s.verified_at && httpsUrl(s.supplier_url)))
    .slice(0, SUPPLIER_CHECKS);
  const checks = await Promise.all(candidates.map(async supplier => {
    try {
      const response = await env.SUPPLIER_REGISTRY.get(env.SUPPLIER_REGISTRY.idFromName(supplier.supplier_id))
        .fetch(new Request('http://internal/supplier'));
      if (!response.ok) return null;
      return (await response.json()).is_active === false ? null : supplier.supplier_url;
    } catch { return null; }
  }));
  return checks.filter(Boolean);
}
