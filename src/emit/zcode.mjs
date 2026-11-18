/**
 * zcode emitter: IR bundle → `agents/*.md`, `AGENTS.md`, `.agents/skills/`,
 * `.zcode/config.json`, `.zcode/hooks/*`, `commands/`, `install/setup.mjs`
 * (+ its two wrappers) and `PORTABILITY.md`.
 *
 * Architectural rule of this module: it consumes **only** the IR bundle it is
 * handed plus the two guard assets the caller passes in. It must not import from
 * `src/parse/`, must not import `node:fs` and must not read `.sources/` itself —
 * `tests/zcode.test.mjs` fails the build if that changes, transitively through
 * anything this file imports. That is why the guard sources arrive as strings
 * (the CLI reads them) and the Python servers arrive through `bundle.mcp`.
 *
 * zcode shape, as documented by the host:
 *   - a persona is a markdown file with camelCase frontmatter (`name`,
 *     `description`, `tools`, `disallowedTools`, `model`, `thoughtLevel`,
 *     `mcpServers`, …) read from `~/.zcode/agents/`. That directory is
 *     **user-level only** in the current Beta: the host has no project-level
 *     agent directory, so the bundle ships `agents/*.md` as a payload and
 *     `./setup.sh --install-agents` (`setup.cmd` on Windows) copies it there.
 *   - project instructions are **two files only**: `~/.zcode/AGENTS.md` (global)
 *     and `AGENTS.md` at the workspace root, concatenated global-then-workspace.
 *     No directory-level merging, no `@import`, and `CLAUDE.md` is not read at
 *     runtime. Only the shared instruction files live there.
 *   - skills are directories with a `SKILL.md`; `.agents/skills/` is a
 *     documented compatibility root, so the bundle writes there and does not
 *     also write `.zcode/skills/` — one skill must not be installed twice.
 *   - MCP and hooks both live in `.zcode/config.json`, JSON without comments.
 *     `.agents/mcp.json` is deliberately **not** emitted: `.zcode` wins over
 *     `.agents` in the same scope with no merging, and two copies of one truth
 *     is how they drift.
 *
 * @module emit/zcode
 */

import {
  AGENT_SCOPED_PREFIX,
  CAPABILITY_TO_ZCODE_TOKENS,
  MCP_BUNDLE_DIR,
  MCP_HOME_DIR,
  ZCODE_AGENT_DIR,
  ZCODE_AGENTS_MD,
  ZCODE_COMMAND_DIR,
  ZCODE_CONFIG_PATH,
  ZCODE_CORE_PATH,
  ZCODE_HOOK_PATH,
  ZCODE_SKILL_DIR,
  ZCODE_TOOL_ALLOWLIST,
} from '../vocab/tables.mjs';
import { estimateTokens } from './context-cost.mjs';
import { serializeFrontmatter } from './frontmatter-writer.mjs';
import { instructionId } from './instruction-id.mjs';
import { renderMcpRequirements } from './mcp-render.mjs';
import { installerFiles } from './installer-wrap.mjs';
import { rewriteBody } from './rewrite.mjs';
import { renderZcodeConfig } from './zcode-config.mjs';
import { renderZcodeReport } from './zcode-report.mjs';

/**
 * @typedef {Object} ZcodeReportEntry
 * @property {string} label
 * @property {number} chars
 * @property {number} tokens
 */

/**
 * @typedef {Object} ZcodeReport
 * @property {string} sourceDir
 * @property {{chars: number, tokens: number, shared: ZcodeReportEntry[]}} agentsMd
 * @property {{id: string, description: boolean, chars: number, tools: string[], zeusInstructions: number}[]} agents
 * @property {{id: string, agent: string, argumentHint: string|null}[]} commands
 * @property {{id: string, references: string[]}[]} skills
 * @property {{servers: string[]}} mcp
 * @property {import('../ir/types.mjs').VocabHit[]} rewrites
 * @property {import('../ir/types.mjs').VocabHit[]} mentions
 */

/**
 * Body as it lands in a section: the source body without the blank line the
 * frontmatter fence left behind.
 *
 * @param {string} body
 * @returns {string}
 */
function trimLeadingBlank(body) {
  return body.startsWith('\n') ? body.slice(1) : body;
}

/**
 * Tool tokens for one persona, in allowlist order.
 *
 * The list is exhaustive in this target — a custom `tools` list is the whole
 * tool surface — so it is built from the abstract capabilities and then filtered
 * through the closed allowlist, exactly as the Claude Code emitter does with its
 * own token table. A capability with no confirmed token contributes nothing.
 *
 * @param {import('../ir/types.mjs').AgentCapabilities} capabilities
 * @returns {string[]}
 */
