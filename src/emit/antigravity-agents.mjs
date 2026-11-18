/**
 * Antigravity custom-agent renderer: IR agent → `.agents/agents/<id>.md`.
 *
 * This is the one target of the port that declares a per-specialist restriction
 * in the host's own artefact. The bundle writes `tools` as an explicit allowlist
 * of **built-in tool names** and `commandExecutionPolicy`, but the custom-agent
 * frontmatter is **not publicly documented**: the host has the concept
 * (`CustomAgentSpec` / `GetAllCustomAgentConfigs`), application is unverified, and
 * the report labels it `declared-unverified` — never enforced.
 *
 * Two consequences shape this file:
 *
 * 1. The vocabulary is tool names, never permission keys. `command`, `read_file`,
 *    `write_file` and `mcp` are permission words; an unresolvable name is a
 *    reported hazard for a subagent, so `buildToolList` is a hard gate: it
 *    throws, naming the agent and the token, instead of emitting a list the host
 *    may not understand.
 * 2. Only the frontmatter keys this port declares are written — `name`,
 *    `description`, `model`, `commandExecutionPolicy`, `tools`, `skills`,
 *    `mcpServers`. No `mainAgent`, `subagent`, `inheritMcp` or `plugins` value is
 *    invented, because the IR carries none of them.
 *
 * @module emit/antigravity-agents
 */

import {
  ANTIGRAVITY_EXECUTION_POLICY,
  ANTIGRAVITY_MODEL,
  ANTIGRAVITY_PLUGIN_TOKENS,
  ANTIGRAVITY_TOOL_ALLOWLIST,
  CAPABILITY_TO_ANTIGRAVITY_TOKENS,
  MCP_SERVERS,
} from '../vocab/tables.mjs';
import { mcpServerEntry } from './antigravity-config.mjs';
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
 * One agent file: frontmatter, then the system-prompt body.
 *
 * `name` and `description` come from the IR verbatim. `model: inherit` is the
 * only tier this port emits: the source declares none, and a tier guessed here
 * would change behaviour without evidence.
 *
 * @param {import('../ir/types.mjs').AgentIR} agent
 * @param {string} body rewritten body
 * @param {{tools: string[], skills: string[], mcpServers: string[]}} grant
 * @returns {string}
 */
export function renderAntigravityAgent(agent, body, grant) {
  /** @type {string[]} */
  const lines = [
    '---',
    `name: ${yamlScalar(agent.name)}`,
    `description: ${yamlScalar(agent.description)}`,
    `model: ${ANTIGRAVITY_MODEL}`,
    `commandExecutionPolicy: ${executionPolicyFor(agent.capabilities)}`,
  ];

  if (grant.tools.length === 0) {
    lines.push('tools: []');
  } else {
    lines.push('tools:');
    for (const tool of grant.tools) lines.push(`  - ${tool}`);
  }

  if (grant.skills.length > 0) {
    lines.push('skills:');
    for (const skill of grant.skills) lines.push(`  - ${skill}`);
  }

  if (grant.mcpServers.length > 0) {
    lines.push('mcpServers:');
    for (const name of grant.mcpServers) {
      const server = MCP_SERVERS.find((candidate) => candidate.name === name);
      if (server === undefined) continue;
      const entry = mcpServerEntry(server);
      lines.push(`  - ${name}:`, `      command: ${yamlScalar(entry.command)}`, '      args:');
      for (const arg of entry.args) lines.push(`        - ${yamlScalar(arg)}`);
      lines.push('      env:');
      for (const [key, value] of Object.entries(entry.env)) {
        lines.push(`        ${key}: ${yamlScalar(value)}`);
      }
    }
  }

  lines.push('---', '');
  return `${lines.join('\n')}${body.trimEnd()}\n`;
}
