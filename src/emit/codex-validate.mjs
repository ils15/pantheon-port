/**
 * Structural checks for the two Codex files `install/setup.mjs` rewrites.
 *
 * Byte comparison cannot apply here: setup writes the bundle root into every
 * placeholder. The checks accept any absolute root, require the expected
 * servers/hook, and reject every key Codex must not see — naming the field that
 * failed, so a drift report is actionable instead of "the file changed".
 *
 * @module emit/codex-validate
 */

import { MCP_BUNDLE_DIR, MCP_SERVERS, MCP_VENV_PYTHON_SUFFIXES } from '../vocab/tables.mjs';
import { CODEX_HOOK_MATCHER, CODEX_HOOK_PATH } from './codex-config.mjs';
import { readTomlSubset } from './toml-read.mjs';

/**
 * Normalise a path-ish string for suffix checks so a Windows separator does not
 * hide a wrong entry point.
 *
 * @param {string} value
 * @returns {string}
 */
function suffix(value) {
  return value.replace(/\\/g, '/');
}

/**
 * @param {string} path
 * @param {string} expected
 * @returns {boolean}
 */
function endsWith(path, expected) {
  return suffix(path).replace(/["']/g, '').endsWith(expected);
}

/**
 * Structural comparison for `.codex/config.toml`.
 *
 * @param {string} text contents of the on-disk file
 * @returns {string[]} problems; empty means structurally valid
 */
export function validateCodexConfig(text) {
  /** @type {string[]} */
  const problems = [];

  /** @type {Record<string, any>} */
  let parsed;
  try {
    parsed = readTomlSubset(text);
  } catch (error) {
    return [`not valid TOML (${/** @type {Error} */ (error).message})`];
  }

  const topKeys = Object.keys(parsed);
  if (topKeys.length !== 1 || topKeys[0] !== 'mcp_servers') {
    problems.push(`top-level tables must be exactly ["mcp_servers"], got ${JSON.stringify(topKeys)}`);
  }

  const servers = parsed.mcp_servers;
  if (servers === null || typeof servers !== 'object' || Array.isArray(servers)) {
    problems.push('mcp_servers must be a table');
    return problems;
  }

  const expected = MCP_SERVERS.map((server) => server.name);
  const present = Object.keys(servers);
  for (const name of expected) {
    if (!present.includes(name)) problems.push(`mcp_servers.${name} is missing`);
  }
  for (const name of present) {
    if (!expected.includes(name)) problems.push(`mcp_servers.${name} is an unexpected server`);
  }

  for (const server of MCP_SERVERS) {
    const entry = servers[server.name];
    if (entry === undefined) continue;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`mcp_servers.${server.name} must be a table`);
      continue;
    }

    const field = `mcp_servers.${server.name}`;
    if ('type' in entry) problems.push(`${field}.type is forbidden (stdio transport is inferred)`);
    if ('cwd' in entry) problems.push(`${field}.cwd is forbidden (both servers resolve every path from env)`);
    for (const key of Object.keys(entry)) {
      if (key !== 'command' && key !== 'args' && key !== 'env') {
        problems.push(`${field}.${key} is not a recognised key (allowed: command, args, env)`);
      }
    }

    const command = entry.command;
    if (typeof command !== 'string' || command === '') {
      problems.push(`${field}.command must be a non-empty string`);
    } else if (!MCP_VENV_PYTHON_SUFFIXES.some((suffixPath) => endsWith(command, suffixPath))) {
      problems.push(`${field}.command must end with ${MCP_VENV_PYTHON_SUFFIXES.join(' or ')}`);
    }

    const args = entry.args;
    if (!Array.isArray(args) || args.length === 0) {
      problems.push(`${field}.args must be a non-empty array`);
    } else if (!args.every((arg) => typeof arg === 'string' && arg !== '')) {
      problems.push(`${field}.args must contain non-empty strings only`);
    } else if (!endsWith(/** @type {string} */ (args[0]), `${MCP_BUNDLE_DIR}/servers/${server.file}`)) {
      problems.push(`${field}.args[0] must end with ${MCP_BUNDLE_DIR}/servers/${server.file}`);
    }

    const env = entry.env;
    if (env === null || typeof env !== 'object' || Array.isArray(env)) {
      problems.push(`${field}.env must be a table`);
      continue;
    }
    for (const key of ['PANTHEON_HOME', 'PANTHEON_PROJECT']) {
      const value = env[key];
      if (typeof value !== 'string' || value.trim() === '') {
        problems.push(`${field}.env.${key} must be a non-empty string`);
      }
    }
    for (const key of Object.keys(env)) {
      if (key !== 'PANTHEON_HOME' && key !== 'PANTHEON_PROJECT') {
        problems.push(`${field}.env.${key} is not a recognised key (allowed: PANTHEON_HOME, PANTHEON_PROJECT)`);
      }
    }
  }

  return problems;
}

