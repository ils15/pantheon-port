/**
 * Shared test paths and helpers.
 *
 * @module tests/helpers
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Real pantheon-opencode checkout, read-only fixture (`.sources/` is gitignored). */
export const sourceDir = path.join(repoRoot, '.sources', 'pantheon-opencode');

/** Synthetic source tree for edge cases that the real pack does not contain. */
export const edgeSourceDir = path.join(repoRoot, 'tests', 'fixtures', 'edge-source');

/** Expected agent ids of the real pack. */
export const AGENT_IDS = [
  'aphrodite',
  'apollo',
  'athena',
  'demeter',
  'gaia',
  'hephaestus',
  'hermes',
  'iris',
  'mnemosyne',
  'nyx',
  'prometheus',
  'talos',
  'themis',
  'zeus',
];

/**
 * Fail with an actionable message when the read-only source fixture is absent.
 */
export function requireRealSource() {
  const agentsDir = path.join(sourceDir, 'src', 'agents');
  if (!fs.existsSync(agentsDir)) {
    throw new Error(
      `missing read-only source fixture at ${agentsDir}\n` +
        'Run: git clone --depth 1 https://github.com/ils15/pantheon-opencode .sources/pantheon-opencode',
    );
  }
}

/**
 * @param {string} prefix
 * @returns {string}
 */
export function tempDir(prefix = 'pantheon-port-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
