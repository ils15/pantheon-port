/**
 * Codex `config.toml` and `hooks.json`: the templates the bundle ships.
 *
 * Both files carry `${PANTHEON_BUNDLE_ROOT}` until `codex/setup.sh` substitutes
 * the absolute bundle path, so `--check` validates them structurally instead of
 * byte for byte. That validation lives in `./codex-validate.mjs`; the emitted
 * paths live here because the emitter and the validator both need them.
 *
 * @module emit/codex-config
 */

import { MCP_BUNDLE_DIR, MCP_HOME_DIR, MCP_SERVERS } from '../vocab/tables.mjs';
import { toToml } from './toml.mjs';

/** Placeholder resolved by `codex/setup.sh`. */
export const CODEX_PLACEHOLDER = '${PANTHEON_BUNDLE_ROOT}';

/** Hook the bundle registers. Also the path the structural check expects. */
export const CODEX_HOOK_PATH = '.codex/hooks/guard-codex.mjs';

/** Emitted path of the Codex config file. */
export const CODEX_CONFIG_PATH = '.codex/config.toml';

/** Emitted path of the Codex hook registration. */
export const CODEX_HOOKS_PATH = '.codex/hooks.json';

/**
 * The matcher filters Codex tool names; `Edit`/`Write` are apply_patch aliases,
 * so these alternatives also cover the canonical `apply_patch` name.
 */
export const CODEX_HOOK_MATCHER = 'Bash|apply_patch|Edit|Write';

/**
 * `[mcp_servers.<name>]` with the same semantics as `.mcp.json`: stdio is
 * inferred, every path resolves from `PANTHEON_HOME`/`PANTHEON_PROJECT`, so no
 * `type`, no `cwd` and no `model_provider` appears anywhere.
 *
 * @returns {string}
 */
export function renderCodexConfig() {
  /** @type {Record<string, Record<string, unknown>>} */
  const servers = {};
  for (const server of MCP_SERVERS) {
    servers[server.name] = {
      command: `${CODEX_PLACEHOLDER}/${MCP_BUNDLE_DIR}/venv/bin/python3`,
      args: [`${CODEX_PLACEHOLDER}/${MCP_BUNDLE_DIR}/servers/${server.file}`],
      env: {
        PANTHEON_HOME: `${CODEX_PLACEHOLDER}/${MCP_HOME_DIR}`,
        PANTHEON_PROJECT: CODEX_PLACEHOLDER,
      },
    };
  }
  return toToml({ mcp_servers: servers });
}

/**
 * One `PreToolUse` matcher group with one command handler. The command is a
 * placeholder path, resolved by setup; the hook cannot run before that, which
 * is deliberate: a hook pointing at a path that does not exist is not silent
 * enforcement, it is an error the user sees.
 *
 * @returns {string}
 */
export function renderCodexHooks() {
  const document = {
    description: 'Pantheon guard: block writes and shell calls the bound agent is not allowed to make.',
    hooks: {
      PreToolUse: [
        {
          matcher: CODEX_HOOK_MATCHER,
          hooks: [
            {
              type: 'command',
              command: `node "${CODEX_PLACEHOLDER}/${CODEX_HOOK_PATH}"`,
              statusMessage: 'Pantheon guard',
              timeout: 10,
            },
          ],
        },
      ],
    },
  };
  return `${JSON.stringify(document, null, 2)}\n`;
}
