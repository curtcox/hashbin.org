/** Parsing shared by the check scripts. */
import * as espree from 'espree';

/**
 * Parse a module, failing with its path rather than leaving it unchecked.
 * @param {string} source
 * @param {string} path
 * @returns {object} ESTree program
 */
export function parseModule(source, path) {
  try {
    return espree.parse(source, { ecmaVersion: 'latest', sourceType: 'module', loc: true });
  } catch (error) {
    throw new Error(`${path}:${error.lineNumber}: ${error.message}`, { cause: error });
  }
}

/**
 * Visit a node and everything under it, parents first.
 * @param {object} node
 * @param {(node: object, parent?: object) => boolean | void} visit - Returns false to leave a node's children out
 * @param {object} [parent]
 */
export function walk(node, visit, parent) {
  if (!node || typeof node.type !== 'string' || visit(node, parent) === false) return;
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) value.forEach(child => walk(child, visit, node));
    else if (value && typeof value === 'object') walk(value, visit, node);
  }
}
