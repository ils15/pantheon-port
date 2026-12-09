/**
 * Guard artefacts: the deny-first `settings.json`, the per-agent hook and its
 * README. Kept in one module so the three files are generated from the same
 * closed tables the portability report reads.
 *
 * @module emit/guard
 */

import fs from 'node:fs';
import {
  AGENT_ENFORCEMENT,
  DEFAULT_ENFORCEMENT,
  GUARD_DENY_RULES,
  GUARD_HOOK_PATH,
  GUARD_MATCHER,
  GUARD_SETTINGS_PATH,
} from '../vocab/tables.mjs';

/** The hook is a checked-in asset copied byte for byte into the target tree. */
const GUARD_SOURCE_URL = new URL('../assets/pantheon-guard.mjs', import.meta.url);

/** Emitted path of the hook README. */
export const GUARD_README_PATH = '.claude/hooks/README.md';

/**
 * @returns {string} hook source, verbatim
 */
export function readGuardSource() {
  const source = fs.readFileSync(GUARD_SOURCE_URL, 'utf8');
  return source.endsWith('\n') ? source : `${source}\n`;
}

/**
 * Enforcement status of one agent id.
 *
 * @param {string} id
 * @returns {{status: 'instrumented'|'allowlist-only'|'prose-only', scope: string, binding: string|null}}
 */
export function enforcementFor(id) {
  return AGENT_ENFORCEMENT[id] ?? DEFAULT_ENFORCEMENT;
}

/**
 * @returns {string}
 */
export function renderSettingsJson() {
  const settings = {
    permissions: {
      allow: [],
      ask: [],
      deny: [...GUARD_DENY_RULES],
    },
    hooks: {
      PreToolUse: [
        {
          matcher: GUARD_MATCHER,
          hooks: [{ type: 'command', command: `node ${GUARD_HOOK_PATH}` }],
        },
      ],
    },
  };
  return `${JSON.stringify(settings, null, 2)}\n`;
}

/**
 * @returns {string}
 */