/**
 * Structural comparison for `.codex/hooks.json`.
 *
 * @param {string} text contents of the on-disk file
 * @returns {string[]} problems; empty means structurally valid
 */
export function validateCodexHooks(text) {
  /** @type {string[]} */
  const problems = [];

  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return [`not valid JSON (${/** @type {Error} */ (error).message})`];
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return ['top level must be a JSON object'];
  }

  const top = /** @type {Record<string, unknown>} */ (parsed);
  for (const key of Object.keys(top)) {
    if (key !== 'description' && key !== 'hooks') {
      problems.push(`top-level key ${key} is not recognised (allowed: description, hooks)`);
    }
  }

  const hooks = top.hooks;
  if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) {
    problems.push('hooks must be an object');
    return problems;
  }

  const events = Object.keys(/** @type {Record<string, unknown>} */ (hooks));
  if (events.length !== 1 || events[0] !== 'PreToolUse') {
    problems.push(`hooks must declare exactly ["PreToolUse"], got ${JSON.stringify(events)}`);
  }

  const groups = /** @type {Record<string, unknown>} */ (hooks).PreToolUse;
  if (!Array.isArray(groups) || groups.length === 0) {
    problems.push('hooks.PreToolUse must be a non-empty array');
    return problems;
  }

  groups.forEach((group, index) => {
    const field = `hooks.PreToolUse[${index}]`;
    if (group === null || typeof group !== 'object' || Array.isArray(group)) {
      problems.push(`${field} must be an object`);
      return;
    }
    const entry = /** @type {Record<string, unknown>} */ (group);
    for (const key of Object.keys(entry)) {
      if (key !== 'matcher' && key !== 'hooks') {
        problems.push(`${field}.${key} is not a recognised key (allowed: matcher, hooks)`);
      }
    }
    const matcher = entry.matcher;
    if (typeof matcher !== 'string' || matcher === '') {
      problems.push(`${field}.matcher must be a non-empty string`);
    } else {
      for (const token of ['Bash', 'apply_patch']) {
        if (!matcher.includes(token)) problems.push(`${field}.matcher must cover ${token}`);
      }
      // The matcher is a regex. Unanchored, it matches any tool name that merely
      // contains an alternative; the official examples use the anchored form, so
      // anything else is drift this check refuses.
      if (!(matcher.startsWith('^') && matcher.endsWith('$'))) {
        problems.push(
          `${field}.matcher must be anchored (^…$); an unanchored alternative matches any tool name that contains it`,
        );
      }
      if (matcher !== CODEX_HOOK_MATCHER) {
        problems.push(`${field}.matcher must be exactly ${JSON.stringify(CODEX_HOOK_MATCHER)}`);
      }
    }

    const handlers = entry.hooks;
    if (!Array.isArray(handlers) || handlers.length === 0) {
      problems.push(`${field}.hooks must be a non-empty array`);
      return;
    }
    handlers.forEach((handler, handlerIndex) => {
      const handlerField = `${field}.hooks[${handlerIndex}]`;
      if (handler === null || typeof handler !== 'object' || Array.isArray(handler)) {
        problems.push(`${handlerField} must be an object`);
        return;
      }
      const value = /** @type {Record<string, unknown>} */ (handler);
      for (const key of Object.keys(value)) {
        if (!['type', 'command', 'statusMessage', 'timeout'].includes(key)) {
          problems.push(`${handlerField}.${key} is not a recognised key`);
        }
      }
      if (value.type !== 'command') problems.push(`${handlerField}.type must be "command"`);
      const command = value.command;
      if (typeof command !== 'string' || command === '') {
        problems.push(`${handlerField}.command must be a non-empty string`);
      } else if (!endsWith(command, CODEX_HOOK_PATH)) {
        problems.push(`${handlerField}.command must end with ${CODEX_HOOK_PATH}`);
      }
      if ('timeout' in value && typeof value.timeout !== 'number') {
        problems.push(`${handlerField}.timeout must be a number of seconds`);
      }
    });
  });

  return problems;
}
