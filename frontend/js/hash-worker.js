/**
 * Web Worker that hashes a large file without blocking the page (see hash256t.js)
 */
import { hashFile } from './hash256t.js';

self.onmessage = async ({ data: { file } }) => {
  try {
    const cid = await hashFile(file, progress => postMessage({ type: 'progress', progress }));
    postMessage({ type: 'complete', cid });
  } catch (error) {
    postMessage({ type: 'error', error: error.message });
  }
};
