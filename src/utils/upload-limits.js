/**
 * Upload size limits
 *
 * Uploads are buffered in Worker memory (128 MB) and Cloudflare rejects request
 * bodies over 100 MB on non-Enterprise plans, so the practical ceiling is well
 * below the 256t format maximum. Keep in sync with frontend/js/upload.js.
 */

export const MAX_UPLOAD_BYTES = 90 * 1024 * 1024; // 90 MB

/** Larger files go up in parts (B6): the largest CID generate256tHash accepts. */
export const MAX_MULTIPART_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024; // 5 GiB
/** Every part but the last is this size: within a Worker body, above R2's 5 MiB minimum. */
export const UPLOAD_PART_BYTES = 50 * 1024 * 1024; // 50 MiB

/**
 * Build the 413 response returned for oversized uploads
 * @param {number} sizeBytes - Size of the rejected upload, if known
 * @returns {Response} 413 Payload Too Large
 */
export function uploadTooLargeResponse(sizeBytes) {
  return new Response(
    JSON.stringify({
      error: 'Payload Too Large',
      message: `Uploads are limited to ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB`,
      max_upload_bytes: MAX_UPLOAD_BYTES,
      size_bytes: Number.isFinite(sizeBytes) ? sizeBytes : null
    }),
    {
      status: 413,
      headers: { 'content-type': 'application/json' }
    }
  );
}
