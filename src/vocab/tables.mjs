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
 * MCP servers that are declarative-only (no process port). `file` is relative
 * to the Pantheon MCP directory placeholder.
 *
 * @type {readonly {name: string, file: string}[]}
 */
export const MCP_SERVERS = Object.freeze([
  Object.freeze({ name: 'pantheon-code-mode', file: 'code_mode.py' }),
  Object.freeze({ name: 'pantheon-memory', file: 'memory_mcp.py' }),
  Object.freeze({ name: 'pantheon-persistence', file: 'mcp_persistence.py' }),
  Object.freeze({ name: 'pantheon-resources', file: 'mcp_resources.py' }),
  Object.freeze({ name: 'pantheon-vision', file: 'pantheon_vision.py' }),
]);

/** Placeholder used for MCP script paths in `.mcp.json` (relative paths do not work). */
export const MCP_DIR_PLACEHOLDER = '${PANTHEON_MCP_DIR}';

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
