/**
 * zcode `.zcode/config.json`: the template the bundle ships.
 *
 * Two facts shape this file.
 *
 * 1. JSON, and JSON only: zcode rejects a config that carries a comment, so the
 *    whole document is built as an object and serialised — never by string
 *    concatenation.
 * 2. Two top-level keys, both documented: `mcp.servers` (`command`, `args`,
 *    `env`, optional `enable`) and `hooks` (`enabled` + `events.<Event>`). No
 *    `features`, no `permission`, no key whose effect this port cannot name.
 *
 * The structural check `--check` runs after `install/setup.mjs` resolves the placeholder
 * lives in `./zcode-validate.mjs`.
 *
 * @module emit/zcode-config
 */

import {
  MCP_BUNDLE_DIR,
  MCP_BUNDLE_PLACEHOLDER,
  MCP_HOME_DIR,
  MCP_SERVERS,
  ZCODE_HOOK_MATCHER,
  ZCODE_HOOK_PATH,
} from '../vocab/tables.mjs';

/** Placeholder resolved by `install/setup.mjs`. */
const ZCODE_PLACEHOLDER = MCP_BUNDLE_PLACEHOLDER;

/** Hook executor: `process` runs `command` + `args` through argv, no shell. */
export const HOOK_TYPE = 'process';

/** Executable that runs the adapter. `node` must be on `PATH`. */
export const HOOK_EXECUTABLE = 'node';

/** Per-hook timeout, in milliseconds (`timeoutMs`, not the compatibility `timeout`). */
const HOOK_TIMEOUT_MS = 10000;

/**
 * `mcp.servers` entries. stdio is the transport a bare `command` implies, so no
 * `type` key is emitted — the remote transports are `sse`/`http` and would need
 * one. Both servers resolve every path from the environment, so no `cwd`.
 *
 * @returns {Record<string, {command: string, args: string[], env: Record<string, string>}>}
 */
function zcodeMcpServers() {
  /** @type {Record<string, {command: string, args: string[], env: Record<string, string>}>} */
  const servers = {};
  for (const server of MCP_SERVERS) {
    servers[server.name] = {
      command: `${ZCODE_PLACEHOLDER}/${MCP_BUNDLE_DIR}/venv/bin/python3`,
      args: [`${ZCODE_PLACEHOLDER}/${MCP_BUNDLE_DIR}/servers/${server.file}`],
      env: {
        PANTHEON_HOME: `${ZCODE_PLACEHOLDER}/${MCP_HOME_DIR}`,
        PANTHEON_PROJECT: ZCODE_PLACEHOLDER,
      },
    };
  }
  return servers;
}

/**
 * The `hooks` block of the native config: `enabled` is mandatory there (the host
 * ignores the block without it) and `events` holds the registrations — the flat
 * `hooks.<Event>` shape belongs to a plugin's `hooks/hooks.json`, not to this
 * file.
 *
 * @returns {Record<string, unknown>}
 */
function zcodeHooksBlock() {
  return {
    enabled: true,
    events: {
      PreToolUse: [
        {
          matcher: ZCODE_HOOK_MATCHER,
          hooks: [
            {
              type: HOOK_TYPE,
              command: HOOK_EXECUTABLE,
              args: [`${ZCODE_PLACEHOLDER}/${ZCODE_HOOK_PATH}`],
              timeoutMs: HOOK_TIMEOUT_MS,
            },
          ],
        },
      ],
    },
  };
}

/**
 * The whole config document, as an object. `includeMcp` is false when the source
 * has no `src/mcp/`: the hook block does not depend on the Python servers, and
 * dropping it would remove the only enforcement-adjacent artefact for a reason
 * that has nothing to do with the guard.
 *
 * @param {{includeMcp?: boolean}} [options]
 * @returns {Record<string, unknown>}
 */
export function zcodeConfigObject(options = {}) {
  const includeMcp = options.includeMcp !== false;
  /** @type {Record<string, unknown>} */
  const document = {};
  if (includeMcp) document.mcp = { servers: zcodeMcpServers() };
  document.hooks = zcodeHooksBlock();
  return document;
}

/**
 * The emitted template, with `${PANTHEON_BUNDLE_ROOT}` still unresolved.
 *
 * @param {{includeMcp?: boolean}} [options]
 * @returns {string}
 */
export function renderZcodeConfig(options = {}) {
  return `${JSON.stringify(zcodeConfigObject(options), null, 2)}\n`;
}
