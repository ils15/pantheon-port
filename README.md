# pantheon-port

Compiler that ports the **pantheon-opencode** agent pack to four target layouts:
**Claude Code**, **Cline**, **Codex** and **zcode**. One source of truth (the
OpenCode pack), one generated tree per target, and a report that names every
feature the target cannot express.

```
pantheon-opencode (read-only)     dist/claude-code/         dist/cline/                 dist/codex/                 dist/zcode/
  src/agents/*.md            ──┐    .claude/agents/<id>.md    .clinerules/<id>.md         .codex/agents/<id>.toml     agents/<id>.md (user scope)
  src/skills/<id>/SKILL.md   ──┤    .claude/skills/<id>/…     skills/<id>/…               .agents/skills/<id>/…       .agents/skills/<id>/…
  commands/*.md              ──┼──▶ .claude/commands/<id>.md  .clinerules/workflows/<id>  (not emitted — see report)  commands/<id>.md
  src/instructions/*.md      ──┤    CLAUDE.md                 (not emitted)               AGENTS.md + zeus.toml       AGENTS.md (shared only)
  src/mcp/*.py               ──┤    mcp/servers/ + mcp-home/  —                          mcp/servers/ + mcp-home/    mcp/servers/ + mcp-home/
  src/routing.yml            ──┘    .mcp.json                 —                          .codex/config.toml          .zcode/config.json
                                    .claude/settings.json     —                          .codex/hooks.json           (hook block inside the config)
                                    .claude/hooks/…           —                          .codex/hooks/…              .zcode/hooks/…
                                    PORTABILITY.md            PORTABILITY.md             PORTABILITY.md              PORTABILITY.md
```

## O que este port garante

1. A política global de tools e caminhos é aplicada pelo host quando o host a suporta.
2. O allowlist `tools:` de cada artefato por agente é aplicado pelo host, mas só sabe remover uma ferramenta **inteira**: escopo de caminho não é expressável.
3. Restrição por especialista que dependa de caminho, ou da identidade do agente na chamada de ferramenta, é **convenção de prompt**: nenhum alvo expõe a identidade do agente na chamada de ferramenta.
4. Gates de aprovação humana são processo de trabalho, não permissão de ferramenta — o port não os impõe.

A matriz de especialistas do Pantheon **não** é reproduzida como enforcement em
nenhum dos quatro alvos. O hook por agente que o bundle emite é **instrumentação**:
sem binding explícito ele falha aberto, e a regra real volta a ser `prose-only`.

## Primeiro uso após clonar

`dist/` é **gerado e não versionado**: um clone limpo não traz nenhuma árvore de
saída, e isso é esperado. A consequência que confunde é que os self-tests de guard
(`npm run guard:selftest*`) e os quatro `--check` **falham até o primeiro build** —
o `--check` responde `drift detected` com uma lista de `missing:` e os guards
saem com `MODULE_NOT_FOUND` — porque apontam para arquivos que ainda não existem.
Um clone que parece quebrado nesse ponto está apenas sem `dist/`.

A ordem correta é build antes de assert:

```sh
npm ci                                             # pins do lockfile
npm run port && npm run port:cline \
  && npm run port:codex && npm run port:zcode        # gera os quatro alvos
npm test                                           # suíte completa
```

O checkout da fonte (`pantheon-opencode`) é outro passo separado, também não
versionado — está em `## Usage` logo abaixo.

## Usage

```sh
git clone --depth 1 https://github.com/ils15/pantheon-opencode .sources/pantheon-opencode
npm install

node bin/port.mjs --source .sources/pantheon-opencode --out dist/claude-code
node bin/port.mjs --source .sources/pantheon-opencode --out dist/claude-code --check
node bin/port.mjs --source .sources/pantheon-opencode --out dist/claude-code --report

node bin/port.mjs --source .sources/pantheon-opencode --out dist/cline --target cline
node bin/port.mjs --source .sources/pantheon-opencode --out dist/cline --target cline --check

node bin/port.mjs --source .sources/pantheon-opencode --out dist/codex --target codex
node bin/port.mjs --source .sources/pantheon-opencode --out dist/codex --target codex --check

node bin/port.mjs --source .sources/pantheon-opencode --out dist/zcode --target zcode
node bin/port.mjs --source .sources/pantheon-opencode --out dist/zcode --target zcode --check
```

