/**
 * Shape of the normalised intermediate representation (IR) produced by the
 * parser and consumed by the emitter. This module is documentation-only: it
 * exports no runtime values beyond the typedefs themselves.
 *
 * @module ir/types
 */

/**
 * @typedef {'primary' | 'subagent'} AgentMode
 *   `primary` = the prompt a session can start from; `subagent` = delegate-only.
 *   Only a source `mode: primary` maps to `primary`. OpenCode `all` — usable as
 *   both there — maps to `subagent`, because the target reaches every
 *   `.claude/agents/` entry through delegation. A `mode` value never reaches the
 *   emitted frontmatter; it lives in the IR and in `PORTABILITY.md`.
 */

/**
 * @typedef {Object} AgentCapabilities
 * @property {boolean} fsRead   read / grep / glob granted
 * @property {boolean} fsWrite  edit / write granted
 * @property {boolean} execShell bash / shell / execute granted
 * @property {boolean} netFetch webfetch granted
 * @property {string[]} delegate   agent ids allowed as delegation targets
 *   (`['*']` when unrestricted and the source granted a wildcard)
 * @property {string[]} pluginOnly permission keys outside the host vocabulary,
 *   kept verbatim so nothing is dropped silently
 */

/**
 * @typedef {Object} AgentIR
 * @property {string} id            stable id, derived from the file name
 * @property {string} name          frontmatter `name` (falls back to the id)
 * @property {string} description   frontmatter `description`
 * @property {AgentMode} mode       normalised mode
 * @property {string} [reasoningEffort] raw `reasoning_effort` value, if present
 * @property {number} [temperature] raw `temperature` value, if present
 * @property {AgentCapabilities} capabilities
 * @property {string[]} skills      skill ids declared by the agent
 * @property {Record<string, 'all'|string[]>} mcp  MCP allowlist per server
 * @property {string} body          markdown body, frontmatter removed
 * @property {number} bodyStartLine 1-based line number of the first body line
 * @property {string[]} unknownKeys unknown top-level frontmatter keys
 * @property {string|null} suggestedModel source `suggested_model` (an OpenCode model ref), never mapped
 * @property {{writeScope: string[], allowedShellPatterns: string[]}|null} scopes source `scopes`
 */

/**
 * @typedef {Object} CommandIR
 * @property {string} id
 * @property {string} description
 * @property {string} agent       target agent id from the `agent:` key
 * @property {string|null} argumentHint  `argument-hint:` value, `null` when the
 *   source declares none — emitted only where it exists, never invented
 * @property {string} body
 * @property {number} bodyStartLine
 * @property {string[]} unknownKeys
 */

/**
 * @typedef {Object} SkillIR
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {string} body
 * @property {number} bodyStartLine
 * @property {string[]} references relative paths under `references/`
 */

/** @typedef {{relPath: string, line: number, token: string, action: string}} VocabHit */

export {};
