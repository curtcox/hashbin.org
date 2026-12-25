/**
 * 256t hashes of files chosen in a page, and file size display. The CID format is in cid256t.js.
 */
import { MAX_FILE_SIZE, generate256tHash as hashBytes } from './cid256t.js';

export { decodeLengthPrefix, getContentSize, isInlineContent, validate256tCID } from './cid256t.js';

const WORKER_THRESHOLD = 1024 * 1024; // Hash larger files off the main thread

/**
 * Generate the 256t hash of a File or Blob
 * @param {File|Blob} file - File or Blob to hash
 * @param {Function} [onProgress] - Optional progress callback (percent: number) => void
 * @returns {Promise<string>} 256t hash identifier
 */
export async function generate256tHash(file, onProgress = null) {
  if (file.size > MAX_FILE_SIZE) {
    throw new Error(`File exceeds maximum size of ${MAX_FILE_SIZE} bytes (5GB)`);
  }
  return file.size <= WORKER_THRESHOLD ? hashFile(file, onProgress) : hashWithWorker(file, onProgress);
}

/**
 * Hash a file on the current thread (hash-worker.js calls this for large ones)
 * @param {File|Blob} file - File to hash
 * @param {Function} [onProgress] - Optional progress callback
 * @returns {Promise<string>} 256t hash identifier
 */
export async function hashFile(file, onProgress) {
  onProgress?.(0);
  const bytes = new Uint8Array(await file.arrayBuffer());
  onProgress?.(50);
  const cid = await hashBytes(bytes);
  onProgress?.(100);
  return cid;
}

function hashWithWorker(file, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/js/hash-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') {
        onProgress?.(data.progress);
        return;
      }
      worker.terminate();
      if (data.type === 'complete') resolve(data.cid);
      else reject(new Error(data.error));
    };
    worker.onerror = error => {
      worker.terminate();
      reject(error);
    };
    worker.postMessage({ file });
  });
}

/**
 * Format file size for display
 * @param {number} bytes - Size in bytes
 * @returns {string} Formatted size string
 */
export function formatFileSize(bytes) {
  if (bytes === 0) return '0 B';
  if (bytes === 1) return '1 byte';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const k = 1024;
  const i = Math.floor(Math.log(bytes) / Math.log(k));

  if (i === 0) return bytes + ' bytes';

  return (bytes / Math.pow(k, i)).toFixed(2) + ' ' + units[i];
}
