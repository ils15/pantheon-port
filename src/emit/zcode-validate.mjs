/**
 * Structural checks for `.zcode/config.json`, the file `install/setup.mjs` rewrites.
 *
 * Byte comparison cannot apply here: setup writes the bundle root into every
 * entry point. The check accepts any absolute root, requires the sections this
 * bundle emits, and rejects every key the target must not see — naming the field,
 * so a drift report is actionable instead of "the file changed".
 *
 * @module emit/zcode-validate
 */

import { MCP_BUNDLE_DIR, MCP_SERVERS, MCP_VENV_PYTHON_SUFFIXES, ZCODE_HOOK_MATCHER, ZCODE_HOOK_PATH } from '../vocab/tables.mjs';
import { HOOK_EXECUTABLE, HOOK_TYPE } from './zcode-config.mjs';

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Normalise a path-ish string for suffix checks so a Windows separator does not
 * hide a wrong entry point.
 *
 * @param {string} value
 * @returns {string}
 */
function suffix(value) {
  return value.replace(/\\/g, '/').replace(/["']/g, '');
}

/**
 * Structural comparison for `.zcode/config.json`.
 *
 * The expected template is passed in so the check knows which sections this
 * bundle actually emits: a config that has lost the whole `mcp` key is drift,
 * not a source without Python servers.
 *
 * @param {string} text contents of the on-disk file
 * @param {string} [expected] the template as regenerated, placeholders unresolved
 * @returns {string[]} problems; empty means structurally valid
 */
export function validateZcodeConfig(text, expected) {
  /** @type {string[]} */
  const problems = [];

  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return [`not valid JSON (${/** @type {Error} */ (error).message})`];
  }
  if (!isPlainObject(parsed)) return ['top level must be a JSON object'];

  const document = /** @type {Record<string, unknown>} */ (parsed);
  const topKeys = Object.keys(document).sort();
  for (const key of topKeys) {
    if (key !== 'mcp' && key !== 'hooks') {
      problems.push(`top-level key ${key} is not recognised (allowed: mcp, hooks)`);
    }
  }

  if (expected !== undefined) {
    /** @type {string[]} */
    let expectedTop = [];
    try {
      expectedTop = Object.keys(/** @type {Record<string, unknown>} */ (JSON.parse(expected))).sort();
    } catch {
      problems.push('the expected template is not valid JSON — emitter bug');
    }
    for (const key of expectedTop) {
      if (!(key in document)) problems.push(`top-level key ${key} is missing`);
    }
    for (const key of topKeys) {
      if ((key === 'mcp' || key === 'hooks') && !expectedTop.includes(key)) {
        problems.push(`top-level key ${key} is not emitted by this bundle`);
      }
    }
  }

  if ('mcp' in document) {
    checkMcp(document.mcp, problems);
  }

  if (!('hooks' in document)) {
    problems.push('hooks block is missing');
  } else {
    checkHooks(document.hooks, problems);
  }

  return problems;
}

/**
 * @param {unknown} value
 * @param {string[]} problems
 */
function checkMcp(value, problems) {
  if (!isPlainObject(value)) {
    problems.push('mcp must be an object');
    return;
  }
  const mcp = /** @type {Record<string, unknown>} */ (value);
  for (const key of Object.keys(mcp)) {
    if (key !== 'servers') problems.push(`mcp.${key} is not a recognised key (allowed: servers)`);
  }

  const servers = mcp.servers;
  if (!isPlainObject(servers)) {
    problems.push('mcp.servers must be an object');
    return;
  }

  const expectedNames = MCP_SERVERS.map((server) => server.name);
  const present = Object.keys(/** @type {Record<string, unknown>} */ (servers));
  for (const name of expectedNames) {
    if (!present.includes(name)) problems.push(`mcp.servers.${name} is missing`);
  }
  for (const name of present) {
    if (!expectedNames.includes(name)) problems.push(`mcp.servers.${name} is an unexpected server`);
  }

  for (const server of MCP_SERVERS) {
    const entry = /** @type {unknown} */ (/** @type {Record<string, unknown>} */ (servers)[server.name]);
    if (entry === undefined) continue;
    if (!isPlainObject(entry)) {
      problems.push(`mcp.servers.${server.name} must be an object`);
      continue;
    }
    const field = `mcp.servers.${server.name}`;
    const record = /** @type {Record<string, unknown>} */ (entry);

    if ('type' in record) {
      problems.push(`${field}.type is forbidden (a bare command means stdio)`);
    }
    for (const key of Object.keys(record)) {
      if (key === 'type') continue;
      if (key !== 'command' && key !== 'args' && key !== 'env' && key !== 'enable') {
        problems.push(`${field}.${key} is not a recognised key (allowed: command, args, env, enable)`);
      }
    }
    if ('enable' in record && typeof record.enable !== 'boolean') {
      problems.push(`${field}.enable must be a boolean`);
    }

    const command = record.command;
    if (typeof command !== 'string' || command === '') {
      problems.push(`${field}.command must be a non-empty string`);
    } else if (!MCP_VENV_PYTHON_SUFFIXES.some((suffixPath) => suffix(command).endsWith(suffixPath))) {
      problems.push(`${field}.command must end with ${MCP_VENV_PYTHON_SUFFIXES.join(' or ')}`);
    }

    const args = record.args;
    if (!Array.isArray(args) || args.length === 0) {
      problems.push(`${field}.args must be a non-empty array`);
    } else if (!args.every((arg) => typeof arg === 'string' && arg !== '')) {
      problems.push(`${field}.args must contain non-empty strings only`);
    } else if (!suffix(/** @type {string} */ (args[0])).endsWith(`${MCP_BUNDLE_DIR}/servers/${server.file}`)) {
      problems.push(`${field}.args[0] must end with ${MCP_BUNDLE_DIR}/servers/${server.file}`);
    }

    const env = record.env;
    if (!isPlainObject(env)) {
      problems.push(`${field}.env must be an object`);
      continue;
    }
    const envRecord = /** @type {Record<string, unknown>} */ (env);
    for (const key of ['PANTHEON_HOME', 'PANTHEON_PROJECT']) {
      const value = envRecord[key];
      if (typeof value !== 'string' || value.trim() === '') {
        problems.push(`${field}.env.${key} must be a non-empty string`);
      }
    }
    for (const key of Object.keys(envRecord)) {
      if (key !== 'PANTHEON_HOME' && key !== 'PANTHEON_PROJECT') {
        problems.push(`${field}.env.${key} is not a recognised key (allowed: PANTHEON_HOME, PANTHEON_PROJECT)`);
      }
    }
  }
}

/**
 * @param {unknown} value
 * @param {string[]} problems
 */
function checkHooks(value, problems) {
  if (!isPlainObject(value)) {
    problems.push('hooks must be an object');
    return;
  }
  const hooks = /** @type {Record<string, unknown>} */ (value);

  for (const key of Object.keys(hooks)) {
    if (!['enabled', 'events', 'timeoutMs', 'maxOutputBytes'].includes(key)) {
      problems.push(`hooks.${key} is not a recognised key (allowed: enabled, events, timeoutMs, maxOutputBytes)`);
    }
  }
  if (hooks.enabled !== true) {
    problems.push('hooks.enabled must be true (the host ignores the block otherwise)');
  }

  const events = hooks.events;
  if (!isPlainObject(events)) {
    problems.push('hooks.events must be an object');
    return;
  }
  const eventNames = Object.keys(/** @type {Record<string, unknown>} */ (events));
  if (eventNames.length !== 1 || eventNames[0] !== 'PreToolUse') {
    problems.push(`hooks.events must declare exactly ["PreToolUse"], got ${JSON.stringify(eventNames)}`);
  }

  const groups = /** @type {unknown} */ (/** @type {Record<string, unknown>} */ (events).PreToolUse);
  if (!Array.isArray(groups) || groups.length === 0) {
    problems.push('hooks.events.PreToolUse must be a non-empty array');
    return;
  }

  groups.forEach((group, index) => {
    const field = `hooks.events.PreToolUse[${index}]`;
    if (!isPlainObject(group)) {
      problems.push(`${field} must be an object`);
      return;
    }
    const record = /** @type {Record<string, unknown>} */ (group);
    for (const key of Object.keys(record)) {
      if (key !== 'matcher' && key !== 'hooks') {
        problems.push(`${field}.${key} is not a recognised key (allowed: matcher, hooks)`);
      }
    }

    const matcher = record.matcher;
    if (typeof matcher !== 'string' || matcher === '') {
      problems.push(`${field}.matcher must be a non-empty string`);
    } else {
      for (const token of ZCODE_HOOK_MATCHER.split('|')) {
        if (!matcher.split('|').includes(token)) problems.push(`${field}.matcher must cover ${token}`);
      }
    }

    const handlers = record.hooks;
    if (!Array.isArray(handlers) || handlers.length === 0) {
      problems.push(`${field}.hooks must be a non-empty array`);
      return;
    }
    handlers.forEach((handler, handlerIndex) => {
      const handlerField = `${field}.hooks[${handlerIndex}]`;
      if (!isPlainObject(handler)) {
        problems.push(`${handlerField} must be an object`);
        return;
      }
      const entry = /** @type {Record<string, unknown>} */ (handler);
      for (const key of Object.keys(entry)) {
        if (!['type', 'command', 'args', 'timeoutMs', 'timeout', 'enabled', 'statusMessage', 'async'].includes(key)) {
          problems.push(`${handlerField}.${key} is not a recognised key`);
        }
      }
      if (entry.type !== HOOK_TYPE) problems.push(`${handlerField}.type must be "${HOOK_TYPE}"`);
      if (entry.command !== HOOK_EXECUTABLE) {
        problems.push(`${handlerField}.command must be "${HOOK_EXECUTABLE}"`);
      }
      const args = entry.args;
      if (!Array.isArray(args) || args.length === 0) {
        problems.push(`${handlerField}.args must be a non-empty array`);
      } else if (!args.every((arg) => typeof arg === 'string' && arg !== '')) {
        problems.push(`${handlerField}.args must contain non-empty strings only`);
      } else if (!suffix(/** @type {string} */ (args[0])).endsWith(ZCODE_HOOK_PATH)) {
        problems.push(`${handlerField}.args[0] must end with ${ZCODE_HOOK_PATH}`);
      }
      if ('timeoutMs' in entry && typeof entry.timeoutMs !== 'number') {
        problems.push(`${handlerField}.timeoutMs must be a number of milliseconds`);
      }
    });
  });
}
