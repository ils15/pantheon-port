/**
 * Antigravity custom-agent renderer: IR agent → `.agents/agents/<id>.md`.
 *
 * This is the one target of the port that declares a per-specialist restriction
 * in the host's own artefact. The bundle writes `tools` as an explicit allowlist
 * of **built-in tool names**, `commandExecutionPolicy`, and the two role flags
 * `mainAgent` / `subagent`. The frontmatter contract is published
 * (`antigravity.google/docs/subagents`); its **application in the app 2.32.2 is
 * not observed** until F2, so the report labels the agent layer
 * `declared-unverified` — never enforced.
 *
 * Three consequences shape this file:
 *
 * 1. The vocabulary is tool names, never permission keys. `command`, `read_file`,
 *    `write_file` and `mcp` are permission words; an unresolvable name is a
 *    reported hazard for a subagent, so `buildToolList` is a hard gate: it
 *    throws, naming the agent and the token, instead of emitting a list the host
 *    may not understand.
 * 2. Only keys in `ANTIGRAVITY_AGENT_FRONTMATTER_KEYS` are written, and the
 *    renderer asserts membership before closing the fence: `name`, `description`,
 *    `model`, `commandExecutionPolicy`, `tools`, `skills`, `mainAgent`,
 *    `subagent`. No `mcpServers` (the inner shape is not documented; the
 *    workspace `mcp_config.json` supplies the servers), no `inheritMcp`, no
 *    `plugins`.
 * 3. The role flags are derived from the source `mode`, never from the host
 *    default. Both default to `true`; the source `mode` says which roles each
 *    agent actually has, and `all` means both.
 *
 * @module emit/antigravity-agents
 */

import {
  ANTIGRAVITY_AGENT_FRONTMATTER_KEYS,
  ANTIGRAVITY_EXECUTION_POLICY,
  ANTIGRAVITY_MODEL,
  ANTIGRAVITY_PLUGIN_TOKENS,
  ANTIGRAVITY_TOOL_ALLOWLIST,
  CAPABILITY_TO_ANTIGRAVITY_TOKENS,
  MCP_SERVERS,
} from '../vocab/tables.mjs';
import { yamlScalar } from './frontmatter-writer.mjs';

/** Capability order, fixed so the emitted list is deterministic. */
const CAPABILITY_ORDER = ['fsRead', 'fsWrite', 'execShell', 'netFetch', 'delegate'];

/**
 * Tool names for one agent, in allowlist order.
 *
 * The gate is the point: every selected token is checked against the documented
 * set, and a token outside it fails the build with the agent id and the token in
 * the message. `tokens` and `allowlist` are injectable so the build path itself
 * can be proven to reject a rogue mapping in a test, without a second copy of
 * this logic.
 *
 * @param {import('../ir/types.mjs').AgentCapabilities} capabilities
 * @param {string} agentId used in the failure message
 * @param {Readonly<Record<string, readonly string[]>>} [tokens]
 * @param {readonly string[]} [allowlist]
 * @returns {string[]}
 */
export function buildToolList(
  capabilities,
  agentId,
  tokens = CAPABILITY_TO_ANTIGRAVITY_TOKENS,
  allowlist = ANTIGRAVITY_TOOL_ALLOWLIST,
) {
  const selected = new Set();
  for (const capability of CAPABILITY_ORDER) {
    const granted = capabilities[capability];
    // `delegate` is an array: an empty grant (`task: {"*": deny}`) is not a grant.
    if (!granted || (Array.isArray(granted) && granted.length === 0)) continue;
    for (const token of tokens[capability] ?? []) selected.add(token);
  }
  for (const key of capabilities.pluginOnly) {
    const token = ANTIGRAVITY_PLUGIN_TOKENS[key];
    if (token !== undefined) selected.add(token);
  }

  const tools = allowlist.filter((token) => selected.has(token));
  for (const token of selected) {
    if (!allowlist.includes(token)) {
      throw new Error(
        `agent ${agentId}: tool ${JSON.stringify(token)} is outside the documented Antigravity tool set; ` +
          'the host may hang a subagent whose `tools[]` names an unknown tool, so the build fails instead',
      );
    }
  }
  return tools;
}

/**
 * `commandExecutionPolicy` for one agent.
 *
 * Only the two values this port needs are emitted: `off` when the source granted
 * no shell capability at all, `sandbox` otherwise. The host also accepts `auto`
 * and `eager`; both are more permissive than any grant in the source and are
 * never written.
 *
 * @param {import('../ir/types.mjs').AgentCapabilities} capabilities
 * @returns {string}
 */
export function executionPolicyFor(capabilities) {
  return capabilities.execShell ? ANTIGRAVITY_EXECUTION_POLICY.sandbox : ANTIGRAVITY_EXECUTION_POLICY.off;
}

/**
 * Skill paths for one agent: the ids the IR declares, filtered to the skills the
 * bundle actually ships.
 *
 * The value is the path form the host documents (`skills/<name>`), resolved from
 * the customization root where the bundle writes `.agents/skills/<name>/SKILL.md`.
 * A declared skill the bundle does not ship is dropped and reported — an
 * unresolved path is a dangling reference, not a skill.
 *
 * @param {string[]} declared skill ids from the agent's source frontmatter
 * @param {Set<string>} available ids present in the bundle
 * @returns {{paths: string[], dropped: string[]}}
 */
