/**
 * The three install files every bundle with resolvable configuration ships:
 * `install/setup.mjs` (the single installer, copied verbatim from
 * `src/assets/installer.mjs`), plus the two thin wrappers that pick the shell
 * the host already has.
 *
 * Pure module: the emitters that import it must stay filesystem-free, so the
 * installer source is handed in by the caller. `readInstallerAsset` in
 * `./installer-assets.mjs` is the boundary that reads it.
 *
 * @module emit/installer-wrap
 */

/** Installer, relative to the bundle root. */
export const INSTALLER_PATH = 'install/setup.mjs';

/** POSIX wrapper: `sh setup.sh` / `./setup.sh`. */
export const SETUP_SH_PATH = 'setup.sh';

/** Windows wrapper: `setup.cmd`. */
export const SETUP_CMD_PATH = 'setup.cmd';

/**
 * POSIX wrapper. `exec` so the installer owns the process and the exit code.
 *
 * @returns {string}
 */
export function renderSetupSh() {
  return [
    '#!/bin/sh',
    '# Pantheon bundle installer wrapper. Node 20+ is required to install.',
    '#   ./setup.sh [--print|--dry-run|--install-mcp|--install-agents]',
    '# The real installer is install/setup.mjs: one implementation, both platforms.',
    'exec node "$(dirname "$0")/install/setup.mjs" "$@"',
    '',
  ].join('\n');
}

/**
 * Windows wrapper. CRLF and `%~dp0` so it works from any drive and directory;
 * `%*` forwards every argument unchanged.
 *
 * @returns {string}
 */
export function renderSetupCmd() {
  return [
    '@echo off',
    'rem Pantheon bundle installer wrapper. Node 20+ is required to install.',
    'rem   setup.cmd [--print^|--dry-run^|--install-mcp^|--install-agents]',
    'rem The real installer is install\\setup.mjs: one implementation, both platforms.',
    'node "%~dp0install\\setup.mjs" %*',
    '',
  ].join('\r\n');
}

/**
 * The installer files for one bundle.
 *
 * @param {string | undefined} installerSource contents of `src/assets/installer.mjs`; omitted only by a bare emitter call in a test
 * @returns {Map<string, string>}
 */
export function installerFiles(installerSource) {
  /** @type {Map<string, string>} */
  const files = new Map();
  if (installerSource === undefined || installerSource === '') return files;
  files.set(INSTALLER_PATH, installerSource);
  files.set(SETUP_SH_PATH, renderSetupSh());
  files.set(SETUP_CMD_PATH, renderSetupCmd());
  return files;
}
