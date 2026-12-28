/**
 * Which origins a devicebasedauth.org credential may register apps on (task B25).
 *
 * DBA has no caveats of its own, so the grant's `resources` name them: `https://you.github.io`
 * is an origin apps may redirect to, and `shared:https://you.github.io` says the owner accepted
 * that other pages on it can read those apps' storage. They become the caveats an API key has
 * (app_origins, app_origins_acknowledged; ./scopes.js).
 *
 * Only a grant that names `hashbin:apps:register` itself counts, never `hashbin:*`, and only for
 * exact origins, never `*` or a prefix: a grant that forgot to say where gives nothing. The scope
 * is given only when the grant allows it offline.
 */

import { DBA_NAMESPACE } from './dba.js';
import { isExactHttpsOrigin } from './scopes.js';

const REGISTER_ACTION = `${DBA_NAMESPACE}:apps:register`;
const SHARED_PREFIX = 'shared:';

/**
 * The app caveats of a verified credential's payload; empty when it may not register apps.
 * @param {object} payload The credential's payload
 * @param {(payload: object, wanted: { action: string, resource: string }) => { allow: boolean }} decide The offline decision, with this request's context
 * @returns {{ app_origins?: string[], app_origins_acknowledged?: string[] }}
 */
export function dbaAppCaveats(payload, decide) {
  const grants = (payload.grants || []).filter(grant => Array.isArray(grant.actions) && grant.actions.includes(REGISTER_ACTION) && Array.isArray(grant.resources));
  if (!grants.length) return {};
  // Decided on these grants alone, so a wider one cannot stand in for one that is out of its hours.
  const explicit = { ...payload, grants };
  const allowed = resource => decide(explicit, { action: REGISTER_ACTION, resource }).allow === true;
  const origins = [...new Set(grants.flatMap(grant => grant.resources))].filter(resource => isExactHttpsOrigin(resource) && allowed(resource));
  if (!origins.length) return {};
  return { app_origins: origins, app_origins_acknowledged: origins.filter(origin => namedShared(grants, origin) && allowed(SHARED_PREFIX + origin)) };
}

const namedShared = (grants, origin) => grants.some(grant => grant.resources.includes(SHARED_PREFIX + origin));
