/** Running a script's main function only when it is the program, not when a test imports it. */
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** @param {string} moduleUrl - The script's `import.meta.url` */
export const isMain = moduleUrl => Boolean(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(moduleUrl);

/**
 * Run `main` if the script is the program; a failure prints its message and exits with 1.
 * @param {string} moduleUrl - The script's `import.meta.url`
 * @param {() => Promise<void>} main
 */
export async function runMain(moduleUrl, main) {
  if (!isMain(moduleUrl)) return;
  try { await main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
