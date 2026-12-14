// A user's upload history, one row per upload (`upload:<time>:<id>`), so the profile row
// stays small and listing it can be paged. Older profiles kept the history in
// `profile.uploads`; the first write or read moves it into rows.

export const UPLOAD_PREFIX = 'upload:';
// Sorts other than newest/oldest first consider only this many of the newest uploads.
export const SORT_WINDOW = 200;
const CHUNK = 128;

function uploadKey(upload, index = 0) {
  const time = Date.parse(upload.uploaded_at);
  const stamp = String(Number.isFinite(time) ? time : 0).padStart(15, '0');
  return `${UPLOAD_PREFIX}${stamp}:${String(index).padStart(6, '0')}${crypto.randomUUID().slice(0, 8)}`;
}

async function putRows(txn, rows) {
  const entries = Object.entries(rows);
  for (let i = 0; i < entries.length; i += CHUNK) await txn.put(Object.fromEntries(entries.slice(i, i + CHUNK)));
}

/**
 * Move a legacy `profile.uploads` array into rows. Returns the profile without it.
 * @param {object} storage - the profile Durable Object's storage
 * @param {object} profile - the stored profile
 */
export async function migrateUploads(storage, profile) {
  if (!profile || !Array.isArray(profile.uploads)) return profile;
  const legacy = profile.uploads;
  delete profile.uploads;
  profile.upload_count = (profile.upload_count || 0) + legacy.length;
  const rows = Object.fromEntries(legacy.map((upload, i) => [uploadKey(upload, i), upload]));
  await storage.transaction(async txn => {
    await putRows(txn, rows);
    await txn.put('profile', profile);
  });
  return profile;
}

/**
 * Record one upload; the caller writes `profile` in the same call.
 * @returns {Promise<object>} the profile, migrated
 */
export async function appendUpload(storage, profile, upload) {
  profile = await migrateUploads(storage, profile);
  profile.upload_count = (profile.upload_count || 0) + 1;
  await storage.put({ profile, [uploadKey(upload)]: upload });
  return profile;
}

/**
 * One page of the history.
 * @param {object} storage - the profile Durable Object's storage
 * @param {{limit?: number, cursor?: string|null, oldest?: boolean}} options - page size, the last key of
 *   the previous page, and whether to start from the oldest upload
 * @returns {Promise<{uploads: object[], cursor: string|null}>}
 */
export async function listUploads(storage, { limit = 50, cursor = null, oldest = false } = {}) {
  const options = { prefix: UPLOAD_PREFIX, limit: limit + 1, reverse: !oldest };
  if (typeof cursor === 'string' && cursor.startsWith(UPLOAD_PREFIX)) {
    if (oldest) options.startAfter = cursor; else options.end = cursor;
  }
  const rows = [...(await storage.list(options)).entries()];
  const page = rows.slice(0, limit);
  return { uploads: page.map(([, upload]) => upload), cursor: rows.length > limit ? page[page.length - 1][0] : null };
}

/** Delete every upload row, a page at a time. */
export async function clearUploads(storage) {
  for (;;) {
    const keys = [...(await storage.list({ prefix: UPLOAD_PREFIX, limit: CHUNK })).keys()];
    if (keys.length) await storage.delete(keys);
    if (keys.length < CHUNK) return;
  }
}

/** Uploads in a backup's entries (legacy array and rows), oldest first. */
export function uploadsFromEntries(entries) {
  const rows = Object.keys(entries).filter(key => key.startsWith(UPLOAD_PREFIX)).sort().map(key => entries[key]);
  return [...(entries.profile?.uploads || []), ...rows];
}
