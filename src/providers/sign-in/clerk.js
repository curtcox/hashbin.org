/**
 * Clerk as a sign-in provider (src/providers/sign-in/index.js). This is the only module that
 * imports `@clerk/backend` or reads CLERK_SECRET_KEY; the rest of HashBin sees the interface below.
 */
import { createClerkClient, verifyToken } from '@clerk/backend';

const client = env => {
  if (!env.CLERK_SECRET_KEY) throw new Error('CLERK_SECRET_KEY not configured');
  return createClerkClient({ secretKey: env.CLERK_SECRET_KEY });
};

export const CLERK = Object.freeze({
  id: 'clerk',
  name: 'Clerk',
  /** Verifying sessions needs only the secret key; the publishable key is for the browser. */
  configured: env => Boolean(env.CLERK_SECRET_KEY),
  /** The key the browser loads the sign-in widget with, or null. */
  publishableKey: env => env.CLERK_PUBLISHABLE_KEY || null,
  /** Whether the configured keys are Clerk's development keys. */
  testKeys: env => (env.CLERK_SECRET_KEY || '').startsWith('sk_test_') || (env.CLERK_PUBLISHABLE_KEY || '').startsWith('pk_test_'),

  /**
   * Verifies a session bearer token.
   * @param {object} env Worker environment
   * @param {string} token Bearer token from the browser
   * @returns {Promise<{userId: string, sessionId: string}>} throws when invalid; the message names expiry
   */
  async verifySession(env, token) {
    if (!env.CLERK_SECRET_KEY) throw new Error('CLERK_SECRET_KEY not configured');
    // Clerk checks expiry itself.
    const payload = await verifyToken(token, { secretKey: env.CLERK_SECRET_KEY });
    return { userId: payload.sub, sessionId: payload.sid };
  },

  /** Ends a session at Clerk. */
  async revokeSession(env, sessionId) {
    await client(env).sessions.revokeSession(sessionId);
  },

  /**
   * A session's state.
   * @returns {Promise<{status: string, lastActiveAt: number|undefined, updatedAt: number|undefined, createdAt: number|undefined}>}
   */
  async session(env, sessionId) {
    return client(env).sessions.getSession(sessionId);
  },

  /** Whether the user has a second factor (TOTP) turned on. */
  async hasSecondFactor(env, userId) {
    const user = await client(env).users.getUser(userId);
    // Clerk versions name this differently.
    return Boolean(user.totpEnabled || user.twoFactorEnabled);
  }
});
