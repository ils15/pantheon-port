/**
 * Shared test paths and helpers.
 *
 * @module tests/helpers
 */

import assert from 'node:assert/strict';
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

/**
 * Environment for spawning the emitted installer: every home-shaped variable
 * points inside the temp tree, so the real user home is neither read nor
 * written. The `platform` argument only decides which home variable the
 * installer is expected to consult.
 *
 * @param {string} out bundle root inside the temp tree
 * @param {'posix'|'win32'} platform
 * @param {{home?: string, python?: string, zcodeHome?: string}} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
export function envFor(out, platform, extra = {}) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env };
  delete env.PANTHEON_PYTHON;
  delete env.CODEX_HOME;
  delete env.ZCODE_HOME;
  env.HOME = extra.home ?? path.join(out, 'home');
  env.USERPROFILE = extra.home ?? path.join(out, 'home');
  env.ZCODE_HOME = extra.zcodeHome ?? path.join(out, 'home', '.zcode');
  env.CODEX_HOME = path.join(out, 'home', '.codex');
  if (platform === 'win32') env.USERPROFILE = extra.home ?? 'C:\\Users\\tester';
  if (extra.python !== undefined) env.PANTHEON_PYTHON = extra.python;
  return env;
}

/**
 * Walk the relative-import graph of an emitter entry point and fail when any
 * reachable module imports from `src/parse/` or touches the filesystem.
 *
 * Reading `.sources/` needs the filesystem, which the fs assertion forbids
 * outright. The literal `.sources/...` appears in generated report prose as part
 * of the documented command line, so a raw string check would be wrong.
 *
 * Shared by the targets whose emitter is IR-only: the invariant is the same, and
 * a second copy of this walker is a second place for it to drift.
 *
 * @param {string} entry absolute path to the entry module
 * @param {string} root repository root that holds `src/parse/`
 * @returns {number} number of modules inspected
 */
export function inspectEmitterGraph(entry, root) {
  const parseDir = path.join(root, 'src', 'parse');
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {string[]} */
  const stack = [entry];

  while (stack.length > 0) {
    const file = /** @type {string} */ (stack.pop());
    if (seen.has(file)) continue;
    seen.add(file);

    const text = fs.readFileSync(file, 'utf8');
    const code = text
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//'))
      .join('\n');

    assert.ok(!/['"]node:fs['"]/.test(code), `${file}: must not read the filesystem`);

    for (const match of code.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
      const specifier = match[1];
      if (!specifier.startsWith('.')) continue;
      const resolved = path.resolve(path.dirname(file), specifier);
      const relative = path.relative(parseDir, resolved);
      assert.ok(
        relative.startsWith('..') || path.isAbsolute(relative),
        `${file}: imports ${specifier}, which resolves inside src/parse/`,
      );
      stack.push(resolved);
    }
  }

  return seen.size;
}
