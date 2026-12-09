/**
 * Closed vocabulary tables for the pantheon-opencode → Claude Code port.
 *
 * Every table here is CLOSED BY DESIGN: anything the tables cannot express is
 * reported in PORTABILITY.md, never silently dropped.
 *
 * @module vocab/tables
 */

/**
 * Host permission keys recognised by the OpenCode frontmatter dialect and the
 * abstract capability each one maps to.
 *
 * `task` is handled separately (it carries the delegation allowlist).
 *
 * @type {Readonly<Record<string, 'fsRead'|'fsWrite'|'execShell'|'netFetch'>>}
 */
export const HOST_PERMISSION_KEYS = Object.freeze({
  read: 'fsRead',
  grep: 'fsRead',
  glob: 'fsRead',
  edit: 'fsWrite',
  write: 'fsWrite',
  bash: 'execShell',
  shell: 'execShell',
  execute: 'execShell',
  webfetch: 'netFetch',
});

/**
 * Frontmatter keys the parser understands at the top level. Any other key is
 * surfaced through `unknownKeys` instead of being discarded.
 *
 * @type {readonly string[]}
 */
export const KNOWN_FRONTMATTER_KEYS = Object.freeze([
  'name',
  'description',
  'mode',
  'reasoning_effort',
  'temperature',
  'permission',
  'mcp_tools',
  'skills',
]);

/**
 * Claude Code tool tokens accepted in `tools:`. This is the allowlist gate:
 * the emitter can never write a token outside this list.
 *
 * @type {readonly string[]}
 */
export const CLAUDE_TOOL_ALLOWLIST = Object.freeze([
  'Agent',
  'Read',
  'Write',
  'Edit',
  'Grep',
  'Glob',
  'Bash',
  'WebFetch',
  'AskUserQuestion',
]);

/**
 * `effort` values a Claude Code subagent accepts. A source `reasoning_effort`
 * outside this list is reported, never written.
 *
 * @type {readonly string[]}
 */
export const CLAUDE_EFFORT_LEVELS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);

/** `model` values a Claude Code subagent accepts: an alias, `inherit` or a full model id. */
export const CLAUDE_MODEL_PATTERN = /^(?:sonnet|opus|haiku|fable|inherit|claude-[a-z0-9][a-z0-9.-]*)$/;

/**
 * Built-in tools that read MCP resources. A resources-only server exposes no
 * `mcp__<server>__<tool>` tool, so an agent that declares it needs these.
 *
 * @type {readonly string[]}
 */
export const CLAUDE_MCP_RESOURCE_TOOLS = Object.freeze(['ListMcpResourcesTool', 'ReadMcpResourceTool']);

/** MCP servers in the bundle that serve resources rather than tools. */
export const MCP_RESOURCE_SERVERS = Object.freeze(['pantheon-resources']);

/**
 * Command the per-agent frontmatter hook runs when no `--guard-path` is given:
 * the guard shipped inside the project bundle.
 */
export const GUARD_DEFAULT_COMMAND = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/pantheon-guard.mjs"';

/**
 * Abstract capability → Claude Code tool tokens.
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const CAPABILITY_TO_CLAUDE_TOKENS = Object.freeze({
  fsRead: Object.freeze(['Read', 'Grep', 'Glob']),
  fsWrite: Object.freeze(['Write', 'Edit']),
  execShell: Object.freeze(['Bash']),
  netFetch: Object.freeze(['WebFetch']),
  delegate: Object.freeze(['Agent']),
});

/**
 * Permission keys that exist only in the Pantheon plugin/runtime. They land in
 * `capabilities.pluginOnly` and are dropped from the generated `tools:` CSV.
 * The few that have a genuine Claude Code equivalent are mapped here.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const PLUGIN_TOKEN_TO_CLAUDE_TOKEN = Object.freeze({
  question: 'AskUserQuestion',
});

/**
 * MCP servers shipped in the bundle. `file` is relative to `mcp/servers/`;
 * `entry` is the script name used in `.mcp.json` args.
 *
 * @type {readonly {name: string, file: string}[]}
 */
