/**
 * OpenAPI path templates for API_ROUTES declared with a regex path (task ^docs-second), so the
 * generated reference and the dba-docs/1 manifest cover every route, not only the exact ones:
 * /^\/api\/aliases\/([^/]+)\/(claim|renew|buy)$/ becomes /api/aliases/{name}/claim, …/renew and
 * …/buy. A capture or character class is a parameter named after the segment before it; a group of
 * literal alternatives is expanded into one template each, except where the alternatives are
 * values of one parameter (ALTERNATION_PARAMS); an optional group gives a template with and one
 * without it.
 */

/** The parameter a pattern segment fills, by the literal segment before it. */
const PARAM_NAMES = {
  aliases: 'name', personal: 'name', offers: 'offer_id', apikeys: 'key_id', grants: 'grant_id', credentials: 'credential_id',
  apps: 'app_id', authorizations: 'authorization_id', content: 'cid', cid: 'cid', operations: 'operation_id', uploads: 'upload_id',
  parts: 'part', disputes: 'dispute_id', living: 'living_id', syncs: 'sync_id', sync: 'sync_id', provenance: 'statement_id',
  suppliers: 'supplier_id', keys: 'key_id', alerts: 'alert_id', backups: 'backup_id', deletions: 'cid', circle: 'attachment_id',
  imports: 'vendor'
};
/** Segments whose literal alternatives are one parameter's values rather than separate routes. */
const ALTERNATION_PARAMS = new Set(['imports']);

/**
 * The operationId for a method and path, as DBA names its own (manifest ids hashbin:op/<operationId>).
 * @param {string} method
 * @param {string} path an exact path or a template
 * @returns {string}
 */
export const operationId = (method, path) => `${method.toLowerCase()}_${path.replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}`;

/** Index of the parenthesis closing the group opened at `start`. */
function closing(source, start) {
  let depth = 0;
  for (let i = start; i < source.length; i += 1) {
    if (source[i] === '\\') { i += 1; continue; }
    if (source[i] === '[') { while (source[i] !== ']') i += source[i] === '\\' ? 2 : 1; continue; }
    if (source[i] === '(') depth += 1;
    if (source[i] === ')' && --depth === 0) return i;
  }
  throw new Error(`unbalanced group in ${source}`);
}

/** Split a group's body at its top-level `|`. */
function alternatives(body) {
  const out = []; let depth = 0; let current = '';
  for (let i = 0; i < body.length; i += 1) {
    const char = body[i];
    if (char === '\\') { current += char + body[i + 1]; i += 1; continue; }
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (char === '|' && depth === 0) { out.push(current); current = ''; continue; }
    current += char;
  }
  return [...out, current];
}

/** Length of a quantifier (`+`, `*`, `?`, `{n}`, `{n,m}`) at `index`, or 0. */
const quantifier = (source, index) => /^(?:[+*?]|\{\d+(?:,\d*)?\})/.exec(source.slice(index))?.[0].length || 0;

/** `/a/b/` → `b`: the segment a parameter is named after. */
const lastSegment = prefix => prefix.replace(/\/$/, '').split('/').pop();

/** Add a parameter to a template, named by the segment before it and unique within the template. */
function withParam(prefix) {
  const base = PARAM_NAMES[lastSegment(prefix)] || 'id';
  let name = base; let n = 2;
  while (prefix.includes(`{${name}}`)) name = `${base}${n++}`;
  return `${prefix}{${name}}`;
}

/** Every template a regex source (without ^ and $) stands for, appended to each prefix. */
function expand(source, prefixes) {
  let current = [...prefixes];
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '\\') { current = current.map(prefix => prefix + source[i + 1]); i += 1; continue; }
    if (char === '[') {
      let end = i; while (source[end] !== ']') end += source[end] === '\\' ? 2 : 1;
      i = end + quantifier(source, end + 1);
      current = current.map(withParam);
      continue;
    }
    if (char === '(') {
      const end = closing(source, i);
      const body = source.slice(i + 1, end).replace(/^\?:/, '');
      const optional = source[end + 1] === '?';
      i = end + (optional ? 1 : 0);
      const alts = alternatives(body);
      // One alternative with a character class is a value (`(disp_[A-Za-z0-9-]+)`): one parameter.
      const value = alts.length === 1 && /[[\]+*]/.test(alts[0].replace(/\\./g, ''));
      const oneParam = alts.length > 1 && current.every(prefix => ALTERNATION_PARAMS.has(lastSegment(prefix)));
      const next = value || oneParam ? current.map(withParam) : alts.flatMap(alt => expand(alt, current));
      current = optional ? [...current, ...next] : next;
      continue;
    }
    if (char === '^' || char === '$') continue;
    current = current.map(prefix => prefix + char);
  }
  return current;
}

/**
 * The OpenAPI path templates a regex route path stands for.
 * @param {RegExp} pattern a route path from API_ROUTES
 * @returns {string[]}
 */
export function routeTemplates(pattern) {
  return [...new Set(expand(pattern.source, ['']))];
}

/**
 * A route's summary: the words of the handler it calls (`handleRunSteps` → "Run Steps"), from its
 * name or, for an inline arrow function, the first handle… function it calls.
 * @param {Function} handler
 * @returns {string}
 */
export function handlerSummary(handler) {
  const name = /^handle[A-Z]/.test(handler.name) ? handler.name : /\bhandle[A-Z]\w*/.exec(String(handler))?.[0] || handler.name || 'route';
  return name.replace(/^handle/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
}