export function skillPathsFor(declared, available) {
  /** @type {string[]} */
  const paths = [];
  /** @type {string[]} */
  const dropped = [];
  for (const id of declared) {
    if (available.has(id)) {
      const path = `skills/${id}`;
      if (!paths.includes(path)) paths.push(path);
    } else if (!dropped.includes(id)) {
      dropped.push(id);
    }
  }
  return { paths, dropped };
}

/**
 * Shipped servers one agent declares, in bundle order.
 *
 * This no longer feeds the agent frontmatter: the per-agent `mcpServers` key is
 * not emitted (its inner shape is not documented, so a half-written block is
 * worse than none). The list is still what decides which shipped servers land in
 * the workspace `.agents/mcp_config.json`, which **is** a documented path
 * (`antigravity.google/docs/customization-discovery`).
 *
 * The IR also names servers this bundle does not ship (`pantheon-code-mode`,
 * `pantheon-vision`, `pantheon-persistence`); their absence from the emitted
 * list is the honest answer, not an omission to hide.
 *
 * @param {Record<string, 'all'|string[]>} declared
 * @returns {string[]}
 */
export function declaredMcpServers(declared) {
  return MCP_SERVERS.map((server) => server.name).filter((name) => declared[name] !== undefined);
}

/**
 * The two role flags, derived from the raw source `mode`.
 *
 * The mapping is the source semantics, one row per value the source declares:
 * `primary` (`zeus`) is a top-level agent only, `all` (eleven agents) is both a
 * top-level agent and invocable as a subagent, and `subagent` (`apollo`, `gaia`)
 * is a subagent only. The host defaults both flags to `true`, so the emitter
 * never relies on the default — it writes every row explicitly.
 *
 * The input is the bundle's `sourceMode`, not the IR's normalised `mode`: the IR
 * folds `all` into `subagent` for the targets that reach every agent through
 * delegation, and that normalisation would erase the role the source declares.
 * `all` therefore lists twelve names in the primary-agent selector; that is
 * fidelity to the source, not noise. A mode the source does not declare
 * (`undefined` / `absent`) falls back to the conservative subagent-only pair
 * rather than inventing a primary role.
 *
 * @param {string | undefined} mode raw source `mode` value
 * @returns {{mainAgent: boolean, subagent: boolean}}
 */
export function agentRolesFor(mode) {
  if (mode === 'primary') return { mainAgent: true, subagent: false };
  if (mode === 'all') return { mainAgent: true, subagent: true };
  return { mainAgent: false, subagent: true };
}

/**
 * Refuse to write a frontmatter key outside the closed set.
 *
 * The build gate mirrors `buildToolList`: a key the host may not read is not a
 * degraded field, it is a file that may fail to load. `tests/antigravity.test.mjs`
 * asserts the same set, so an IR change cannot introduce a key silently.
 *
 * @param {string[]} keys keys about to be emitted, in order
 * @param {string} agentId used in the failure message
 * @returns {true}
 */
export function assertAgentFrontmatterKeys(keys, agentId) {
  for (const key of keys) {
    if (!ANTIGRAVITY_AGENT_FRONTMATTER_KEYS.includes(key)) {
      throw new Error(
        `agent ${agentId}: frontmatter key ${JSON.stringify(key)} is outside the closed set ` +
          `(${ANTIGRAVITY_AGENT_FRONTMATTER_KEYS.join(', ')}); the Antigravity agent contract publishes these only, so the build fails instead`,
      );
    }
  }
  return true;
}

/**
 * One agent file: frontmatter, then the system-prompt body.
 *
 * `name` and `description` come from the IR verbatim. `model: inherit` is the
 * only tier this port emits: the source declares none, and a tier guessed here
 * would change behaviour without evidence.
 *
 * @param {import('../ir/types.mjs').AgentIR} agent
 * @param {string} body rewritten body
 * @param {{tools: string[], skills: string[], roles: {mainAgent: boolean, subagent: boolean}}} grant
 * @returns {string}
 */
export function renderAntigravityAgent(agent, body, grant) {
  const roles = grant.roles;
  /** @type {string[]} */
  const keys = [];
  /** @type {string[]} */
  const lines = ['---'];

  /** @param {string} key @param {string} line */
  const put = (key, line) => {
    keys.push(key);
    lines.push(line);
  };

  put('name', `name: ${yamlScalar(agent.name)}`);
  put('description', `description: ${yamlScalar(agent.description)}`);
  put('model', `model: ${ANTIGRAVITY_MODEL}`);
  put('commandExecutionPolicy', `commandExecutionPolicy: ${executionPolicyFor(agent.capabilities)}`);

  put('tools', grant.tools.length === 0 ? 'tools: []' : 'tools:');
  if (grant.tools.length > 0) {
    for (const tool of grant.tools) lines.push(`  - ${tool}`);
  }

  if (grant.skills.length > 0) {
    put('skills', 'skills:');
    for (const skill of grant.skills) lines.push(`  - ${skill}`);
  }

  put('mainAgent', `mainAgent: ${roles.mainAgent ? 'true' : 'false'}`);
  put('subagent', `subagent: ${roles.subagent ? 'true' : 'false'}`);

  assertAgentFrontmatterKeys(keys, agent.id);
  lines.push('---', '');
  return `${lines.join('\n')}${body.trimEnd()}\n`;
}
