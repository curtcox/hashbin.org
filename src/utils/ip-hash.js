/**
 * IP Address Hashing Utility
 * Provides one-way hashing of IP addresses for privacy
 */

import { sha256Hex } from './crypto.js';

/**
 * Hash an IP address using SHA-256
 * @param {string} ip - IP address to hash
 * @returns {Promise<string>} - Hex-encoded hash
 */
export async function hashIP(ip) {
  if (!ip || ip === 'unknown') {
    return 'unknown';
  }
  return sha256Hex(ip);
}
