# pantheon-port

Compiler that ports the **pantheon-opencode** agent pack to five target layouts:
**Claude Code**, **Cline**, **Codex**, **zcode** and **Antigravity** (rules layer
only). One source of truth (the OpenCode pack), one generated tree per target, and
a report that names every feature the target cannot express.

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

The fifth target is **Antigravity**: `AGENTS.md`, `.agents/rules/agent-*.md`,
8 custom agents under `.agents/agents/`, the 26 skills under `.agents/skills/`,
`.agents/mcp_config.json`, `.agents/hooks.json` with a global guard, the
bootstrap and the report. It is the only target whose agent artefact **declares**
a per-specialist restriction — each agent's `tools[]` and `skills[]`. Whether the
host applies that declaration is **not verified** until the proof in the app:
status `declared-unverified`, see `PORTABILITY.md` §"Como provar". Its layout,
its host limits and the loading model are in
[Antigravity target](#antigravity-target).

## O que este port garante

A política global de tools e caminhos **não é uma garantia única**: o estado de
cada alvo é o que esta tabela registra, e nada além dela.

| alvo | política global | estado |
|---|---|---|
| Claude Code | `.claude/settings.json` deny list | **enforced-global** (artefato emitido) |
| Antigravity | `.agents/hooks.json` (deny em `run_command`/escrita) | **enforced-global pendente de prova** (passo 6) |
| Codex | `sandbox_mode`/`approval_policy` documentados; hooks exigem trust | **não observado** |
| zcode | allow/ask/deny na config; hooks de projeto ignorados | **não observado** |
| Cline | sem superfície | **inexistente** |

1. O bundle **declara** um allowlist `tools:` por agente, e ele só sabe expressar a remoção de uma ferramenta **inteira**: escopo de caminho não é expressável. A aplicação dessa declaração pelo host **não foi verificada** em nenhum alvo — status `declared-unverified` até a prova no app.
2. Restrição por especialista que dependa de caminho, ou da identidade do agente na chamada de ferramenta, é **convenção de prompt**: nenhum alvo expõe a identidade do agente na chamada de ferramenta.
3. Gates de aprovação humana são processo de trabalho, não permissão de ferramenta — o port não os impõe.

A matriz de especialistas do Pantheon **não** é reproduzida como enforcement em
nenhum dos cinco alvos. O hook por agente que o bundle emite é **instrumentação**:
sem binding explícito ele falha aberto, e a regra real volta a ser `prose-only`.

## Primeiro uso após clonar

`dist/` é **gerado e não versionado**: um clone limpo não traz nenhuma árvore de
saída, e isso é esperado. A consequência que confunde é que os self-tests de guard
(`npm run guard:selftest*`) e os cinco `--check` **falham até o primeiro build** —
o `--check` responde `drift detected` com uma lista de `missing:` e os guards
saem com `MODULE_NOT_FOUND` — porque apontam para arquivos que ainda não existem.
Um clone que parece quebrado nesse ponto está apenas sem `dist/`.

A ordem correta é build antes de assert:

```sh
npm ci                                             # pins do lockfile
npm run port && npm run port:cline \
  && npm run port:codex && npm run port:zcode \
  && npm run port:antigravity                        # gera os cinco alvos
npm test                                           # suíte completa
```

O checkout da fonte (`pantheon-opencode`) é outro passo separado, também não
versionado — está em `## Usage` logo abaixo.

## Usage

```sh
git clone --depth 1 --branch v2.5.1 https://github.com/ils15/pantheon-opencode .sources/pantheon-opencode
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

node bin/port.mjs --source .sources/pantheon-opencode --out dist/antigravity --target antigravity
node bin/port.mjs --source .sources/pantheon-opencode --out dist/antigravity --target antigravity --check
```

| Flag | Behaviour |
|---|---|
| `--source <path>` | pantheon-opencode checkout. Read only: the port never writes inside it. |
| `--out <path>` | output root (default `dist/claude-code`, `dist/cline`, `dist/codex`, `dist/zcode` or `dist/antigravity` per target). |
| `--target <name>` | `claude` (default), `cline`, `codex`, `zcode` or `antigravity`. |
| `--agents <a,b,c>` | emit only these agent ids. Default: all. An unknown id fails the build. |
| `--check` | regenerate in memory, compare with `--out`; exit `1` on drift (including stale/extra files). Writes nothing. Byte for byte, except the files `install/setup.mjs` rewrites — see below. |
| `--report` | print the target's `PORTABILITY.md` to stdout. |

Exit codes: `0` success, `1` drift or port failure, `2` argument error.

## Claude Code: campos de subagente (v0.2)

O alvo Claude Code usa os campos de subagente que o host aceita hoje:

| Campo | Origem | Observação |
|---|---|---|
| `effort` | `reasoning_effort` da fonte | sempre emitido quando o valor é um nível válido |
| `model` | `--model-map apollo=haiku,iris=haiku` | opt-in; sem a flag o agente herda o modelo da sessão |
| `hooks` | `AGENT_ENFORCEMENT` (`apollo`, `iris`) | o guard roda dentro do próprio agente; `--guard-path` aponta para uma cópia em `~/.claude/hooks/` numa instalação de usuário |
| `mcp__pantheon-memory__*`, `ListMcpResourcesTool`, `ReadMcpResourceTool` em `tools:` | `mcp_tools` da fonte | sem eles um agente com allowlist não alcança o MCP |

`skills:` não é emitido de propósito: o campo pré-carrega o conteúdo inteiro de
cada skill listada no início do agente.

Instalação no nível de usuário, com scouts em Haiku. O bundle precisa ficar num
lugar permanente, porque o venv e a memória do MCP moram nele:

```sh
node bin/port.mjs --source .sources/pantheon-opencode \
  --out ~/.local/share/pantheon-port/claude-code --model-map apollo=haiku,iris=haiku
node ~/.local/share/pantheon-port/claude-code/install/setup.mjs --install-claude-user
```

O instalador cria o venv do MCP e copia para `~/.claude` os agentes (com o hook
do guard apontando para `~/.claude/hooks/`), o guard, as skills e os comandos.
Ele importa `PANTHEON-SHARED.md` no `~/.claude/CLAUDE.md` só com as instruções compartilhadas (sem as de escopo de agente, como as do Zeus)
e registra `pantheon-memory` e `pantheon-resources` com
`claude mcp add-json --scope user`. Todo arquivo substituído fica como `.bak`.
Para desfazer o import, apague o bloco `pantheon-port:begin`/`end` do `CLAUDE.md`.

Hooks de frontmatter de agentes do **projeto** só rodam depois que a pasta é
aceita no diálogo de confiança do Claude Code; agentes de usuário
(`~/.claude/agents`) não dependem disso.

## The structural comparisons: files the installer rewrites

Every bundle **with resolvable configuration** — Claude Code, Codex, zcode and
Antigravity — ships one installer, `install/setup.mjs`, plus two wrappers:
`setup.sh` (`#!/bin/sh`, `exec node "$(dirname "$0")/install/setup.mjs" "$@"`) and
`setup.cmd` (`node "%~dp0install\setup.mjs" %*`). It rewrites `.mcp.json`,
`.agents/mcp_config.json`, `.agents/hooks.json`, `.codex/config.toml`,
`.codex/hooks.json` and `.zcode/config.json` with the bundle's absolute path. **A
Cline bundle ships no installer:** its rules are plain files with nothing to
resolve. A byte comparison would report drift on every run after the first — a
check that always fails is a check people learn to ignore. `--check` therefore
validates those files **structurally**.

`--platform win32` on a POSIX host is **render-only**: it produces the Windows
paths and **warns** when `USERPROFILE` and `HOMEDRIVE`+`HOMEPATH` are both empty,
falling back to the host home directory (the installer writes that fallback
warning to stderr). A bundle rendered that way is not executable on that host —
install it on Windows.

For `.mcp.json`:

- exactly the servers `pantheon-memory` and `pantheon-resources`, nothing else;
- each entry has `command`, `args`, `env`, nothing else;
- `command` ends in `mcp/venv/bin/python3` (or `mcp/venv/Scripts/python.exe`),
  `args[0]` ends in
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
   `cline.mjs` (Cline rules/workflows), `codex.mjs` (Codex TOML/`AGENTS.md`),
   `zcode.mjs` (zcode `agents/*.md`, `AGENTS.md` and the JSON config) and
   `antigravity.mjs` (Antigravity `AGENTS.md`, `.agents/rules/`, `.agents/agents/`,
   `.agents/skills/`, the MCP/hook config, the guard and the bootstrap).
   All five produce an in-memory file map, so `--check` and idempotency are exact.
4. **CLI** (`src/cli.mjs`, `bin/port.mjs`) — write, compare, report.

`emit/cline.mjs`, `emit/codex.mjs`, `emit/zcode.mjs` and `emit/antigravity.mjs`
consume **only** the IR bundle: they must not import from `src/parse/` and must
not read `.sources/` — nor even `node:fs`. `tests/cline.test.mjs`,
`tests/codex.test.mjs`, `tests/zcode.test.mjs` and `tests/antigravity.test.mjs`
walk their import graphs and fail the build if any rule breaks. The Codex, zcode
and Antigravity guard assets are read at the CLI boundary and passed in as
strings for exactly that reason.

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
  | `apollo` | `Write`/`Edit`/`MultiEdit` and `Bash` blocked |
  | `iris` | `Bash` only when every shell segment is a `git`/`gh` program (segmented on `;`, `&&`, `||`, `|`, `&`, newline, backtick, `$( )`, `bash -c`, three levels deep) |
  | anyone else | allowed — the `tools:` allowlist is the only restriction |

`agent_type` is an assumption, not a verified field: if the target does not send
it, the hook allows the call and prints `PANTHEON_GUARD: agent_type ausente`. That
fail-open is why those four rules are `instrumented` — never enforcement: with no
effective binding they are `prose-only`. `PORTABILITY.md` §d grades every agent
with the closed vocabulary from `src/vocab/tables.mjs` (`enforced-global`,
`instrumented`, `prose-only`, `allowlist-only`); the emitted `settings.json` deny
list is the only `enforced-global` claim in *this* bundle. The Antigravity bundle
makes the other global claim — `.agents/hooks.json`, pending the execution proof
in its §"Como provar".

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

The shared instruction files (`agents: ["*"]` or no selector) concatenated in alphabetical order, each under a heading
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
stays as a verbatim copy of the source pins for audit; the installer installs
only `mcp/requirements.txt`.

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

Installing needs **Node 20+** (the runtime the port already requires) and Python
**3.11+**, found as `PANTHEON_PYTHON`, `python3`, `python` or `py -3`. Run the
installer once per extracted bundle:

```sh
./setup.sh                    # mcp/venv + pinned deps + resolve the configs
./setup.sh --print            # print the resolved JSON; runs nothing
./setup.sh --platform win32 --print   # render the Windows paths from any host
```

```bat
setup.cmd --install-mcp
```

The installer rewrites the six config files above with the absolute bundle path.
`--check` does not treat that as drift: it validates them structurally (see the
section above). `--check` itself never executes Node or Python.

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

**No installer, and the CLI says so.** A Cline bundle ships **no**
`install/setup.mjs`, `setup.sh` or `setup.cmd`: its rules are plain files with no
`${PANTHEON_BUNDLE_ROOT}` placeholder and no interpreter to discover, so there is
nothing for an installer to resolve. `--target cline` prints
`cline ships no installer: its rules are plain files with nothing to resolve`, and
`PORTABILITY.md` §e records the absence and the reason. The other four targets do
ship the installer — see [the structural comparisons](#the-structural-comparisons-files-the-installer-rewrites).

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
| `<agent>.toml` | the same body **plus** the instruction files whose `agents:` names that agent | they are agent-scoped in the source; `AGENTS.md` is shared by everyone |
| `.agents/skills/<id>/SKILL.md` (+ `references/`) | copied verbatim | same path and format as the source pack |
| `.codex/config.toml` | `[mcp_servers.<name>]` with `command`, `args`, `env` | stdio is inferred: no `type`, no `cwd` |
| `.codex/hooks.json` | one `PreToolUse` group, matcher `Bash\|apply_patch\|Edit\|Write` | writes and shell are the only decisions the guard makes |
| `install/setup.mjs` (+ `setup.sh` / `setup.cmd`) | creates the shared `mcp/venv` and resolves both files | one installer for both platforms; `--print` shows the result and changes nothing |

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
per-agent restrictions (`apollo`, `iris`) are then
**`prose-only`**, and `PORTABILITY.md` §d says so. Bound, they are
`instrumented` — instrumentation, not enforcement, and Codex emits no global deny
list either. A block is exit code `2` with
the reason on stderr. Codex also requires non-managed hooks to be trusted
(`/hooks`) before they run. Run `./setup.sh` (or `setup.cmd`) once first: until the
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
`./setup.sh --install-agents` (`setup.cmd` on Windows) copies it where the host reads it. Instructions
come from `~/.zcode/AGENTS.md` (global) and the workspace `AGENTS.md`,
concatenated global-then-workspace, with no directory merge, no `@import` and no
`CLAUDE.md` at runtime; that file carries the shared instructions only.

| Artefact | Shape | Why |
|---|---|---|
| `agents/<id>.md` | `name`, `description` and `tools` frontmatter, then the body; each file additionally carries the instruction blocks whose `agents:` names that agent | the only per-agent shape the host reads; `model`/`thoughtLevel` are not emitted because the source declares neither |
| `AGENTS.md` | the 6 shared instruction blocks, nothing else | injected into every session, so a persona in it would be paid for by all fourteen |
| `.agents/skills/<id>/SKILL.md` (+ `references/`) | copied verbatim | `.agents/skills/` is a documented compatibility root; `.zcode/skills/` is **not** also written, so no skill is installed twice |
| `.zcode/config.json` | `mcp.servers` (two stdio servers, no `type`) + `hooks` (`enabled` + `events.PreToolUse`) | the native config; JSON without comments, built as an object and serialised — never concatenated |
| `commands/<id>.md` | `description` only; target persona named in the body | the `agent:` key does not exist here, and no source command declares an `argument-hint` |
| `.zcode/hooks/guard-zcode.mjs` + `pantheon-guard.mjs` | adapter + the shared matrix | the adapter normalises the payload and calls `decide()`; no rule is duplicated |
| `install/setup.mjs` (+ wrappers) | resolves the placeholder and **proves the JSON still parses**; `--install-agents` copies `agents/*.md` to `${ZCODE_HOME:-$HOME/.zcode}/agents/` with a `.bak` of every overwritten file; `--dry-run` prints the plan; `--print` resolves without writing | a broken substitution must fail here, not at load time, and unpacking a bundle must never write into a home directory on its own |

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
same file is installed at user scope. The installer prints that command
instead of writing outside the bundle; until then the four per-agent rules are
`prose-only`.

**Cost.** `AGENTS.md` carries the shared blocks only (~9 KB for this pack) and is
measured and reported in characters and estimated tokens (`round(chars / 4)`) with
a per-block table; the persona bodies are `agents/*.md`, paid for only by the
agent that runs. No size limit is documented for this target, so the number is
reported rather than budgeted against a guessed ceiling.

## Antigravity target

`--target antigravity` ports the whole customization tree to Google Antigravity,
verified against `antigravity.google/docs/rules`, `/docs/subagents`, `/docs/skills`,
`/docs/hooks`, `/docs/mcp` and `/docs/customization-discovery`.

| Artefact | Shape | Why |
|---|---|---|
| `AGENTS.md` | the 6 shared instruction blocks, nothing else, no frontmatter | the host reads the whole file as markdown and keeps it `always_on`; a persona here would be paid for by every task |
| `.agents/agents/<id>.md` | 8 custom agents: `name`, `description`, `model: inherit`, `commandExecutionPolicy`, `tools[]`, `skills[]`, `mainAgent`, `subagent`, then the body | the only target whose agent artefact **declares** a per-specialist restriction: `tools[]` is a declared allowlist. Whether the host applies it is **`declared-unverified`** until observed in the app — see §"Como provar" in `PORTABILITY.md`. `mcpServers` is not emitted (D4: no published inner shape) |
| `.agents/rules/agent-<id>.md` | `trigger: model_decision` + `description` (the agent's source description verbatim), then the body after the rewrite table | progressive disclosure: the body is pulled in only when the description matches the task |
| `.agents/rules/agent-<instruction>.md` | one flat rule per agent-scoped instruction, same frontmatter shape, description from the instruction's own frontmatter plus the agents it is for | Zeus's body (15,103 B) plus the five `zeus-*` bodies (24,162 B) is 39,265 B — past the 24,000-byte per-file limit. Separate rules keep them scoped without cutting a prompt |
| `.agents/skills/<name>/SKILL.md` (+ `references/`) | the 26 skills byte for byte, one level deep | the documented workspace skill root; `SKILL.md` frontmatter stays `name` + `description` |
| `.agents/mcp_config.json` | root `mcpServers`, two stdio servers, `${PANTHEON_BUNDLE_ROOT}` placeholder | one config source for the workflow; `install/setup.mjs` resolves it |
| `.agents/hooks.json` + `.agents/hooks/*.mjs` | one `PreToolUse` hook, matcher covering `run_command` and the three write tools | global policy only — the payload carries no agent identity |
| `install/setup.mjs` (+ `setup.sh` / `setup.cmd`) | resolves both JSON files, reuses `mcp/venv`, `--print` / `--dry-run`, re-parses the JSON after substitution | a broken rewrite must fail at install, not at load time |
| `PORTABILITY.md` | the capability matrix, the status vocabulary, per-file bytes and both limits | the sizes and the degradations are reported as a decision, not discovered later |

**The artefact declares `tools[]`; the application is `declared-unverified`.**
Nothing here is claimed to be applied by the host until F2 observes it. Each agent's
list is derived from its source `permission` map — `fsRead` → `view_file`,
`list_dir`, `find_by_name`, `grep_search`; `fsWrite` → `write_to_file`,
`replace_file_content`, `multi_replace_file_content`; `execShell` →
`run_command`; `netFetch` → `read_url_content`, `search_web`; `delegate` →
`invoke_subagent`; `question` → `ask_question` only where declared. Nothing
outside the twenty documented tool names is ever written: an unknown name in
`tools[]` **may** hang the subagent (unverified — no public page states it), so
the emitter **fails the build** naming the token and the agent.
`commandExecutionPolicy` is `off` without
a shell grant and `sandbox` otherwise; the more permissive `auto`/`eager` values
are never emitted. The pattern half of a grant (`iris`: `git *`) is not expressible and stays reported, not invented.

**The hook is global, because the host gives it no agent identity.** The
`PreToolUse` payload is `toolCall{name,args}`, `workspacePaths`, `stepIdx` and
session metadata — no agent field. `guard-antigravity.mjs` therefore applies one
global policy and speaks one JSON document on **stdout**, with `decision` at the
root (`allow` / `deny`) and a `reason`; the exit code is never the mechanism on
this host. It denies `rm -rf` and equivalents, `sudo`/`doas`, `git push --force`,
writes under `.git/` or `.ssh/`, dotenv files, and writes that resolve outside
`workspacePaths`. The received command is segmented by the shared parser
(`.agents/hooks/pantheon-guard.mjs`), so a destructive tail after `;`, `&&`, a
pipe or `bash -c` is still judged.

**The two rules-layer limits are documented, and turned into build failures.** A
rule file above **24,000 bytes** is documented as truncated by the host after
`@[label](path)` includes expand, and every `always_on` rule shares a
**20,000-token** budget past which the largest files are documented to be demoted
to `- <path>: <description>` pointers. Neither was observed in the app. The
emitter therefore **fails the build** when a rule or `AGENTS.md` passes 24,000
bytes, naming the file and the size: a silently cut agent prompt is worse than a
failed build. In this bundle the tightest file is `agent-zeus.md` at 15,244 B
(8,756 B of headroom) and `AGENTS.md` is 8,994 B ≈ 2,240 estimated tokens of the
aggregate budget.

**Invalid rules are turned into build failures.** A rule with missing frontmatter
or a `trigger` outside `always_on | model_decision | glob | manual` (camelCase
`alwaysOn` included) does not take effect on this host. The rules page documents
the accepted values but **not** whether the drop is logged, so the emitter does
not rely on a warning: it validates the trigger against the exact vocabulary and
refuses an empty `description` under `model_decision`. The description is written through the
shared frontmatter serialiser, so a line break is escaped rather than breaking
the YAML block.

**Flat, and no manifest.** Only immediate `.md` children of `.agents/rules/` are
read; nothing is nested, and `.agents/rules.json` is **not** emitted — the
manifest exists to register nested directories or external trees, and a second
source of truth for a flat scan is how two lists drift.

**Not emitted, deliberately.** `GEMINI.md` (duplicate always-on layer), `globs`
(required only for `trigger: glob`), a plugin manifest, `mcpServers` in agent
frontmatter (D4: the inner shape is unpublished) and the invented agent keys
`inheritMcp` / `plugins` (the IR carries none). `mainAgent` / `subagent` **are**
emitted, derived from the source `mode`; their application is as unverified as
`tools[]`. `PORTABILITY.md` §g–h carries each reason.

## Tests

```sh
npm run test:quick    # node --test tests/*.test.mjs
```

> Note: `node --test tests/` (bare directory) is rejected by Node 26, so the
> scripts pass an explicit glob instead. Same coverage, working invocation.

| File | Covers |
|---|---|
| `tests/parse-agent.test.mjs` | 8/8 real agents, missing `temperature`, `mcp_tools` `all` vs list, unknown permission key, unknown top-level key, mode validation |
| `tests/emit-claude-code.test.mjs` | agent/command/skill/instruction/MCP artefacts, closed tools CSV, body preservation, edge fixtures |
| `tests/cli.test.mjs` | `--check` drift and no-drift, missing/extra files, idempotency (same dir and different dirs), argument errors, structural `.mcp.json` acceptance and each defect |
| `tests/quality-gate.test.mjs` | forbidden tokens (`pantheon_`, `hashline_edit`, `todowrite`, `mcp_tools`, `reasoning_effort`) in generated agent frontmatter or tools list |
| `tests/hooks.test.mjs` | deny-first `settings.json`, hook registration, hook self-test + exit codes, segment-by-segment `iris` rule, enforcement table, `--check` drift on the three guard artefacts |
| `tests/mcp.test.mjs` | copied server files, generated `requirements.txt` vs source pins, catalogue mirror + frontmatter parity with `mcp_resources.py`, `setup.sh --print` forwarding to the installer, missing Python, §e table, `--check` drift, no credential-shaped value |
| `tests/cline.test.mjs` | rule per agent (markdown, no frontmatter, prepend line), body preservation, workflows, skills outside the rules tree, measured context table and 60k warning, `--agents`, the IR-only import guard (and a check that the guard is not vacuous), CLI write/idempotency/drift |
| `tests/toml.test.mjs` | TOML writer: insertion order, nested tables, arrays of tables, literal/basic multi-line bodies (`'''` fallback, trailing quote), CRLF and control chars, idempotency, 15 KiB body, loud failure on unsupported values — every case parsed back with `smol-toml` |
| `tests/installer.test.mjs` | `--platform win32 --print` (`Scripts/python.exe`, `USERPROFILE`), POSIX `bin/python3` + `homedir`, Python discovery order and `PANTHEON_PYTHON` precedence, no-interpreter failure, no-MCP bundle, `--print`/`--dry-run` write nothing, `--install-mcp` merge/backup/idempotency in a temp home, all six placeholder files on both platforms, wrapper contents |
| `tests/codex.test.mjs` | one TOML per agent with three fields and no policy key, rewritten-body preservation, agent-scoped instructions only in their agents' TOML, `AGENTS.md` contents and byte measurement, skills, `config.toml`/`hooks.json` shape, hook assets (core copied, no rule duplication), adapter self-test in the bundle, `setup.sh --print`, structural `--check` acceptance and each defect, `--agents`, edge source without `src/mcp/`, IR-only import guard |
| `tests/antigravity.test.mjs` | `AGENTS.md` with no frontmatter and the shared blocks only, one flat `model_decision` rule per agent with the IR description, agent-scoped instructions as their own rules and never inlined, no nested rule or `rules.json`, 8 agents with exactly the documented frontmatter keys, `tools[]` as the capability mapping and never permission vocabulary, an out-of-list tool failing the build, `commandExecutionPolicy` `off`/`sandbox`, per-agent `skills[]` filtered to shipped ids as documented paths, the 25-skill tree, `mcp_config.json` and `hooks.json` shape, the guard self-test in the bundle plus stdout-JSON/exit-0 contract, `setup.sh --print`/`--dry-run`, structural `--check` acceptance and each defect, invalid trigger / empty description / oversize rule / oversize `AGENTS.md` each failing the build, measured limits and the status vocabulary, `--agents`, edge source without `src/mcp/`, IR-only import guard (and a non-vacuous guard), CLI write/idempotency/drift |
| `tests/zcode.test.mjs` | one `agents/<id>.md` per persona with camelCase `name`/`description`/`tools` and a closed tool-name allowlist, body preservation through the rewrite table, `AGENTS.md` holding the shared blocks only and staying under 20 000 bytes, agent-scoped blocks only inside the agents they name, measured chars/tokens, skills under the compatibility root with no duplicate root, JSON config shape (MCP + one `PreToolUse` process hook, no comment marker), command frontmatter without `agent:` or an invented `argument-hint`, hook assets (core copied, no rule duplication), adapter self-test in the bundle, `setup.sh --print` / `--dry-run` / `--install-agents` (no home write without the flag, `.bak` on overwrite) and the escaped quote in a hostile path, structural `--check` acceptance and each defect plus agent-file drift, `--agents`, hook-only config for a source without `src/mcp/`, IR-only import guard |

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

## Probe ao vivo do guard (Claude Code)

`npm run probe:claude` abre uma sessão real do Claude Code (`claude -p`) num
projeto temporário, com apenas o persona `iris` e o guard emitido, e verifica
duas coisas: que o host envia `agent_type` no `PreToolUse` e que o guard bloqueia
um comando que o agente não pode rodar. Gasta tokens do modelo e exige `claude`
no `PATH`. Não toca em `~/.claude`. A saída é `PASS`/`FAIL` com exit 0/1.
