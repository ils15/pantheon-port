/**
 * Codex `config.toml` and `hooks.json`: the templates the bundle ships.
 *
 * Both files carry `${PANTHEON_BUNDLE_ROOT}` until `install/setup.mjs` substitutes
 * the absolute bundle path, so `--check` validates them structurally instead of
 * byte for byte. That validation lives in `./codex-validate.mjs`; the emitted
 * paths live here because the emitter and the validator both need them.
 *
 * @module emit/codex-config
 */

import { MCP_BUNDLE_DIR, MCP_HOME_DIR, MCP_SERVERS } from '../vocab/tables.mjs';
import { toToml } from './toml.mjs';

/** Placeholder resolved by `install/setup.mjs`. */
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
 *
 * Anchored on purpose, following the official TOML examples (`^Bash$`): the
 * matcher is a regex, so an unanchored alternative would also match any future
 * tool whose name merely contains `Bash`.
 */
export const CODEX_HOOK_MATCHER = '^(Bash|apply_patch|Edit|Write)$';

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

/**
 * The pending improvement, as markdown lines shared by `codex/README.md` and
 * `PORTABILITY.md`.
 *
 * Kept out of the code on purpose: the hypothesis (same `turn_id` in
 * `PreToolUse` and `SubagentStart`) is documented but the **equality is not**
 * (research note C5). Implementing a binding on it would fail open silently or,
 * worse, attribute a call to the wrong agent. The manual binding remains the
 * supported path until LACUNAS L2 is executed.
 *
 * @type {readonly string[]}
 */
export const CODEX_PENDING_BINDING = Object.freeze([
  '### Melhoria pendente: binding automático',
  '',
  '**Hipótese.** O `SubagentStart` recebe um `turn_id` descrito da mesma forma que',
  'o de `PreToolUse`, e hooks de subagente usam o `session_id` do pai. Se for o',
  '**mesmo** turn, um hook pode gravar `turn_id → agent_type` e o `PreToolUse`',
  'seguinte resolve o agente sem `PANTHEON_GUARD_AGENT` / `--agent`.',
  '',
  '**Estado.** Não implementado. A igualdade de `turn_id` **não está provada** em',
  'fonte pública: só o compartilhamento de `session_id` é documentado',
  '(`learn.chatgpt.com/docs/hooks.md`, C5). Um binding baseado na suposição',
  'falharia aberto em silêncio ou culparia o agente errado.',
  '',
  '**Experimento (LACUNAS L2).** Registrar `PreToolUse` e `SubagentStart` gravando',
  '`{turn_id, agent_id, agent_type, session_id}` em um `.jsonl`; invocar um',
  'subagente que faça uma chamada de ferramenta; comparar os registros.',
  '',
  '**Critério de aceitação.** Para uma mesma invocação, o `turn_id` do',
  '`SubagentStart` aparece em pelo menos um `PreToolUse` do subagente, com',
  '`session_id` igual, e o agente resolvido é o que executou a chamada. Até lá o',
  'binding manual (`PANTHEON_GUARD_AGENT` / `--agent`) continua sendo o caminho.',
  '',
]);

/**
 * Short install note shipped next to the bundle's `setup.sh` / `setup.cmd`.
 *
 * It exists because the placeholder in `.codex/config.toml` and
 * `.codex/hooks.json` is literal until setup runs, **and** because a non-managed
 * Codex hook does not run until the user approves it in `/hooks`. Both steps are
 * stated before any claim about the guard.
 *
 * @returns {string}
 */
export function renderCodexReadme() {
  return `# Codex bundle

Generated by \`pantheon-port\`. Do not edit by hand — regenerate instead.

## Order of operations

1. Generate the bundle (\`node bin/port.mjs --target codex --source <checkout>\`).
2. Run \`./setup.sh\` (POSIX) or \`setup.cmd\` (Windows) once, inside the
   extracted bundle. Both call \`install/setup.mjs\` and need **Node 20+**; the
   installer creates the shared venv (Python 3.11+, found as \`python3\`,
   \`python\` or \`py -3\`), installs \`mcp/requirements.txt\` and resolves
   \`\${PANTHEON_BUNDLE_ROOT}\` in \`.codex/config.toml\` and \`.codex/hooks.json\`.
3. Open Codex in this workspace, run \`/hooks\` and approve the \`pantheon-guard\`
   hook.

## Hook trust

Codex runs a non-managed hook only after you review and trust it. The approval is
bound to the **script hash**: regenerate the bundle or edit the hook, and Codex
asks again. Until then the hook **does not run** — no rule is applied, and every
per-specialist restriction falls back to \`prose-only\`. The explicit binding
(\`PANTHEON_GUARD_AGENT=iris codex\` or \`--agent iris\`) is what makes those rules
\`instrumented\`; trust alone does not bind an agent.

\`--dangerously-bypass-hook-trust\` exists, but it is **not recommended**: it
removes the review step that makes the hook trustworthy in the first place.

## Binding an agent

\`\`\`sh
PANTHEON_GUARD_AGENT=iris codex
\`\`\`

The same binding can be given to the adapter as \`--agent iris\` in the hook
command. Without a binding the shared rule matrix fails open and prints
\`PANTHEON_GUARD: agent_type ausente, regra por agente não aplicada\`.

${CODEX_PENDING_BINDING.join('\n')}`;
}