export const MCP_SERVERS = Object.freeze([
  Object.freeze({ name: 'pantheon-memory', file: 'memory_mcp.py' }),
  Object.freeze({ name: 'pantheon-resources', file: 'mcp_resources.py' }),
]);

/**
 * Source modules imported by the two shipped servers. Copied verbatim from the
 * source `src/mcp/` directory; no other Python file is bundled.
 *
 * @type {readonly string[]}
 */
export const MCP_SUPPORT_FILES = Object.freeze([
  '_pantheon_paths.py',
  'mcp_codemap_module.py',
  'eval_store.py',
  'requirements-mcp.txt',
]);

/**
 * MCP servers deliberately left out of the bundle, with the real reason. The
 * report renders this table; nothing here is a guess.
 *
 * @type {readonly {name: string, reason: string}[]}
 */
export const MCP_EXCLUDED_SERVERS = Object.freeze([
  Object.freeze({
    name: 'pantheon-code-mode',
    reason:
      'self-service script execution: the approval model has no human gate, so shipping the runner would grant every agent an unreviewed shell',
  }),
  Object.freeze({
    name: 'pantheon-persistence',
    reason:
      '`goal_*` tools require the `ai.opencode/sessionID` field and the six-line patch that supplies it was never applied',
  }),
  Object.freeze({
    name: 'pantheon-vision',
    reason:
      'depends on a fixed Zen endpoint and on the OpenCode `opencode.db`, neither of which exists in the target',
  }),
]);

/**
 * Placeholder for the bundle root in `.mcp.json`. `install/setup.mjs` resolves it to
 * the absolute bundle path; a relative path cannot resolve a server entrypoint.
 */
export const MCP_BUNDLE_PLACEHOLDER = '${PANTHEON_BUNDLE_ROOT}';

/** Directory holding the shipped Python servers and their bootstrap. */
export const MCP_BUNDLE_DIR = 'mcp';

/** Directory the two servers read as `PANTHEON_HOME`. */
export const MCP_HOME_DIR = 'mcp-home';

/**
 * Venv interpreters a server entry may resolve to: POSIX first, Windows second.
 * The installer rewrites one into the other, so a structurally checked config
 * has to accept both — anything else would report Windows drift as a defect.
 *
 * @type {readonly string[]}
 */
export const MCP_VENV_PYTHON_SUFFIXES = Object.freeze([
  `${MCP_BUNDLE_DIR}/venv/bin/python3`,
  `${MCP_BUNDLE_DIR}/venv/Scripts/python.exe`,
]);

/**
 * Generated requirements file for the bundle: the direct imports of the five
 * shipped Python files only. Lives next to the installer; the verbatim source copy
 * (`servers/requirements-mcp.txt`) stays in the bundle for auditing.
 */
export const MCP_REQUIREMENTS_FILE = 'requirements.txt';

/**
 * Packages `mcp/requirements.txt` pins: third-party modules imported directly by
 * the shipped servers or their support modules. The `pin` values are copied
 * unchanged from `src/mcp/requirements-mcp.txt` of the source checkout.
 *
 * `explicit: true` marks a pin kept on purpose even though no shipped file
 * imports the package and another pinned package would supply it transitively.
 * The pin exists for reproducibility, not because of a direct import, so
 * `importedBy` stays empty for those entries.
 *
 * @type {readonly {name: string, pin: string, importedBy: readonly string[], explicit?: boolean}[]}
 */
