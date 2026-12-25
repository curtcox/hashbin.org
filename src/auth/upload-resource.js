/** A CID-bound raw upload uses that exact content address as its DBA resource. */
import { validate256tCID } from '../utils/hash256t.js';

/**
 * @param {Request} request - The original HTTP request.
 * @returns {string|undefined} Its bound content address.
 */
export function uploadResource(request) {
  if (request.method !== 'POST') return undefined;
  const match = new URL(request.url).pathname.match(/^\/api\/content\/([A-Za-z0-9_-]{8,94})\/upload$/);
  return match && validate256tCID(match[1]) ? match[1] : undefined;
}
