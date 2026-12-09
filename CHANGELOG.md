# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.4.0] - 2026-12-09

Tracks pantheon-opencode **v2.5.1**.

### Changed
- 💥 **Instruction scope follows the source `agents:` selector** instead of the
  `zeus-*` file-name prefix, the same rule as upstream `build-agents-md`.
  `agents: ["*"]` or no selector means shared, an explicit list means those
  agents only, and a malformed selector means no one.
  - Shared (`CLAUDE.md`, `AGENTS.md`, `PANTHEON-SHARED.md`): agent-return-format,
    memory-protocol, test-economy, yagni, zeus-communication-rules. The last one
    says it applies to all agents; the old prefix rule kept it Zeus-only.
  - Agent-scoped, now appended to the agents they name: backend-standards
    (hermes), frontend-standards (aphrodite), the new fast-path-workflow
    (zeus, themis, hermes, demeter), and the four other `zeus-*` files.
  - Claude Code: scoped blocks are appended to `.claude/agents/<id>.md`.
    Codex and zcode: they generalize the old Zeus-only append. Antigravity: one
    `model_decision` rule per scoped instruction whose description names its
    agents. A scoped file that no bundled agent receives is reported, never
    folded into the shared set.
  - Regenerate an Antigravity bundle into a clean folder (or delete
    `.agents/rules/agent-zeus-communication-rules.md`): the port does not
    remove files it no longer emits, and `--check` reports that rule as extra.

### Added
- Roster schema v2 fields parsed into the IR: `suggested_model` (reported for
  Claude Code, not mapped, since it is an OpenCode model ref; `--model-map`
  still pins a Claude model) and `scopes` (`write_scope`,
  `allowed_shell_patterns`).
- `tests/guard-scopes.test.mjs`: the guard's read-only set and `iris` program
  allowlist must match the source `scopes`. A new restricted agent upstream
  fails the daily drift workflow instead of going unenforced.
- CI builds against the pinned source release (`v2.5.1`); the daily upstream
  workflow still follows `main`.

## [0.3.0] - 2026-12-09

### Added
- **`install/setup.mjs --install-claude-user`** (Claude Code bundle): one command
  installs the bundle at user scope. It copies agents, the guard, skills and
  commands into `~/.claude` (or `$CLAUDE_CONFIG_DIR`), re-points the agents'
  guard hooks at `~/.claude/hooks/pantheon-guard.mjs`, keeps every overwritten
  file as `.bak`, and registers the MCP servers with
  `claude mcp add-json --scope user` (`PANTHEON_CLAUDE` overrides the binary;
  without the CLI the commands are printed).
- **`PANTHEON-SHARED.md`**: the shared instructions without the `zeus-*`
  orchestrator rules. The user install imports it from `~/.claude/CLAUDE.md`
  inside a marked block and leaves the rest of the file as it was.

### Changed
- `CLAUDE.md` now says the guard runs from the agents' frontmatter `hooks`.

## [0.2.0] - 2026-12-09

### Added
- **Claude Code `effort` per agent**, mapped from the source `reasoning_effort`
  (`apollo`/`iris` → `low`, the others → `medium`). A value outside
  `low|medium|high|xhigh|max` is reported, never written.
- **`--model-map a=model,…`** (Claude target only): opt-in `model:` per agent, e.g.
  `--model-map apollo=haiku,iris=haiku` to run cheap scouts on Haiku. Unknown
  agents and non-Claude model values are rejected.
- **Per-agent guard hooks**: `apollo` and `iris` carry the guard in their own
  frontmatter `hooks`, so the rule runs inside that agent even when only
  `.claude/agents/` is installed (no project `settings.json`).
- **`--guard-path <path>`** (Claude target only): points those hooks at a
  user-level guard, for installs under `~/.claude`.
- **MCP tools in `tools:`**: a subagent with a `tools:` allowlist cannot reach an
  MCP tool it does not list. Declared `pantheon-memory` tools are now emitted as
  `mcp__pantheon-memory__<tool>`, and `pantheon-resources` as
  `ListMcpResourcesTool`/`ReadMcpResourceTool`. Servers not bundled are dropped
  and reported.
- **`upstream drift` workflow**: a daily build, test and drift check against
  pantheon-opencode `main` that opens (or comments on) an `upstream-drift` issue
  when the port breaks.
- CI now builds, checks and self-tests the Antigravity target too.

### Not adopted
- `skills:` preloading: it injects every listed skill in full at agent start
  (`zeus` declares 18). Skills stay on demand.

## [0.1.1] - 2026-12-09

### Added
- `npm run probe:claude`: live check, in a real Claude Code session, that the host
  sends `agent_type` to `PreToolUse` and that the guard blocks a disallowed command.
- `tests/counts.test.mjs`: fails when a printed count drifts from the real pack.

### Changed
- Adapted to pantheon-opencode v2.5.0 (8 agents, 26 skills). Guard rules for
  retired agents (`mnemosyne`, `gaia`) were removed.
- Report counts in the Cline and Antigravity output now come from the emitted
  files.
- The per-agent status no longer claims `agent_type` was never observed: Claude
  Code 2.1.335 sends it.

## [0.1.0] - 2026-11-17

- First multi-target compiler: Claude Code, Cline, Codex, zcode and Antigravity.