export function renderHookReadme() {
  const lines = [];
  const push = (/** @type {string} */ line = '') => lines.push(line);

  push('# `.claude/hooks/` — Pantheon guard');
  push();
  push('Claude Code agent frontmatter has no per-agent permission scoping, and no');
  push('tool call carries the identity of the agent that made it. The scope the');
  push('Pantheon source declares per agent is therefore **instrumented** here, not');
  push('enforced: the hook can only discriminate the agent when an explicit binding');
  push('arrives. With no binding the rule is **prose only** in the agent prompt.');
  push();
  push(`\`pantheon-guard.mjs\` is registered as a \`PreToolUse\` hook in \`${GUARD_SETTINGS_PATH}\``);
  push(`for \`${GUARD_MATCHER}\`. It reads the hook payload from stdin and decides by exit code:`);
  push();
  push('| Exit | Meaning |');
  push('|---|---|');
  push('| `0` | allow |');
  push('| `2` | block — the reason goes to stderr and back to the model |');
  push();
  push('It never runs the received command, never evaluates input, never reads a');
  push('project file and never writes to disk.');
  push();
  push('## Rules, applied only when `agent_type` matches');
  push();
  push('| Agent | Rule |');
  push('|---|---|');
  for (const [id, rule] of Object.entries(AGENT_ENFORCEMENT)) {
    push(`| \`${id}\` | ${rule.scope} |`);
  }
  push('| every other agent | allowed — the `tools:` allowlist is the only restriction |');
  push();
  push('## Instrumented vs prose');
  push();
  push('Instrumented **by this hook**, and only with an explicit binding: the four');
  push('rules above. Enforced **globally** by');
  push(`\`${GUARD_SETTINGS_PATH}\`: ${GUARD_DENY_RULES.map((rule) => `\`${rule}\``).join(', ')} —`);
  push('those apply to every agent and depend on no agent identity.');
  push();
  push('Enforced **nowhere** beyond the `tools:` list: everything else the source');
  push('declares per agent — delegation targets, MCP tool allowlists, skill scoping,');
  push('scoped path grants such as `write: {"*": deny, ".pantheon/**": allow}` —');
  push('remains prose. `PORTABILITY.md` §d records the status of all 8 agents.');
  push();
  push('## How the `iris` shell rule is judged');
  push();
  push('`iris` is not judged by a prefix. The command is segmented first — on `;`,');
  push('newline, `&&`, `||`, `|`, `|&`, `&`, backticks, `$( )`, `<( )`, `>( )` and the');
  push('payload of `bash -c` (three levels deep) — and **every** segment must name');
  push('`git` or `gh` as its program, after leading `X=...` assignments and the');
  push('trivial wrappers `env`, `nohup`, `command`, `exec` and `xargs` are removed.');
  push('One offending segment blocks the whole command and is named on stderr:');
  push();
  push('```');
  push('PANTHEON_GUARD: iris só executa git/gh — segmento "curl x" bloqueado (…)');
  push('```');
  push();
  push('Segments this parser cannot name are refused rather than guessed at: a');
  push('variable program (`$X`, `${IFS}`), `eval`, `source`, an elevation wrapper');
  push('(`sudo`), a shell wrapper (`bash`, `sh`), a subshell parenthesis or a payload');
  push('nested more than three levels deep. Quoted text is never split:');
  push('`git commit -m "fix; not a separator"` stays one segment.');
  push();
  push('This is a command allowlist, not a sandbox. `git` itself can still run');
  push('arbitrary commands through aliases, `-c` configuration and hooks, so the rule');
  push('bounds what `iris` does by accident, not what a hostile agent could do.');
  push();
  push('## The `agent_type` dependency (read this before trusting the hook)');
  push();
  push('The rules above are keyed on `agent_type` in the hook payload. It is **not yet');
  push('proven** that Claude Code sends that field, so the status of these four rules');
  push('is `instrumented`: the binding is explicit, and without it the rule does not');
  push('exist. When the field is absent the hook allows the call and prints:');
  push();
  push('```');
  push('PANTHEON_GUARD: agent_type ausente, regra por agente não aplicada');
  push('```');
  push();
  push('Fail-open is deliberate: blocking every call because a field is missing would');
  push('break the session, and claiming enforcement that cannot fire would be worse than');
  push('the prose it replaces. If the field is absent at runtime, the four agents below');
  push('are **`prose-only`**, and `PORTABILITY.md` §d must be read that way. The binding is');
  push('explicit: only the payload field names the agent, and');
  push(`\`node ${GUARD_HOOK_PATH} --self-test\` proves the rule logic, not the binding.`);
  push();
  push('## Verification');
  push();
  push('```sh');
  push(`node ${GUARD_HOOK_PATH} --self-test`);
  push('```');
  push();
  push('Runs the full synthetic matrix plus three stdin/exit-code cases and prints');
  push('PASS/FAIL per case. This proves the rule logic, not the payload.');
  push();
  push('To prove the real payload, inside a Claude Code session:');
  push();
  push('1. Point the `PreToolUse` command in `.claude/settings.json` at');
  push(`   \`node ${GUARD_HOOK_PATH} --log\` (same decisions, plus one line of telemetry).`);
  push('2. Trigger a `Write` from any agent that has an edit grant (e.g. `aphrodite`).');
  push('3. Inspect stderr for `PANTHEON_GUARD_LOG: agent_type=… payload_keys=…`.');
  push();
  push('`agent_type=<ausente>` means the per-agent rules above never fire: those');
  push('agents are `prose-only` in `PORTABILITY.md`, and `instrumented` is never');
  push('rewritten as `enforced`.');
  push();
  return `${lines.join('\n')}\n`;
}

/**
 * @returns {Map<string, string>} the three guard artefacts, keyed by relative path
 */
export function guardFiles() {
  return new Map([
    [GUARD_SETTINGS_PATH, renderSettingsJson()],
    [GUARD_HOOK_PATH, readGuardSource()],
    [GUARD_README_PATH, renderHookReadme()],
  ]);
}