export const MCP_REQUIREMENTS_PACKAGES = Object.freeze([
  Object.freeze({
    name: 'fastmcp',
    pin: '4.1.2',
    importedBy: Object.freeze(['memory_mcp.py', 'mcp_resources.py']),
  }),
  Object.freeze({
    name: 'mcp',
    pin: '2.2.0',
    importedBy: Object.freeze([]),
    explicit: true,
  }),
  Object.freeze({
    name: 'pydantic',
    pin: '2.12.5',
    importedBy: Object.freeze(['memory_mcp.py']),
  }),
  Object.freeze({
    name: 'pydantic-settings',
    pin: '2.14.2',
    importedBy: Object.freeze([]),
    explicit: true,
  }),
  Object.freeze({
    name: 'pyyaml',
    pin: '6.0.3',
    importedBy: Object.freeze(['mcp_resources.py']),
  }),
  Object.freeze({
    name: 'typing_extensions',
    pin: '4.16.0',
    importedBy: Object.freeze(['memory_mcp.py']),
  }),
]);

/**
 * Entries of the source pins that the generated file drops, each with the
 * reason. Nothing is dropped for being merely transitive: a package that
 * another pin would install is still pinned here explicitly.
 *
 * @type {readonly {name: string, pin: string, reason: string}[]}
 */
export const MCP_REQUIREMENTS_REMOVED = Object.freeze([
  Object.freeze({
    name: 'httpx',
    pin: '0.28.1',
    reason: 'imported only by `pantheon_vision.py`, which is not in the bundle',
  }),
]);

/**
 * Global deny rules emitted into `.claude/settings.json`. Deny-first: the lists
 * before `deny` stay empty so nothing is pre-approved.
 *
 * Deliberately minimal. There is no `Bash(git push:*)` rule: `iris` exists to
 * push, and human approval is a process control, not a tool permission.
 *
 * @type {readonly string[]}
 */
export const GUARD_DENY_RULES = Object.freeze([
  'Read(./.env)',
  'Read(./.env.*)',
  'Read(**/.env)',
  'Read(**/.env.*)',
  'Bash(rm -rf:*)',
  'Bash(sudo:*)',
]);

/** Hook event filter: the tools the guard makes decisions about. */
export const GUARD_MATCHER = 'Bash|Write|Edit|MultiEdit';

/** Emitted path of the guard hook (also the project-relative command path). */
export const GUARD_HOOK_PATH = '.claude/hooks/pantheon-guard.mjs';

/** Emitted path of the settings file that registers the hook. */
export const GUARD_SETTINGS_PATH = '.claude/settings.json';

/**
 * Closed vocabulary for how much of a per-agent rule is real in this bundle.
 *
 * - `enforced-global`: the host applies the rule without knowing which agent
 *   made the call. Claimable only when a global policy artefact is emitted.
 * - `instrumented`: a hook is emitted and discriminates the agent only when an
 *   explicit binding is supplied (`PANTHEON_GUARD_AGENT` / `--agent`, or a
 *   payload `agent_type` the host actually sends). With no effective binding
 *   the hook fails open and the real status is `prose-only`. Instrumentation is
 *   never enforcement.
 * - `prose-only`: the rule exists only in the agent body.
 * - `allowlist-only`: the `tools:` list of the artefact is the only
 *   restriction, with no path or command scope.
 *
 * No target exposes the identity of the calling agent on a tool call, so a
 * per-specialist rule cannot be enforced anywhere — a prompt convention — with
 * one exception: a target whose own artefact declares a capability restriction
 * for a named specialist. That declaration is `declared-unverified`:
 * the artefact declares the restriction and the contract is documented
 * (`antigravity.google/docs/subagents`), but the app applying it in 2.32.2 is
 * **not observed** until F2, so application is not verified. It is never called
 * enforced.
 *
 * @type {readonly string[]}
 */
export const ENFORCEMENT_STATUSES = Object.freeze([
  'declared-unverified',
  'enforced-global',
  'instrumented',
  'prose-only',
  'allowlist-only',
]);

/**
 * The only `enforced-global` claim in the bundle: the deny list of the emitted
 * settings file is applied by the host to every agent, independently of any
 * agent identity. If that artefact were not emitted, no global claim would
 * exist.
 *
 * @type {Readonly<{status: 'enforced-global', artifact: string, scope: string}>}
 */