| Flag | Behaviour |
|---|---|
| `--source <path>` | pantheon-opencode checkout. Read only: the port never writes inside it. |
| `--out <path>` | output root (default `dist/claude-code`, `dist/cline`, `dist/codex` or `dist/zcode` per target). |
| `--target <name>` | `claude` (default), `cline`, `codex` or `zcode`. |
| `--agents <a,b,c>` | emit only these agent ids. Default: all. An unknown id fails the build. |
| `--check` | regenerate in memory, compare with `--out`; exit `1` on drift (including stale/extra files). Writes nothing. Byte for byte, except the files `setup.sh` rewrites — see below. |
| `--report` | print the target's `PORTABILITY.md` to stdout. |

Exit codes: `0` success, `1` drift or port failure, `2` argument error.

## The structural comparisons: files `setup.sh` rewrites

`mcp/setup.sh` rewrites `.mcp.json`, `codex/setup.sh` rewrites
`.codex/config.toml` and `.codex/hooks.json`, and `zcode/setup.sh` rewrites
`.zcode/config.json`, each with the bundle's absolute path. A byte comparison
would report drift on every run after the first — a check that always fails is a
check people learn to ignore. `--check` therefore validates those files
**structurally**.

For `.mcp.json`:

- exactly the servers `pantheon-memory` and `pantheon-resources`, nothing else;
- each entry has `command`, `args`, `env`, nothing else;
- `command` ends in `mcp/venv/bin/python3`, `args[0]` ends in
  `mcp/servers/<file>.py` — any absolute root is accepted, the suffix is what
  matters;
- `env.PANTHEON_HOME` and `env.PANTHEON_PROJECT` are non-empty strings;
- `type`, `cwd` and extra servers are rejected.

For `.codex/config.toml` / `.codex/hooks.json`:

- the config parses as TOML and holds exactly `mcp_servers`, with the same two
  servers, suffixes and env keys, and no `type`, no `cwd`, no extra server and no
  extra env key;
- the hooks file parses as JSON, declares exactly one `PreToolUse` group whose
  matcher covers `Bash` and `apply_patch`, with a `command` handler ending in
  `.codex/hooks/guard-codex.mjs`;
- a `PreToolUse` group that loses the write alias, or a handler pointing at
  another script, is rejected by field name.

For `.zcode/config.json`:

- the file parses as JSON, holds no comment marker, and declares exactly the
  sections this bundle emits — here `mcp` and `hooks`; a deleted `mcp` section is
  drift, not "this source has no servers";
- `mcp.servers` holds the same two servers with the same suffixes and env keys,
  and no `type`, no extra server and no extra env key;
- `hooks.enabled` is `true` (the host ignores the block otherwise), the only
  event is `PreToolUse`, and its matcher is the exact name list `Bash|Write|Edit`;
- the handler is `type: "process"` running `node` with `args[0]` ending in
  `.zcode/hooks/guard-zcode.mjs`.

A structural problem exits `1` and names the field, e.g.
`differs: .mcp.json (structural: mcpServers.pantheon-memory.type is forbidden …)`.
Every other file stays byte-compared. `tests/cli.test.mjs`,
`tests/codex.test.mjs` and `tests/zcode.test.mjs` cover each defect.

## Pipeline

1. **Parser** (`src/parse/`) — tolerant YAML frontmatter reader. Optional keys
   may be absent, `null`, nested maps or lists; nothing is coerced. Invalid or
   unclosed frontmatter fails with the file name.
2. **IR** (`src/ir/types.mjs`) — one normalised agent shape:
   `{ id, name, description, mode, reasoningEffort?, temperature?, capabilities:
   { fsRead, fsWrite, execShell, netFetch, delegate[], pluginOnly[] }, skills,
   mcp, body, bodyStartLine, unknownKeys }`. `src/ir/build.mjs` reads a checkout
   into that bundle, including the Python server contents an MCP-capable bundle
   ships (`bundle.mcp`); it is the only bridge from the parser to an emitter.
