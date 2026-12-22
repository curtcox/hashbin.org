/**
 * R2 cleanup for soft-deleted content
 *
 * Deleting content (uploader or admin) soft-deletes its metadata, writes a
 * `{cid}.deleted` marker (so 256t.us stops serving it immediately), and queues the
 * CID in the DeletionRecord. Once an entry is older than the retention window, this
 * job removes the stored bytes and sidecar objects from R2. The `.deleted` marker
 * stays so the content keeps answering 404 and can't be resurrected.
 */
import { contentStore } from '../providers/storage/index.js';
import { contentMetadata } from '../durable-objects/clients/content-metadata.js';
import { deletionRecord } from '../durable-objects/clients/deletion-record.js';
import { DAY_MS } from '../utils/units.js';

export const R2_CLEANUP_DELAY_MS = DAY_MS;
// Each item costs ~2 subrequests (R2 batch delete + metadata update); stay well
// under the per-invocation limit alongside the other cron tasks. Leftovers run tomorrow.
export const R2_CLEANUP_BATCH = 200;

/**
 * @param {Object} env - Environment bindings
 * @param {Date} [now] - Current time (for tests)
 * @returns {Promise<{cleaned: number, failed: number}>} Counts
 */
export async function cleanupPendingR2Deletions(env, now = new Date()) {
  const deletions = deletionRecord(env);
  const before = new Date(now.getTime() - R2_CLEANUP_DELAY_MS).toISOString();

  const response = await deletions.listPending({ before, limit: R2_CLEANUP_BATCH });
  const { pending = [] } = await response.json();

  const done = [];
  let failed = 0;
  for (const entry of pending) {
    const cid = entry.hash_256t;
    try {
      await contentStore(env).delete([cid, `${cid}.meta`, `${cid}.disputed`]);
      await contentMetadata(env, cid).markR2Deleted();
      done.push(entry.key);
    } catch (error) {
      failed++;
      console.error(`R2 cleanup failed for ${cid}:`, error);
    }
  }

  if (done.length > 0) {
    await deletions.removePending({ keys: done });
  }

  return { cleaned: done.length, failed };
}