export const GLOBAL_ENFORCEMENT = Object.freeze({
  status: 'enforced-global',
  artifact: GUARD_SETTINGS_PATH,
  scope: 'the emitted deny rules apply to every agent, independent of agent identity',
});

/**
 * Per-agent rule status reported in `PORTABILITY.md`.
 *
 * These rules exist as emitted hook logic, so they are `instrumented`: the
 * hook discriminates the agent only when a binding arrives — `agent_type` in
 * the payload (sent by Claude Code, checked live by `npm run probe:claude`), or an explicit
 * `PANTHEON_GUARD_AGENT`/`--agent` in the Codex adapter. Without one it fails
 * open and the status is `prose-only`.
 *
 * @type {Readonly<Record<string, {status: 'instrumented', scope: string, binding: string}>>}
 */
export const AGENT_ENFORCEMENT = Object.freeze({
  apollo: Object.freeze({
    status: 'instrumented',
    scope: '`Write`/`Edit`/`MultiEdit` and `Bash` blocked; reads untouched',
    binding: 'agent_type',
  }),
  iris: Object.freeze({
    status: 'instrumented',
    scope: '`Bash` allowed only when every shell segment is a `git`/`gh` program',
    binding: 'agent_type',
  }),
});

/** Status for every agent without a hook rule: only the `tools:` CSV restricts it. */
export const DEFAULT_ENFORCEMENT = Object.freeze({
  status: 'allowlist-only',
  scope: 'the generated `tools:` allowlist is the only restriction',
  binding: null,
});

/**
 * Global policy surface per target, as this bundle can state it. One row per
 * target, and the `state` column carries exactly the evidence there is:
 *
 * - Claude Code: the emitted `.claude/settings.json` deny list is an artefact
 *   the host applies without knowing the agent.
 * - Antigravity: `.agents/hooks.json` is emitted and its stdout contract is
 *   documented, but the host running the hook is **not observed** until step 6
 *   of "Como provar" — so the claim is pending proof, never stated as fact.
 * - Codex: `sandbox_mode`/`approval_policy` are documented settings this port
 *   does not emit, and non-managed hooks require trust; not observed.
 * - zcode: allow/ask/deny lives in the host config this port does not emit, and
 *   a project-scope `hooks` block is ignored; not observed.
 * - Cline: no hook surface, so no global policy exists in the bundle.
 *
 * Every report renders this table instead of a single blanket sentence.
 *
 * @type {readonly {target: string, surface: string, state: string}[]}
 */
export const GLOBAL_POLICY_BY_TARGET = Object.freeze([
  Object.freeze({
    target: 'Claude Code',
    surface: '`.claude/settings.json` deny list',
    state: '**enforced-global** (artefato emitido)',
  }),
  Object.freeze({
    target: 'Antigravity',
    surface: '`.agents/hooks.json` (deny em `run_command`/escrita)',
    state: '**enforced-global pendente de prova** (passo 6)',
  }),
  Object.freeze({
    target: 'Codex',
    surface: '`sandbox_mode`/`approval_policy` documentados; hooks exigem trust',
    state: '**não observado**',
  }),
  Object.freeze({
    target: 'zcode',
    surface: 'allow/ask/deny na config; hooks de projeto ignorados',
    state: '**não observado**',
  }),
  Object.freeze({
    target: 'Cline',
    surface: 'sem superfície',
    state: '**inexistente**',
  }),
]);



/**
 * Closed body-rewrite table. A rule fires only on syntax that unambiguously
 * names the tool: an inline code span, or a delegation call. Prose uses of the
 * English words "task" / "execute" are never rewritten.
 *
 * @type {readonly {id: string, pattern: RegExp, replacement: string, note: string}[]}
 */