3. **Emitters** (`src/emit/`) — `claude-code.mjs` (Claude Code tree),
   `cline.mjs` (Cline rules/workflows), `codex.mjs` (Codex TOML/`AGENTS.md`) and
   `zcode.mjs` (zcode `agents/*.md`, `AGENTS.md` and the JSON config).
   All four produce an in-memory file map, so `--check` and idempotency are exact.
4. **CLI** (`src/cli.mjs`, `bin/port.mjs`) — write, compare, report.

`emit/cline.mjs`, `emit/codex.mjs` and `emit/zcode.mjs` consume **only** the IR
bundle: they must not import from `src/parse/` and must not read `.sources/` —
nor even `node:fs`. `tests/cline.test.mjs`, `tests/codex.test.mjs` and
`tests/zcode.test.mjs` walk their import graphs and fail the build if any rule
breaks. The Codex and zcode guard assets are read at the CLI boundary and passed
in as strings for exactly that reason.

No build step. Node ESM only. The single runtime dependency is `js-yaml`
(frontmatter parsing); frontmatter is **written** by a hand-rolled serialiser
with a fixed key order (`src/emit/frontmatter-writer.mjs`) — `yaml.dump` once
produced invalid output (duplicate keys, mixed indentation).

## Mapping decisions

### `permission` → capabilities

| Source key | Capability | Emitted tool tokens |
|---|---|---|
| `read`, `grep`, `glob` | `fsRead` | `Read`, `Grep`, `Glob` |
| `edit`, `write` | `fsWrite` | `Write`, `Edit` |
| `bash`, `shell`, `execute` | `execShell` | `Bash` |
| `webfetch` | `netFetch` | `WebFetch` |
| `task.<agent>: allow` | `delegate[]` | `Agent` |
| anything else | `pluginOnly[]` | `AskUserQuestion` only for `question` |

`pluginOnly` is never pruned: tokens without a Claude Code equivalent stay in the
IR and are listed in `PORTABILITY.md` §c. `unknownKeys` only ever holds unknown
**top-level** frontmatter keys.

Pattern-map permissions (`bash: {"git *": allow}`) and scoped writes
(`write: {"*": deny, ".pantheon/**": allow}`) grant the capability and are
reported as degradations, because Claude Code cannot express per-command or
per-path grants.

### `mode`

Only a source `mode: primary` → `primary`; `all`, `subagent` and **absent** →
`subagent`. `zeus` is therefore the one session prompt, and the other 13 agents
are delegated through the `Agent` tool. `mode` never reaches the emitted
frontmatter (`.claude/agents/*.md` carries `name`, `description`, `tools` only);
the normalised value lives in the IR and in `PORTABILITY.md`.

`all` meant "usable as both" in OpenCode. Claude Code has no dual-mode agent, and
the earlier rule promoted the eleven `all` agents to `primary`, which made every
one of them look like a session orchestrator. The raw source value stays visible
in the report, so the normalisation is never silent.

### `tools` CSV

Generated from capabilities, then filtered by a closed allowlist — the emitter
cannot write any token outside it:

`Agent, Read, Write, Edit, Grep, Glob, Bash, WebFetch, AskUserQuestion`

### Not emitted

`reasoning_effort`, `temperature`, per-agent `skills` scoping and `mcp_tools`
allowlists have no Claude Code equivalent. Skills land in `.claude/skills/`
(visible to every agent), MCP servers in `.mcp.json`. Each omission is a line in
`PORTABILITY.md`.

### Vocabulary rewrites

Closed table in `src/vocab/tables.mjs`, applied to bodies only on unambiguous tool
syntax — never to prose, never to semantics:

