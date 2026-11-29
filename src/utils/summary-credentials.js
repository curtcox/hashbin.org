/** Parse a bounded per-credential summary filter before charging for the read. */
export function summaryCredentialIds(value) {
  if (value === null) return [];
  const ids = value.split(',');
  if (ids.length < 1 || ids.length > 32 || !ids.every(id => /^crd_[A-Za-z0-9_-]{1,100}$/.test(id)) || new Set(ids).size !== ids.length) return null;
  return ids;
}
