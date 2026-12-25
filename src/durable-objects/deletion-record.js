const PENDING_PREFIX = 'pending:';

/**
 * DeletionRecord Durable Object
 * Stores public deletion records for transparency
 * 
 * Single global instance stores all deletion records with pagination
 */

import { createHash } from 'node:crypto';
import { BackedUpDurableObject } from './base.js';
import { jsonResponse } from '../api/conventions.js';
import { dispatch, withBody } from './router.js';

const DELETION_RECORD_ROUTES = [
  ['POST', '/record', withBody((record, data) => record.createDeletionRecord(data))],
  ['GET', '/records', (record, { query }) => record.getDeletionRecords(parseInt(query.get('limit') || '50'), parseInt(query.get('offset') || '0'), query.get('reason'))],
  ['GET', /^\/record\/([^/]*)/, (record, { params }) => record.getDeletionRecord(params[0])],
  ['GET', '/stats', record => record.getDeletionStats()],
  // Soft-deleted content waiting for R2 cleanup, oldest first
  ['POST', '/pending', withBody((record, { hash_256t }) => record.queuePendingR2Deletion(hash_256t))],
  ['GET', '/pending', (record, { query }) => record.listPendingR2Deletions(query.get('before') || new Date().toISOString(), Math.min(parseInt(query.get('limit') || '100'), 500))],
  ['POST', '/pending/remove', withBody((record, { keys }) => record.removePendingR2Deletions(keys || []))],
];

export class DeletionRecord extends BackedUpDurableObject {
  async handleRequest(request) {
    try {
      return await dispatch(DELETION_RECORD_ROUTES, this, request);
    } catch (error) {
      return jsonResponse({
          error: 'Internal error',
          message: error.message
        }, 500);
    }
  }

  /** Drop cleaned-up entries from the queue. */
  async removePendingR2Deletions(keys) {
    await this.state.storage.delete(keys.filter(key => key.startsWith(PENDING_PREFIX)));
    return Response.json({ removed: keys.length });
  }

  /**
   * Queue content whose R2 bytes should be removed after the retention window.
   * Keys sort by queue time so the cleanup job can take the oldest first.
   */
  async queuePendingR2Deletion(hash_256t) {
    if (!hash_256t) {
      return Response.json({ error: 'hash_256t required' }, { status: 400 });
    }
    const queuedAt = new Date().toISOString();
    const key = `${PENDING_PREFIX}${queuedAt}:${hash_256t}`;
    await this.state.storage.put(key, { hash_256t, queued_at: queuedAt });
    return Response.json({ key }, { status: 201 });
  }

  async listPendingR2Deletions(before, limit) {
    const entries = await this.state.storage.list({
      prefix: PENDING_PREFIX,
      end: `${PENDING_PREFIX}${before}`,
      limit
    });
    return Response.json({
      pending: [...entries].map(([key, value]) => ({ key, ...value }))
    });
  }

  /**
   * Hash uploader ID for privacy
   */
  hashUploaderId(uploaderId) {
    if (!uploaderId) return null;
    return createHash('sha256').update(uploaderId).digest('hex').substring(0, 16);
  }

  /**
   * Create a deletion record
   */
  async createDeletionRecord(data) {
    const { hash_256t, reason, uploader_id, size_bytes, content_type } = data;

    // Check if deletion record already exists (idempotency)
    const existingRecord = await this.state.storage.get(`deletion:${hash_256t}`);
    if (existingRecord) {
      return jsonResponse(existingRecord);
    }

    const deletionRecord = {
      hash_256t,
      deleted_at: new Date().toISOString(),
      reason, // 'expired', 'contested', 'admin_action', etc.
      uploader_id_hash: this.hashUploaderId(uploader_id),
      size_bytes: size_bytes || null,
      content_type: content_type || null
    };

    // Store deletion record
    await this.state.storage.put(`deletion:${hash_256t}`, deletionRecord);

    // Add to chronological list
    const allDeletions = await this.state.storage.get('deletions') || [];
    allDeletions.unshift(hash_256t); // newest first
    await this.state.storage.put('deletions', allDeletions);

    // Update statistics
    await this.updateStats(reason);

    return jsonResponse(deletionRecord, 201);
  }

  /**
   * Get deletion records with pagination and filtering
   */
  async getDeletionRecords(limit, offset, reasonFilter) {
    const allDeletionHashes = await this.state.storage.get('deletions') || [];
    
    // Get deletions in the requested range
    const requestedHashes = allDeletionHashes.slice(offset, offset + limit);
    
    // Fetch full deletion objects
    const deletions = [];
    for (const hash of requestedHashes) {
      const deletion = await this.state.storage.get(`deletion:${hash}`);
      if (deletion) {
        // Apply reason filter if specified
        if (!reasonFilter || deletion.reason === reasonFilter) {
          deletions.push(deletion);
        }
      }
    }

    return jsonResponse({
        deletions,
        total: allDeletionHashes.length,
        limit,
        offset
      });
  }

  /**
   * Get a specific deletion record by hash
   */
  async getDeletionRecord(hash) {
    const deletion = await this.state.storage.get(`deletion:${hash}`);

    if (!deletion) {
      return jsonResponse({
          error: 'Deletion record not found'
        }, 404);
    }

    return jsonResponse(deletion);
  }

  /**
   * Update deletion statistics
   */
  async updateStats(reason) {
    const stats = await this.state.storage.get('stats') || {
      total_deletions: 0,
      by_reason: {}
    };

    stats.total_deletions++;
    stats.by_reason[reason] = (stats.by_reason[reason] || 0) + 1;
    stats.last_updated = new Date().toISOString();

    await this.state.storage.put('stats', stats);
  }

  /**
   * Get deletion statistics
   */
  async getDeletionStats() {
    const stats = await this.state.storage.get('stats') || {
      total_deletions: 0,
      by_reason: {},
      last_updated: null
    };

    return jsonResponse(stats);
  }
}
