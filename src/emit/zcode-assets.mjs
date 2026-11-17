/**
 * Guard assets for the zcode bundle.
 *
 * The emitter itself stays filesystem-free (`tests/zcode.test.mjs` enforces it),
 * so reading the two checked-in hook files happens here, at the boundary: the
 * CLI (or a test) reads them once and hands the contents to `buildZcode`.
 *
 * @module emit/zcode-assets
 */

import fs from 'node:fs';

const CORE_URL = new URL('../assets/pantheon-guard.mjs', import.meta.url);
const ADAPTER_URL = new URL('../assets/guard-zcode.mjs', import.meta.url);

/**
 * @param {URL} url
 * @returns {string}
 */
function read(url) {
  const text = fs.readFileSync(url, 'utf8');
  return text.endsWith('\n') ? text : `${text}\n`;
}

/**
 * @returns {{core: string, adapter: string}} hook sources, verbatim
 */
export function readZcodeGuardAssets() {
  return { core: read(CORE_URL), adapter: read(ADAPTER_URL) };
}
