/**
 * `.mcp.json` shape: the template the bundle ships and the structural check
 * `--check` runs against the file after `install/setup.mjs` resolves it.
 *
 * Byte comparison cannot apply here: setup writes the bundle root into every
 * entry point. The check accepts any root, and rejects everything else.
 *
 * @module emit/mcp-json
 */

import { MCP_BUNDLE_DIR, MCP_BUNDLE_PLACEHOLDER, MCP_HOME_DIR, MCP_SERVERS, MCP_VENV_PYTHON_SUFFIXES } from '../vocab/tables.mjs';

/**
 * `mcpServers` template. Values keep `${PANTHEON_BUNDLE_ROOT}` unresolved until
 * `install/setup.mjs` performs the single host-specific substitution.
 *
 * For stdio servers the target infers the transport, so no `type` key is
 * emitted, and no `cwd` either: both servers resolve every path from
 * `PANTHEON_HOME`/`PANTHEON_PROJECT`, which are injected here because the
 * launcher does not provide them.
 *
 * @returns {string}
 */
export function renderMcpJson() {
  /** @type {Record<string, {command: string, args: string[], env: Record<string, string>}>} */
  const servers = {};
  for (const server of MCP_SERVERS) {
    servers[server.name] = {
      command: `${MCP_BUNDLE_PLACEHOLDER}/${MCP_BUNDLE_DIR}/venv/bin/python3`,
      args: [`${MCP_BUNDLE_PLACEHOLDER}/${MCP_BUNDLE_DIR}/servers/${server.file}`],
      env: {
        PANTHEON_HOME: `${MCP_BUNDLE_PLACEHOLDER}/${MCP_HOME_DIR}`,
        PANTHEON_PROJECT: MCP_BUNDLE_PLACEHOLDER,
      },
    };
  }
  return `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`;
}

/**
 * Structural comparison used by `--check` for `.mcp.json`.
 *
 * `install/setup.mjs` rewrites the file with this bundle's absolute path, so a byte
 * comparison against the template would report drift forever after a single
 * setup run. The check therefore validates the shape instead: any absolute root
 * is accepted, the transport keys the target must not see are rejected, and each
 * failure names the exact field.
 *
 * @param {string} text contents of the on-disk `.mcp.json`
 * @returns {string[]} problems; empty means the file is structurally valid
 */
export function validateMcpJson(text) {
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
  const topKeys = Object.keys(top);
  if (topKeys.length !== 1 || topKeys[0] !== 'mcpServers') {
    problems.push(`top-level keys must be exactly ["mcpServers"], got ${JSON.stringify(topKeys)}`);
  }

  const servers = top.mcpServers;
  if (servers === null || typeof servers !== 'object' || Array.isArray(servers)) {
    problems.push('mcpServers must be an object');
    return problems;
  }

  const expected = MCP_SERVERS.map((server) => server.name);
  const present = Object.keys(/** @type {Record<string, unknown>} */ (servers));
  for (const name of expected) {
    if (!present.includes(name)) problems.push(`mcpServers.${name} is missing`);
  }
  for (const name of present) {
    if (!expected.includes(name)) problems.push(`mcpServers.${name} is an unexpected server`);
  }

  for (const server of MCP_SERVERS) {
    const entry = /** @type {Record<string, unknown> | undefined} */ (
      /** @type {Record<string, unknown>} */ (servers)[server.name]
    );
    if (entry === undefined) continue;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push(`mcpServers.${server.name} must be an object`);
      continue;
    }

    const field = `mcpServers.${server.name}`;
    if ('type' in entry) {
      problems.push(`${field}.type is forbidden (stdio transport is inferred by the target)`);
    }
    if ('cwd' in entry) {
      problems.push(`${field}.cwd is forbidden (both servers resolve every path from env)`);
    }
    for (const key of Object.keys(entry)) {
      if (key === 'type' || key === 'cwd') continue;
      if (key !== 'command' && key !== 'args' && key !== 'env') {
        problems.push(`${field}.${key} is not a recognised key (allowed: command, args, env)`);
      }
    }

    const command = entry.command;
    if (typeof command !== 'string' || command === '') {
      problems.push(`${field}.command must be a non-empty string`);
    } else if (!MCP_VENV_PYTHON_SUFFIXES.some((suffixPath) => suffix(command).endsWith(suffixPath))) {
      problems.push(`${field}.command must end with ${MCP_VENV_PYTHON_SUFFIXES.join(' or ')}`);
    }

    const args = entry.args;
    if (!Array.isArray(args) || args.length === 0) {
      problems.push(`${field}.args must be a non-empty array`);
    } else if (!args.every((arg) => typeof arg === 'string' && arg !== '')) {
      problems.push(`${field}.args must contain non-empty strings only`);
    } else if (!suffix(args[0]).endsWith(`${MCP_BUNDLE_DIR}/servers/${server.file}`)) {
      problems.push(`${field}.args[0] must end with ${MCP_BUNDLE_DIR}/servers/${server.file}`);
    }

    const env = entry.env;
    if (env === null || typeof env !== 'object' || Array.isArray(env)) {
      problems.push(`${field}.env must be an object`);
      continue;
    }
    for (const key of ['PANTHEON_HOME', 'PANTHEON_PROJECT']) {
      const value = /** @type {Record<string, unknown>} */ (env)[key];
      if (typeof value !== 'string' || value.trim() === '') {
        problems.push(`${field}.env.${key} must be a non-empty string`);
      }
    }
  }

  return problems;
}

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
