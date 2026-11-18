/**
 * Installer asset reader.
 *
 * The four emitters that ship the installer are filesystem-free by contract
 * (`tests/codex.test.mjs` and `tests/zcode.test.mjs` walk their import graph and
 * fail on `node:fs`), so the one read happens here, at the boundary.
 *
 * @module emit/installer-assets
 */

import fs from 'node:fs';

const INSTALLER_URL = new URL('../assets/installer.mjs', import.meta.url);

/**
 * @returns {string} `src/assets/installer.mjs`, verbatim
 */
export function readInstallerAsset() {
  const text = fs.readFileSync(INSTALLER_URL, 'utf8');
  return text.endsWith('\n') ? text : `${text}\n`;
}