| Match | Replacement |
|---|---|
| `` `task` `` | `` `Task` `` |
| `` `task( `` | `` `Task( `` |
| `` `execute` `` | `` `Bash` `` |

`todowrite` / `todoread` / `hashline_edit` / `pantheon_*` / `mcp_tools` are
removed from the tools list and their prose mentions are **reported**, not
rewritten: deciding whether the surrounding sentence stays true is not
automatable, so the port does not guess.

### Commands

The `agent:` frontmatter key does not exist in Claude Code, so it is dropped and
restated as `> **Runs as:** \`<agent>\`` at the top of the body.

### `.claude/settings.json` and `.claude/hooks/`

Claude Code agent frontmatter cannot scope permissions, and no tool call carries
the identity of the agent that made it, so **per-specialist scope cannot be
enforced**: it is a prompt convention. Two artefacts carry what is real — global
policy and instrumentation:

- `.claude/settings.json` — deny-first global policy (`allow`/`ask` empty).
  The only `deny` rules are `Read(./.env)`, `Read(./.env.*)`, `Read(**/.env)`,
  `Read(**/.env.*)`, `Bash(rm -rf:*)` and `Bash(sudo:*)`. There is deliberately no
  `git push` rule: `iris` exists to push and approval there is a process control.
- `.claude/hooks/pantheon-guard.mjs` — a `PreToolUse` hook that reads the payload
  from stdin and exits `0` (allow) or `2` (block, reason on stderr). It never runs
  the received command, never evaluates input, reads no project file and writes
  nothing. Rules, applied only when `agent_type` matches:

  | Agent | Rule |
  |---|---|
  | `mnemosyne` | `Write`/`Edit`/`MultiEdit` only under `.pantheon/memory-bank/` or `.pantheon/deepwork/` |
  | `apollo`, `gaia` | `Write`/`Edit`/`MultiEdit` and `Bash` blocked |
  | `iris` | `Bash` only when every shell segment is a `git`/`gh` program (segmented on `;`, `&&`, `||`, `|`, `&`, newline, backtick, `$( )`, `bash -c`, three levels deep) |
  | anyone else | allowed — the `tools:` allowlist is the only restriction |

`agent_type` is an assumption, not a verified field: if the target does not send
it, the hook allows the call and prints `PANTHEON_GUARD: agent_type ausente`. That
fail-open is why those four rules are `instrumented` — never enforcement: with no
effective binding they are `prose-only`. `PORTABILITY.md` §d grades every agent
with the closed vocabulary from `src/vocab/tables.mjs` (`enforced-global`,
`instrumented`, `prose-only`, `allowlist-only`); the emitted `settings.json` deny
list is the only `enforced-global` claim in the bundle.

```sh
node .claude/hooks/pantheon-guard.mjs --self-test   # synthetic matrix, PASS/FAIL per case
npm run guard:selftest                              # same, against dist/claude-code
npm run guard:selftest:codex                        # Codex adapter matrix
npm run guard:selftest:zcode                        # zcode adapter matrix
```

The self-test proves the rule logic, not the payload. A segment the parser cannot
name (`$VAR`, `eval`, `source`, `sudo`, a shell wrapper, a depth overflow) is
blocked rather than guessed at, and quoted text is never split. This is a command
allowlist, not a sandbox: `git` can still run arbitrary commands through aliases,
`-c` configuration and hooks. To settle the field, run a
Claude Code session with the hook command switched to `--log` and read
`PANTHEON_GUARD_LOG: agent_type=…` from stderr (`.claude/hooks/README.md` has the
procedure). No `agent_type` at runtime → those four agents are `prose-only`, and
no target enforces the matrix.

### `CLAUDE.md`

The 11 instruction files concatenated in alphabetical order, each under a heading
derived from its frontmatter `name` (fallback: file name), with the source path
kept as an HTML comment.

### `mcp/`, `mcp-home/` and `.mcp.json`

Two MCP servers ship as Python source, copied byte for byte: `pantheon-memory`
(9 stdio tools over local SQLite FTS5) and `pantheon-resources` (0 tools, 10
`pantheon://` resources). Their local imports are copied too
(`_pantheon_paths.py`, `mcp_codemap_module.py`, `eval_store.py`).
`pantheon-code-mode`, `pantheon-persistence` and `pantheon-vision` are excluded;
`PORTABILITY.md` §e carries the reason for each.

`mcp/requirements.txt` is **generated**: the third-party modules the bundle
installs, at the exact source pins — `fastmcp`, `mcp`, `pydantic`,
`pydantic-settings`, `pyyaml`, `typing_extensions`. The pinned `httpx` is
excluded because only the excluded vision server imported it. `mcp` and
`pydantic-settings` are kept as explicit pins even though `fastmcp` pulls both at
install time: the pin is deliberate, so a fresh install resolves the same
versions instead of inheriting resolver defaults. `mcp/servers/requirements-mcp.txt`
stays as a verbatim copy of the source pins for audit; `setup.sh` installs only
`mcp/requirements.txt`.

`mcp-home/` is what the servers read as `PANTHEON_HOME`. It mirrors the
**generated** catalogue (`.claude/agents/`, `.claude/skills/*/SKILL.md`) plus
`routing.yml`, because the resources must describe what is installed. The
frontmatter parser in `mcp_resources.py` reads only `name` and `description`
through `yaml.safe_load`, which the generated frontmatter satisfies.

`.mcp.json` is a template — one entry per server, `command`, `args` and `env`,
with `${PANTHEON_BUNDLE_ROOT}` unresolved. Stdio transport is inferred by the
target, so there is no `type` key, and no `cwd`: the launcher does not inject
`PANTHEON_HOME`/`PANTHEON_PROJECT`, so `env` supplies both.

```json
{
  "pantheon-memory": {
    "command": "${PANTHEON_BUNDLE_ROOT}/mcp/venv/bin/python3",
    "args": ["${PANTHEON_BUNDLE_ROOT}/mcp/servers/memory_mcp.py"],
    "env": {
      "PANTHEON_HOME": "${PANTHEON_BUNDLE_ROOT}/mcp-home",
      "PANTHEON_PROJECT": "${PANTHEON_BUNDLE_ROOT}"
    }
  }
}
```

Python **3.11+** is required. Run the bootstrap once per extracted bundle:

```sh
sh mcp/setup.sh           # mcp/venv + pinned deps + resolve .mcp.json
sh mcp/setup.sh --print   # print the resolved JSON; runs nothing
```

`setup.sh` rewrites `.mcp.json` with the absolute bundle path. `--check` does not
treat that as drift: it validates the file structurally (see the section above).
`--check` itself never executes shell.

## Cline target

`--target cline` emits a rules tree instead of a Claude Code tree:

| Artefact | Shape | Why |
|---|---|---|
| `.clinerules/<id>.md` | markdown, no frontmatter, first line `> Pantheon rule for Cline. …` | Cline injects every rule file into every request |
| `.clinerules/workflows/<id>.md` | markdown, no frontmatter | workflows load only when invoked, so the 8 commands do not cost context |
| `skills/<id>/SKILL.md` (+ `references/`) | copied verbatim | outside `.clinerules/` so nothing auto-loads them; Cline discovers project skills in `.agents/skills/` |
| `PORTABILITY.md` | per-file character and token table, degradations, verified formats | the cost has to be measurable, not guessed |

Cline is a single agent, so three source features have no target equivalent and
are graded in that report: delegation becomes prose (there is no subagent to
dispatch to), `permission` has no allowlist (there is no tool declaration to
restrict), and `routing.yml` model routing is absent. Agent `name`/`description`
have no rule-frontmatter slot, so they are re-serialised as a heading plus one
paragraph; the body is otherwise byte-preserved apart from the shared rewrite
table.

Format decisions come from the target's own documentation and source, not from
the retired legacy layout: rule and workflow files are markdown (`.md`,
`.markdown`, `.txt` — an extensionless file is not loaded), workflows live in
`.clinerules/workflows/`, and no size limit is documented or enforced. The
emitter writes `.md` for that reason. `AGENTS.md` and MCP are deliberately not
emitted — see the generated `PORTABILITY.md`.

**Context budget.** Rules are auto-loaded, so the emitter measures
`.clinerules/*.md` (`chars`, `tokens = round(chars / 4)`) and prints a warning
when the total passes **60,000 characters**, with `--agents a,b,c` as the
reduction mechanism. The default bundle is over that line; `--agents` is the
supported trim.

## Codex target

`--target codex` emits a different shape again: policy is **global**, and only
the prompt is per agent.

| Artefact | Shape | Why |
|---|---|---|
| `.codex/agents/<id>.toml` | `name`, `description`, `developer_instructions` only | a custom agent cannot set `sandbox_mode`, `approval_policy`, `model_provider` or `mcp_servers`; emitting them would be invalid or ignored |
| `AGENTS.md` | plain markdown, no frontmatter, one `##` block per **shared** instruction file | Codex concatenates the chain and truncates past `project_doc_max_bytes` |
| `zeus.toml` | the same body **plus** the five `zeus-*` instruction files | they are agent-scoped in the source; `AGENTS.md` is shared by everyone |
| `.agents/skills/<id>/SKILL.md` (+ `references/`) | copied verbatim | same path and format as the source pack |
| `.codex/config.toml` | `[mcp_servers.<name>]` with `command`, `args`, `env` | stdio is inferred: no `type`, no `cwd` |
| `.codex/hooks.json` | one `PreToolUse` group, matcher `Bash\|apply_patch\|Edit\|Write` | writes and shell are the only decisions the guard makes |
| `codex/setup.sh` | creates the shared `mcp/venv` and resolves both files | `--print` shows the result and changes nothing |

**Writer.** `src/emit/toml.mjs` is hand written: no runtime dependency is added
to the project. Keys keep insertion order (never sorted), sub-tables are declared
after their parent's scalars, and a body with newlines becomes a literal
multi-line block (`'''…'''`) — falling back to `"""` with escapes when the body
contains `'''` or ends in a quote. The test proves the output with `smol-toml`, a
**devDependency only**; nothing under `src/` imports it, so it cannot reach a
bundle.

**Budget.** `AGENTS.md` is measured in bytes and reported against the 32 KiB
(`32768`) ceiling with the remaining headroom. The current pack is well under it;
the number is printed, not assumed.

**The guard.** `.codex/hooks/guard-codex.mjs` does not duplicate a single rule:
it normalises the Codex payload into `{tool_name, tool_input, agent_type}` and
calls `decide()` from `.codex/hooks/pantheon-guard.mjs`, the same matrix the
Claude Code bundle ships. `apply_patch` is judged **per file**, so a patch
touching an allowed file and a forbidden one is blocked.

The `PreToolUse` payload is verified against
`learn.chatgpt.com/docs/hooks.md` and carries no agent identity — there is no
`agent_type`, no agent id, no subagent name. One hook serves the session, so the
binding is explicit:

```sh
PANTHEON_GUARD_AGENT=iris codex     # or pass --agent iris to the hook
```

With no binding the matrix fails open and prints the reason on stderr; the four
per-agent restrictions (`apollo`, `gaia`, `iris`, `mnemosyne`) are then
**`prose-only`**, and `PORTABILITY.md` §d says so. Bound, they are
`instrumented` — instrumentation, not enforcement, and Codex emits no global deny
list either. A block is exit code `2` with
the reason on stderr. Codex also requires non-managed hooks to be trusted
(`/hooks`) before they run. Run `sh codex/setup.sh` once first: until the
placeholder is resolved the hook command points at a path that does not exist,
and Codex reports each matching call as a failed hook run.

**Not emitted:** `commands/*.md` (no verified prompt-command surface), `.mcp.json`
(Claude Code artefact), the `settings.json` deny list (no equivalent) and
`routing.yml` model routing (session-scoped). `PORTABILITY.md` §e is the
authoritative list.

## zcode target

`--target zcode` ports to the Z.AI harness. A persona is `~/.zcode/agents/
<name>.md` — camelCase frontmatter, Beta, **user-level only**: there is no
project-level agent directory, so the bundle ships `agents/*.md` as a payload and
`zcode/setup.sh --install-agents` copies it where the host reads it. Instructions
come from `~/.zcode/AGENTS.md` (global) and the workspace `AGENTS.md`,
concatenated global-then-workspace, with no directory merge, no `@import` and no
`CLAUDE.md` at runtime; that file carries the shared instructions only.

| Artefact | Shape | Why |
|---|---|---|
| `agents/<id>.md` | `name`, `description` and `tools` frontmatter, then the body; `zeus.md` additionally carries the five `zeus-*` blocks | the only per-agent shape the host reads; `model`/`thoughtLevel` are not emitted because the source declares neither |
| `AGENTS.md` | the 6 shared instruction blocks, nothing else | injected into every session, so a persona in it would be paid for by all fourteen |
| `.agents/skills/<id>/SKILL.md` (+ `references/`) | copied verbatim | `.agents/skills/` is a documented compatibility root; `.zcode/skills/` is **not** also written, so no skill is installed twice |
| `.zcode/config.json` | `mcp.servers` (two stdio servers, no `type`) + `hooks` (`enabled` + `events.PreToolUse`) | the native config; JSON without comments, built as an object and serialised — never concatenated |
| `commands/<id>.md` | `description` only; target persona named in the body | the `agent:` key does not exist here, and no source command declares an `argument-hint` |
| `.zcode/hooks/guard-zcode.mjs` + `pantheon-guard.mjs` | adapter + the shared matrix | the adapter normalises the payload and calls `decide()`; no rule is duplicated |
| `zcode/setup.sh` | resolves the placeholder and **proves the JSON still parses**; `--install-agents` copies `agents/*.md` to `${ZCODE_HOME:-$HOME/.zcode}/agents/` with a `.bak` of every overwritten file; `--dry-run` prints the plan; `--print` resolves without writing | a broken substitution must fail here, not at load time, and unpacking a bundle must never write into a home directory on its own |

The `tools` list uses only the nine names the documentation and the host source
agree on (`Read`, `Grep`, `Glob`, `Bash`, `Edit`, `Write`, `WebFetch`,
`WebSearch`, `TodoWrite`). It is exhaustive, so it is a real restriction — and
`delegate`/`question` are left out rather than guessed. `PORTABILITY.md` §h
carries both sources.

**Not emitted, deliberately.** `.agents/mcp.json` — within one scope `.zcode`
wins over `.agents` with **no merging**, so a second copy of the same two servers
would look installed and do nothing. `.zcode/skills/` — duplicate install.
`CLAUDE.md` — not read. `disallowedTools`, per-agent `model`/`thoughtLevel`,
`permissionMode` and `maxTurns` — the source declares no equivalent, and a value
it never declared would be invented. `PORTABILITY.md` §e carries each reason.

**The guard, and the scope caveat.** The `PreToolUse` payload is verified against
`zcode.z.ai/en/docs/hooks`: `tool_name`, `tool_input`, `tool_use_id`, plus the
shared `session_id` / `transcript_path` / `cwd` / `permission_mode` /
`hook_event_name`, with camelCase spellings alongside the snake_case aliases. It
carries **no agent identity** — `agent_type` is an optional `SessionStart` field
only — so the binding is explicit (`PANTHEON_GUARD_AGENT=iris zcode`, or
`--agent iris` in the hook args). A block is exit code `2` *and* the documented
`hookSpecificOutput.permissionDecision: "deny"` object on stdout.

The host executes hooks from `~/.zcode/cli/config.json` (user scope) and from
installed plugins. A `hooks` block in a workspace `.zcode/config.json` is ignored
**as a whole** (`config_project_hooks_ignored`), so the emitted config is a
working workspace MCP configuration whose hook block only takes effect once the
same file is installed at user scope. `zcode/setup.sh` prints that command
instead of writing outside the bundle; until then the four per-agent rules are
`prose-only`.

**Cost.** `AGENTS.md` carries the shared blocks only (~9 KB for this pack) and is
measured and reported in characters and estimated tokens (`round(chars / 4)`) with
a per-block table; the persona bodies are `agents/*.md`, paid for only by the
agent that runs. No size limit is documented for this target, so the number is
reported rather than budgeted against a guessed ceiling.

## Tests

```sh
npm run test:quick    # node --test tests/*.test.mjs
```

> Note: `node --test tests/` (bare directory) is rejected by Node 26, so the
> scripts pass an explicit glob instead. Same coverage, working invocation.

| File | Covers |
|---|---|
| `tests/parse-agent.test.mjs` | 14/14 real agents, missing `temperature`, `mcp_tools` `all` vs list, unknown permission key, unknown top-level key, mode validation |
| `tests/emit-claude-code.test.mjs` | agent/command/skill/instruction/MCP artefacts, closed tools CSV, body preservation, edge fixtures |
| `tests/cli.test.mjs` | `--check` drift and no-drift, missing/extra files, idempotency (same dir and different dirs), argument errors, structural `.mcp.json` acceptance and each defect |
| `tests/quality-gate.test.mjs` | forbidden tokens (`pantheon_`, `hashline_edit`, `todowrite`, `mcp_tools`, `reasoning_effort`) in generated agent frontmatter or tools list |
| `tests/hooks.test.mjs` | deny-first `settings.json`, hook registration, hook self-test + exit codes, segment-by-segment `iris` rule, enforcement table, `--check` drift on the three guard artefacts |
| `tests/mcp.test.mjs` | copied server files, generated `requirements.txt` vs source pins, catalogue mirror + frontmatter parity with `mcp_resources.py`, `setup.sh --print`, missing `python3`, §e table, `--check` drift, no credential-shaped value |
| `tests/cline.test.mjs` | rule per agent (markdown, no frontmatter, prepend line), body preservation, workflows, skills outside the rules tree, measured context table and 60k warning, `--agents`, the IR-only import guard (and a check that the guard is not vacuous), CLI write/idempotency/drift |
| `tests/toml.test.mjs` | TOML writer: insertion order, nested tables, arrays of tables, literal/basic multi-line bodies (`'''` fallback, trailing quote), CRLF and control chars, idempotency, 15 KiB body, loud failure on unsupported values — every case parsed back with `smol-toml` |
| `tests/codex.test.mjs` | one TOML per agent with three fields and no policy key, rewritten-body preservation, `zeus-*` only in `zeus.toml`, `AGENTS.md` contents and byte measurement, skills, `config.toml`/`hooks.json` shape, hook assets (core copied, no rule duplication), adapter self-test in the bundle, `setup.sh --print`, structural `--check` acceptance and each defect, `--agents`, edge source without `src/mcp/`, IR-only import guard |
| `tests/zcode.test.mjs` | one `agents/<id>.md` per persona with camelCase `name`/`description`/`tools` and a closed tool-name allowlist, body preservation through the rewrite table, `AGENTS.md` holding the six shared blocks only and staying under 20 000 bytes, `zeus-*` inside `zeus.md` only, measured chars/tokens, skills under the compatibility root with no duplicate root, JSON config shape (MCP + one `PreToolUse` process hook, no comment marker), command frontmatter without `agent:` or an invented `argument-hint`, hook assets (core copied, no rule duplication), adapter self-test in the bundle, `setup.sh --print` / `--dry-run` / `--install-agents` (no home write without the flag, `.bak` on overwrite) and the JSON re-parse failure on a hostile path, structural `--check` acceptance and each defect plus agent-file drift, `--agents`, hook-only config for a source without `src/mcp/`, IR-only import guard |

The real-pack tests read `.sources/pantheon-opencode` (gitignored, read-only
fixture). Synthetic edge cases live in `tests/fixtures/edge-source/` and never
stand in for real agent content.

Runtime dependency count is still one (`js-yaml`). `smol-toml` is a **devDependency
only**: `tests/toml.test.mjs` and `tests/codex.test.mjs` use it as an independent
parser for the emitted TOML, and no module under `src/` imports it, so it cannot
reach a generated bundle. `--check` uses the narrow reader in
`src/emit/toml-read.mjs` instead.

## Limitations

- `--out` is overwritten file by file; stale files are reported by `--check` but
  never deleted automatically.
- Agent bodies are byte-preserved apart from the closed rewrite table, so
  OpenCode-only concepts (`todowrite`, `pantheon_*`, `bash`/`shell` naming) remain
  in prose and are listed in `PORTABILITY.md`.
- No network access, no git operations, no auto-commit: the port only reads
  `--source` and writes `--out`.
- No host was exercised in a real session: the Cline and Codex formats are read
  from the projects' documentation and loader source, and their bundles are
  verified by inspection. `PORTABILITY.md` §d lists exactly what was checked and
  where. For Codex that documentation is `learn.chatgpt.com/docs/hooks.md` and
  the config/agents/skills pages; the `PreToolUse` payload fields, the regex
  matcher and the exit-`2` block contract are copied from it, not observed.
- `.mcp.json`, `.codex/config.toml` and `.codex/hooks.json` are the only
  structurally compared files. A resolved file that keeps the expected servers,
  entry points, env keys and hook is accepted even if it differs in formatting
  (key order, indentation).
- The Codex guard is only as strong as its binding: `PreToolUse` carries no agent
  identity, so `PANTHEON_GUARD_AGENT`/`--agent` is what makes the per-agent rules
  fire. Unbound, the hook fails open and the restrictions are prose.