export const VOCAB_REWRITES = Object.freeze([
  Object.freeze({
    id: 'delegation-tool-token',
    pattern: /`task`/g,
    replacement: '`Task`',
    note: 'delegation tool renamed: `task` → `Task`',
  }),
  Object.freeze({
    id: 'delegation-call-syntax',
    pattern: /`task\(/g,
    replacement: '`Task(',
    note: 'delegation call syntax renamed: `task(` → `Task(`',
  }),
  Object.freeze({
    id: 'shell-tool-token',
    pattern: /`execute`/g,
    replacement: '`Bash`',
    note: 'shell tool renamed: `execute` → `Bash`',
  }),
]);

/**
 * Tokens that must never appear in generated agent frontmatter or in a
 * generated `tools:` list. Enforced by the quality gate test.
 *
 * @type {readonly string[]}
 */
export const FORBIDDEN_TOKENS = Object.freeze([
  'pantheon_',
  'hashline_edit',
  'todowrite',
  'mcp_tools',
  'reasoning_effort',
]);

/**
 * Tool-like tokens that are dropped from the generated `tools:` list and
 * reported per agent in PORTABILITY.md when they appear in prose.
 *
 * `todowrite` / `todoread` prose is never rewritten automatically: attaching a
 * truth value to the surrounding sentence is not automatable, so the port
 * reports them as degradations instead of guessing.
 *
 * @type {readonly string[]}
 */
export const DROPPED_TOOL_TOKENS = Object.freeze([
  'todowrite',
  'todoread',
  'hashline_edit',
  'vision_describe',
  'pantheon_bounded_read',
  'pantheon_cost',
  'pantheon_model',
  'pantheon_local_decision',
  'pantheon_skill_search',
  'pantheon_jev_decide',
  'pantheon_deepwork',
  'mcp_tools',
]);

/**
 * First line of every generated Cline rule. Cline injects rule files as system
 * prompt context, so the file has to say so before the agent body starts.
 */
export const CLINE_RULE_PREPEND =
  '> Pantheon rule for Cline. This content is loaded as system prompt context.';

/**
 * Workspace rule directory Cline reads. Rule files must be markdown:
 * the loader accepts `.md`, `.markdown` and `.txt` (and the single legacy
 * `.clinerules` file), so the bundle writes `.md`.
 */
export const CLINE_RULE_DIR = '.clinerules';

/** Workflow directory under the rules root; workflows load only when invoked. */
export const CLINE_WORKFLOW_DIR = '.clinerules/workflows';

/**
 * Skills live outside `.clinerules/` so they are not injected as rules. Cline
 * discovers project skills natively in `.agents/skills/`; the bundle ships them
 * at this root path and `PORTABILITY.md` names the one-step activation.
 */
export const CLINE_SKILL_DIR = 'skills';

/**
 * Auto-loaded `.clinerules/` size above which the emitter warns and recommends
 * `--agents`. Character count, not tokens: the token estimate is chars / 4.
 */
export const CLINE_CONTEXT_WARN_CHARS = 60000;

/** Divisor used for the token estimate in the context cost tables. */
export const CHARS_PER_TOKEN_ESTIMATE = 4;

/**
 * Codex layout. One TOML per agent under `.codex/agents/`; skills keep the
 * source layout under `.agents/skills/`; shared instructions live in a single
 * `AGENTS.md` at the bundle root.
 */
export const CODEX_AGENT_DIR = '.codex/agents';

/** Skills directory Codex reads (same path and format as the source pack). */
export const CODEX_SKILL_DIR = '.agents/skills';

/** Shared-instruction file Codex concatenates into the request context. */
export const CODEX_AGENTS_MD = 'AGENTS.md';

/**
 * Documented concatenation ceiling for the hierarchical `AGENTS.md` chain
 * (`project_doc_max_bytes`, default 32768). The host truncates past it; whether
 * it announces the truncation is not published, so the emitter measures and
 * **fails the build** instead of relying on a warning nobody may see.
 */
export const CODEX_AGENTS_MD_MAX_BYTES = 32768;

/**
 * Install note shipped next to the bundle wrappers (`setup.sh` / `setup.cmd`).
 * Not a host-read path: it states
 * the run → trust → use order, because a non-managed hook does not run until the
 * user approves it in `/hooks`.
 */
export const CODEX_README_PATH = 'codex/README.md';

/** Instruction files prefixed with this are scoped to one agent in the source pack. */
export const AGENT_SCOPED_PREFIX = 'zeus-';

/**
 * zcode layout. One markdown file per persona under `agents/`, installed at
 * **user scope only** (`~/.zcode/agents/<name>.md`) by `install/setup.mjs
 * --install-agents`; the shared instructions keep the single hierarchical
 * `AGENTS.md`; skills keep the `.agents/skills/` compatibility root; MCP and
 * hooks both live in the single `.zcode/config.json`.
 */
export const ZCODE_AGENTS_MD = 'AGENTS.md';

/**
 * Bundle directory holding the fourteen persona files. Not a workspace path the
 * host reads: the documented location is `~/.zcode/agents/`, so the files are a
 * payload for the explicit install step, never an auto-discovered tree.
 */
export const ZCODE_AGENT_DIR = 'agents';

/**
 * Tool names a zcode subagent `tools:` list accepts, in the order the emitter
 * writes them. Verified, not assumed — two primary sources agree:
 *
 * 1. `zcode.z.ai/en/docs/subagents`, section “Tools and MCP”: the Settings
 *    checkbox list for a custom list “only contains built-in tools (`Read` /
 *    `Grep` / `Glob` / `Bash` / `Edit` / `Write` / `WebFetch` / `WebSearch` /
 *    `TodoWrite`)”, and the list is exhaustive.
 * 2. `zai-org/ZCode`, `apps/zcode-cli/packages/core/src/subagent/profile.ts`:
 *    the built-in Explore profile declares exactly
 *    `['Bash','Glob','Grep','Read','WebFetch','WebSearch','TodoWrite']`, and
 *    `general-purpose` declares `['*']` (all tools).
 *
 * Nothing outside this list is written: `zcode.z.ai/en/docs/usage/04-tools`
 * (repo path `apps/zcode-cli/docs/usage/04-tools.md`) warns that the tool set is
 * a build/model/host product and that a model-authored name is not a registry
 * entry, which is why the list above is the closed set and not the registry.
 *
 * @type {readonly string[]}
 */
export const ZCODE_TOOL_ALLOWLIST = Object.freeze([
  'Read',
  'Grep',
  'Glob',
  'Bash',
  'Edit',
  'Write',
  'WebFetch',
  'WebSearch',
  'TodoWrite',
]);

/**
 * Abstract capability → zcode tool tokens.
 *
 * `delegate` maps to nothing: the docs state a subagent cannot spawn subagents
 * of its own, and no delegation tool name appears in the custom-list vocabulary.
 * The capability survives as prose, and `PORTABILITY.md` says so.
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const CAPABILITY_TO_ZCODE_TOKENS = Object.freeze({
  fsRead: Object.freeze(['Read', 'Grep', 'Glob']),
  fsWrite: Object.freeze(['Write', 'Edit']),
  execShell: Object.freeze(['Bash']),
  netFetch: Object.freeze(['WebFetch']),
  delegate: Object.freeze([]),
});

/** Skills root zcode reads as a compatibility source (`.zcode/skills` is the native one). */
export const ZCODE_SKILL_DIR = '.agents/skills';

/** Workspace command directory: one markdown file per `/command`. */
export const ZCODE_COMMAND_DIR = 'commands';

/** Emitted config: `mcp.servers` plus the `hooks` block. */
export const ZCODE_CONFIG_PATH = '.zcode/config.json';

/** Guard adapter, registered as a `PreToolUse` hook. */
export const ZCODE_HOOK_PATH = '.zcode/hooks/guard-zcode.mjs';

/** Shared rule matrix, copied byte for byte next to the adapter. */
export const ZCODE_CORE_PATH = '.zcode/hooks/pantheon-guard.mjs';

/**
 * `PreToolUse` matcher: the documented built-in tool names this guard decides
 * about (`Write` / `Edit` / `Bash`). An exact name list, not a regex — zcode
 * treats a value made only of letters, digits, underscores and `|` as a name
 * list.
 */
export const ZCODE_HOOK_MATCHER = 'Bash|Write|Edit';


/**
 * Antigravity (Google) rules layout, verified at `antigravity.google/docs/rules`.
 *
 * Two discovery layers matter here: `AGENTS.md` / `GEMINI.md` at the workspace
 * root and in parents up to the repository root (plain markdown, **no**
 * frontmatter, whole content `always_on`), and `.agents/rules/*.md` (YAML
 * frontmatter with a valid `trigger` mandatory). The rule scan is flat: only
 * immediate `.md` children are read, and a subdirectory is ignored unless
 * registered in `.agents/rules.json`.
 */
export const ANTIGRAVITY_AGENTS_MD = 'AGENTS.md';

/** Workspace rule directory. Rules are `agent-<id>.md`, never nested. */
export const ANTIGRAVITY_RULE_DIR = '.agents/rules';

/** Filename prefix every emitted rule carries. */
export const ANTIGRAVITY_RULE_PREFIX = 'agent-';

/**
 * Documented per-file ceiling: a rule file above it is **truncated** by the
 * host, so the emitter fails the build instead of letting a prompt be cut.
 */
export const ANTIGRAVITY_RULE_MAX_BYTES = 24000;

/**
 * Documented aggregate budget shared by every global and `always_on` rule. Past
 * it the host demotes the largest files to `- <path>: <description>` pointers,
 * and the full text stops being injected on every turn.
 */
export const ANTIGRAVITY_ALWAYS_ON_TOKEN_BUDGET = 20000;

/** The only trigger this port emits: progressive disclosure, description-first. */
export const ANTIGRAVITY_MODEL_DECISION = 'model_decision';

/**
 * The exact `trigger` vocabulary. Lowercase with underscores only — the host
 * discards a rule whose value is anything else (camelCase `alwaysOn` included)
 * and prints no error, which is why the emitter validates rather than trusts.
 *
 * @type {readonly string[]}
 */
export const ANTIGRAVITY_RULE_TRIGGERS = Object.freeze(['always_on', 'model_decision', 'glob', 'manual']);

/**
 * Antigravity custom agents, documented at `antigravity.google/docs/subagents`.
 *
 * A custom agent is `.agents/agents/<name>.md` (or `<name>/agent.md`) with YAML
 * frontmatter and a body that is the system prompt. The frontmatter contract is
 * published on that page (`name`, `description`, `model`, `tools`,
 * `commandExecutionPolicy`, `skills`, `mainAgent`, `subagent`, …); what is **not
 * observed** is the app applying every key: F2 is the step that proves it in
 * 2.32.2. Until then the report calls the per-agent restriction
 * `declared-unverified`, never enforced.
 */
export const ANTIGRAVITY_AGENT_DIR = '.agents/agents';

/**
 * Closed set of agent-frontmatter keys this port may write.
 *
 * The emitter asserts membership (`assertAgentFrontmatterKeys`) and
 * `tests/antigravity.test.mjs` fails on any key outside it, so a future IR field
 * cannot leak into an agent file unnoticed. `mcpServers` is **deliberately
 * absent**: the workspace `.agents/mcp_config.json` provides the servers (the
 * documented path) and the inner shape of the per-agent key is not published.
 *
 * @type {readonly string[]}
 */
export const ANTIGRAVITY_AGENT_FRONTMATTER_KEYS = Object.freeze([
  'name',
  'description',
  'model',
  'commandExecutionPolicy',
  'tools',
  'skills',
  'mainAgent',
  'subagent',
]);

/** Skills root. Same `<name>/SKILL.md` layout the Codex bundle uses. */
export const ANTIGRAVITY_SKILL_DIR = '.agents/skills';

/**
 * MCP configuration read from the workspace customization root.
 *
 * `antigravity.google/docs/customization-discovery` lists
 * `.agents/mcp_config.json` as a workspace source and marks it “Available on:
 * Antigravity App, Antigravity CLI”. The global file
 * (`~/.gemini/config/mcp_config.json`) remains the fallback scope, which is what
 * `install/setup.mjs --install-mcp` merges into.
 */
export const ANTIGRAVITY_MCP_CONFIG_PATH = '.agents/mcp_config.json';

/** Hook registration read from the workspace customization root. */
export const ANTIGRAVITY_HOOKS_PATH = '.agents/hooks.json';

/** Guard adapter registered as a `PreToolUse` hook. */
export const ANTIGRAVITY_HOOK_PATH = '.agents/hooks/guard-antigravity.mjs';

/** Shared rule matrix, copied byte for byte next to the adapter. */
export const ANTIGRAVITY_CORE_PATH = '.agents/hooks/pantheon-guard.mjs';

/**
 * Short install note shipped with the bundle. Not a host-read path: it documents
 * the placeholder and the required generate → install → use order next to the
 * wrappers that start the installer.
 */
export const ANTIGRAVITY_README_PATH = 'antigravity/README.md';

/**
 * `PreToolUse` matcher: a regex over the documented tool names this guard
 * decides about (`antigravity.google/docs/hooks`, "Matcher"). The write tools
 * are one matcher group because they share one policy.
 *
 * Anchored on purpose: an unanchored alternative matches any future tool name
 * that merely **contains** `run_command`, and silently misses none of the four.
 * The validator rejects the unanchored form.
 */
export const ANTIGRAVITY_HOOK_MATCHER =
  '^(run_command|write_to_file|replace_file_content|multi_replace_file_content)$';

/**
 * The complete documented tool vocabulary (`antigravity.google/docs/hooks`,
 * "Supported tools"). This is not a preference list: an unrecognised name in an
 * agent's `tools[]` can make the subagent **hang** (the docs call it a known
 * issue), so nothing outside this array is ever emitted. The emitter fails the
 * build instead.
 *
 * @type {readonly string[]}
 */
export const ANTIGRAVITY_TOOL_ALLOWLIST = Object.freeze([
  'view_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'list_dir',
  'find_by_name',
  'grep_search',
  'search_web',
  'read_url_content',
  'run_command',
  'manage_task',
  'schedule',
  'list_permissions',
  'ask_permission',
  'invoke_subagent',
  'define_subagent',
  'send_message',
  'manage_subagents',
  'ask_question',
  'generate_image',
]);

/**
 * Abstract capability → Antigravity tool names. The names are tools, never
 * permission keys: `command`, `read_file`, `write_file` and `mcp` are
 * vocabulary the host does not accept in `tools[]`.
 *
 * @type {Readonly<Record<string, readonly string[]>>}
 */
export const CAPABILITY_TO_ANTIGRAVITY_TOKENS = Object.freeze({
  fsRead: Object.freeze(['view_file', 'list_dir', 'find_by_name', 'grep_search']),
  fsWrite: Object.freeze(['write_to_file', 'replace_file_content', 'multi_replace_file_content']),
  execShell: Object.freeze(['run_command']),
  netFetch: Object.freeze(['read_url_content', 'search_web']),
  delegate: Object.freeze(['invoke_subagent']),
});

/**
 * Permission keys that have no capability of their own but do have a real tool
 * here. Only `question` qualifies; every other plugin-only key is absent from
 * the tool list rather than guessed at.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const ANTIGRAVITY_PLUGIN_TOKENS = Object.freeze({
  question: 'ask_question',
});

/** The only `model` value emitted: the agent inherits the session's tier. */
export const ANTIGRAVITY_MODEL = 'inherit';

/**
 * Shell-command policies this port emits, narrowed from the four the host
 * accepts (`off`, `auto`, `eager`, `sandbox`). `auto` and `eager` are more
 * permissive than any source grant, so they are never written.
 *
 * @type {Readonly<{off: string, sandbox: string}>}
 */
export const ANTIGRAVITY_EXECUTION_POLICY = Object.freeze({
  off: 'off',
  sandbox: 'sandbox',
});
