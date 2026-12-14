import { CLERK } from './clerk.js';

/**
 * Sign-in providers: outside services a person may sign in to HashBin with, as in
 * devicebasedauth.org's src/providers/sign-in/. Today there is one, Clerk. Replacing it means a
 * new module with the same interface (configured, publishableKey, testKeys, verifySession,
 * revokeSession, session, hasSecondFactor) and its webhook route; nothing else imports Clerk.
 */
export const SIGN_IN_PROVIDERS = Object.freeze({ clerk: CLERK });

/** The provider that answers session bearer tokens. */
export function sessionProvider() {
  return CLERK;
}
