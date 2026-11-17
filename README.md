# pantheon-port

Compiler that ports the **pantheon-opencode** agent pack to the **Claude Code**
layout. One source of truth (the OpenCode pack), one generated target tree, and a
report that names every feature the target cannot express.

```
pantheon-opencode (read-only)          dist/claude-code/
  src/agents/*.md            ──┐         .claude/agents/<id>.md
  src/skills/<id>/SKILL.md   ──┤         .claude/skills/<id>/SKILL.md (+ references/)
  commands/*.md              ──┼──▶      .claude/commands/<id>.md
  src/instructions/*.md      ──┤         CLAUDE.md
  src/mcp/*.py (decl only)   ──┘         .mcp.json
                                         PORTABILITY.md
```

## Usage

```sh
git clone --depth 1 https://github.com/ils15/pantheon-opencode .sources/pantheon-opencode
npm install

node bin/port.mjs --source .sources/pantheon-opencode --out dist/claude-code
node bin/port.mjs --source .sources/pantheon-opencode --out dist/claude-code --check
node bin/port.mjs --source .sources/pantheon-opencode --out dist/claude-code --report
```

| Flag | Behaviour |
|---|---|
| `--source <path>` | pantheon-opencode checkout. Read only: the port never writes inside it. |
| `--out <path>` | output root (default `dist/claude-code`). |
| `--check` | regenerate in memory, compare byte for byte with `--out`; exit `1` on drift (including stale/extra files). Writes nothing. |
| `--report` | print `PORTABILITY.md` to stdout. |

Exit codes: `0` success, `1` drift or port failure, `2` argument error.

## Pipeline

1. **Parser** (`src/parse/`) — tolerant YAML frontmatter reader. Optional keys
   may be absent, `null`, nested maps or lists; nothing is coerced. Invalid or
   unclosed frontmatter fails with the file name.
2. **IR** (`src/ir/types.mjs`) — one normalised agent shape:
   `{ id, name, description, mode, reasoningEffort?, temperature?, capabilities:
   { fsRead, fsWrite, execShell, netFetch, delegate[], pluginOnly[] }, skills,
   mcp, body, bodyStartLine, unknownKeys }`.
3. **Emitter** (`src/emit/`) — Claude Code tree + `PORTABILITY.md`, produced as an
   in-memory file map so `--check` and idempotency are exact.
4. **CLI** (`src/cli.mjs`, `bin/port.mjs`) — write, compare, report.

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

`primary` and `all` → `primary`; `subagent` and **absent** → `subagent`. The raw
source value is preserved in the report. Claude Code has no dual-mode agents, and
a missing mode must not silently promote an agent.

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

### `CLAUDE.md`

The 11 instruction files concatenated in alphabetical order, each under a heading
derived from its frontmatter `name` (fallback: file name), with the source path
kept as an HTML comment.

### `.mcp.json`

Only the declarations are portable, not the Python processes. Relative paths
cannot resolve a server entrypoint, so the file uses a placeholder:

```json
{ "type": "stdio", "command": "python3", "args": ["${PANTHEON_MCP_DIR}/memory_mcp.py"] }
```

Export `PANTHEON_MCP_DIR` to the directory that ships the MCP scripts before
starting Claude Code.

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
| `tests/cli.test.mjs` | `--check` drift and no-drift, missing/extra files, idempotency (same dir and different dirs), argument errors |
| `tests/quality-gate.test.mjs` | forbidden tokens (`pantheon_`, `hashline_edit`, `todowrite`, `mcp_tools`, `reasoning_effort`) in generated agent frontmatter or tools list |

The real-pack tests read `.sources/pantheon-opencode` (gitignored, read-only
fixture). Synthetic edge cases live in `tests/fixtures/edge-source/` and never
stand in for real agent content.

## Limitations

- `--out` is overwritten file by file; stale files are reported by `--check` but
  never deleted automatically.
- Agent bodies are byte-preserved apart from the closed rewrite table, so
  OpenCode-only concepts (`todowrite`, `pantheon_*`, `bash`/`shell` naming) remain
  in prose and are listed in `PORTABILITY.md`.
- No network access, no git operations, no auto-commit: the port only reads
  `--source` and writes `--out`.