export function toolsForCapabilities(capabilities) {
  const selected = new Set();
  for (const capability of ['fsRead', 'fsWrite', 'execShell', 'netFetch', 'delegate']) {
    if (!capabilities[capability]) continue;
    for (const token of CAPABILITY_TO_ZCODE_TOKENS[capability]) selected.add(token);
  }
  return ZCODE_TOOL_ALLOWLIST.filter((token) => selected.has(token));
}

/**
 * `AGENTS.md`: the shared instruction bodies only, one `##` block per file, in
 * the order the reader already produced.
 *
 * The personas do **not** live here: they are `agents/<name>.md`, installed at
 * user scope. `AGENTS.md` is injected into every session, so a persona in it
 * would be paid for by all fourteen.
 *
 * The file is built from a single line array and joined once, so the blank lines
 * between blocks are the only ones the format has — no `\n\n\n` drift.
 *
 * @param {{file: string, body: string}[]} shared shared instruction bodies, in reader order
 * @returns {string}
 */
export function renderZcodeAgentsMd(shared) {
  /** @type {string[]} */
  const lines = [];
  for (const instruction of shared) {
    const body = instruction.body.trimEnd();
    lines.push(`## ${instructionId(instruction.file)}`, '');
    if (body !== '') lines.push(body);
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * One persona file: camelCase frontmatter (`name`, `description`, `tools`) and
 * the body after the shared rewrite table. zeus also carries the `zeus-*`
 * instruction files, because they are scoped to it in the source and this file
 * is read by one agent only — the closest equivalent to that scope the target
 * has.
 *
 * `model` and `thoughtLevel` are **not** emitted: the IR has neither, and a
 * value the source never declared would be invented.
 *
 * @param {import('../ir/types.mjs').AgentIR} agent
 * @param {string} body rewritten body
 * @param {string[]} tools tool tokens, allowlist order
 * @param {{file: string, body: string}[]} scoped the `zeus-*` files, empty for every other agent
 * @returns {string}
 */
export function renderAgentFile(agent, body, tools, scoped) {
  /** @type {{key: string, value: string}[]} */
  const frontmatter = [
    { key: 'name', value: agent.name },
    { key: 'description', value: agent.description },
  ];
  if (tools.length > 0) frontmatter.push({ key: 'tools', value: tools.join(', ') });

  /** @type {string[]} */
  const lines = [serializeFrontmatter(frontmatter).trimEnd(), '', body.trimEnd(), ''];
  if (scoped.length > 0) {
    lines.push(
      '---',
      '',
      '# Zeus-only instructions',
      '',
      'The files below are scoped to Zeus in the source pack (`zeus-*`). They are',
      'appended here rather than to the shared `AGENTS.md`, which every persona',
      'receives.',
      '',
    );
  }
  for (const instruction of scoped) {
    lines.push(`## ${instructionId(instruction.file)}`, '', instruction.body.trimEnd(), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * A command file: the source `description` in frontmatter, the target agent
 * named in the body, and no `agent:` key — that key does not exist here.
 * `argument-hint` is written only when the source declares it; none of the eight
 * source commands does, so none is emitted rather than guessed.
 *
 * @param {import('../ir/types.mjs').CommandIR} command
 * @param {string} body rewritten body
 * @returns {string}
 */
export function renderCommand(command, body) {
  const lead = command.agent
    ? `> **Runs as:** \`${command.agent}\``
    : '> **Runs as:** _no target agent declared_';
  /** @type {{key: string, value: string}[]} */
  const frontmatter = [{ key: 'description', value: command.description }];
  if (command.argumentHint !== null) frontmatter.push({ key: 'argument-hint', value: command.argumentHint });
  const text = trimLeadingBlank(body).trimEnd();
  return `${serializeFrontmatter(frontmatter)}\n${lead}\n\n${text}\n`;
}

/**
 * Build the whole zcode tree in memory.
 *
 * @param {import('../ir/build.mjs').IrBundle} bundle
 * @param {{guard: {core: string, adapter: string}}} options guard asset contents
 * @returns {{files: Map<string, string>, report: ZcodeReport, reportText: string, warnings: string[]}}
 */
export function buildZcode(bundle, options) {
  const guard = options && options.guard;
  if (!guard || typeof guard.core !== 'string' || typeof guard.adapter !== 'string') {
    throw new Error('buildZcode requires { guard: { core, adapter } }: the hook assets are passed in, never read here');
  }

  /** @type {Map<string, string>} */
  const files = new Map();

  const shared = bundle.instructions.filter((instruction) => !instruction.file.startsWith(AGENT_SCOPED_PREFIX));
  const scoped = bundle.instructions.filter((instruction) => instruction.file.startsWith(AGENT_SCOPED_PREFIX));

  /** @type {ZcodeReport} */
  const report = {
    sourceDir: bundle.sourceDir,
    agentsMd: { chars: 0, tokens: 0, shared: [] },
    agents: [],
    commands: [],
    skills: [],
    mcp: { servers: [] },
    rewrites: [],
    mentions: [],
  };

  for (const { id, ir } of bundle.agents) {
    const relPath = `${ZCODE_AGENT_DIR}/${id}.md`;
    const { text, rewrites, mentions } = rewriteBody(ir.body, ir.bodyStartLine, relPath);
    const tools = toolsForCapabilities(ir.capabilities);
    const extra = id === 'zeus' ? scoped : [];
    const content = renderAgentFile(ir, trimLeadingBlank(text), tools, extra);
    files.set(relPath, content);

    report.agents.push({
      id,
      description: ir.description !== '',
      chars: content.length,
      tools,
      zeusInstructions: extra.length,
    });
    report.rewrites.push(...rewrites);
    report.mentions.push(...mentions);
  }

  const agentsMd = renderZcodeAgentsMd(shared);
  files.set(ZCODE_AGENTS_MD, agentsMd);
  report.agentsMd.chars = agentsMd.length;
  report.agentsMd.tokens = estimateTokens(agentsMd.length);
  report.agentsMd.shared = shared.map((instruction) => {
    const chars = `## ${instructionId(instruction.file)}\n\n${instruction.body.trimEnd()}\n`.length;
    return { label: instruction.file, chars, tokens: estimateTokens(chars) };
  });

  for (const { ir: command } of bundle.commands) {
    const relPath = `${ZCODE_COMMAND_DIR}/${command.id}.md`;
    const { text, rewrites, mentions } = rewriteBody(command.body, command.bodyStartLine, relPath);
    files.set(relPath, renderCommand(command, text));
    report.commands.push({ id: command.id, agent: command.agent, argumentHint: command.argumentHint });
    report.rewrites.push(...rewrites);
    report.mentions.push(...mentions);
  }

  for (const { ir: skill, raw, files: refFiles } of bundle.skills) {
    files.set(`${ZCODE_SKILL_DIR}/${skill.id}/SKILL.md`, raw);
    for (const ref of refFiles) {
      files.set(`${ZCODE_SKILL_DIR}/${skill.id}/${ref.relPath}`, ref.content);
    }
    report.skills.push({ id: skill.id, references: skill.references });
  }

  files.set(ZCODE_HOOK_PATH, guard.adapter.endsWith('\n') ? guard.adapter : `${guard.adapter}\n`);
  files.set(ZCODE_CORE_PATH, guard.core.endsWith('\n') ? guard.core : `${guard.core}\n`);

  const includeMcp = bundle.mcp.servers.length > 0;
  files.set(ZCODE_CONFIG_PATH, renderZcodeConfig({ includeMcp }));
  // The installer is not part of the MCP half: the persona files need it too,
  // and a bundle whose agents cannot be installed is not installable at all.
  for (const [relPath, content] of installerFiles(options.installer)) {
    files.set(relPath, content);
  }

  // A config pointing at a venv this bundle cannot create would be a stub
  // pretending to work: without the servers, only the hook block is emitted.
  if (includeMcp) {
    for (const server of bundle.mcp.servers) {
      files.set(`${MCP_BUNDLE_DIR}/servers/${server.file}`, server.content);
      report.mcp.servers.push(server.name);
    }
    for (const support of bundle.mcp.support) {
      files.set(`${MCP_BUNDLE_DIR}/servers/${support.file}`, support.content);
    }
    files.set(`${MCP_BUNDLE_DIR}/requirements.txt`, renderMcpRequirements());
    if (bundle.mcp.routing !== null) {
      files.set(`${MCP_HOME_DIR}/routing.yml`, bundle.mcp.routing);
    }
    // `pantheon-resources` lists agents and skills from YAML frontmatter, so the
    // mirror keeps that shape even though the personas themselves are sections of
    // `AGENTS.md`: the resources describe the catalogue, they do not define a role.
    for (const { id, ir } of bundle.agents) {
      files.set(
        `${MCP_HOME_DIR}/agents/${id}.md`,
        serializeFrontmatter([
          { key: 'name', value: ir.name },
          { key: 'description', value: ir.description },
        ]),
      );
    }
    for (const { ir: skill, raw } of bundle.skills) {
      files.set(`${MCP_HOME_DIR}/skills/${skill.id}/SKILL.md`, raw);
    }
  }

  const reportText = renderZcodeReport(report);
  files.set('PORTABILITY.md', reportText);

  /** @type {string[]} */
  const warnings = [];
  if (!includeMcp) {
    warnings.push(
      'warning: source has no src/mcp/ — .zcode/config.json carries the hooks block only, and no Python servers or venv were emitted',
    );
  }

  return { files, report, reportText, warnings };
}
