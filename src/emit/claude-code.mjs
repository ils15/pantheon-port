/**
 * Claude Code emitter: source tree → in-memory file map + portability report.
 *
 * Nothing is written to disk here; `buildClaudeCode` is pure apart from reading
 * the source tree, which keeps `--check` and idempotency trivially testable.
 *
 * @module emit/claude-code
 */

import { instructionsFor, sharedInstructions } from '../ir/instruction-scope.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from '../parse/frontmatter.mjs';
import { parseAgentDocument } from '../parse/agent.mjs';
import { readCommands, readInstructions } from '../parse/commands.mjs';
import { readSkills } from '../parse/skills.mjs';
import { selectAgentIds } from '../ir/build.mjs';
import {
  CAPABILITY_TO_CLAUDE_TOKENS,
  CLAUDE_EFFORT_LEVELS,
  CLAUDE_MCP_RESOURCE_TOOLS,
  CLAUDE_MODEL_PATTERN,
  CLAUDE_TOOL_ALLOWLIST,
  GUARD_DEFAULT_COMMAND,
  GUARD_MATCHER,
  MCP_RESOURCE_SERVERS,
  MCP_SERVERS,
  PLUGIN_TOKEN_TO_CLAUDE_TOKEN,
} from '../vocab/tables.mjs';
import { rewriteBody } from './rewrite.mjs';
import { serializeFrontmatter } from './frontmatter-writer.mjs';
import { renderReport } from './report.mjs';
import { enforcementFor, guardFiles } from './guard.mjs';
import { renderMcpJson } from './mcp-json.mjs';
import { mcpBundleFiles } from './mcp.mjs';
import { installerFiles } from './installer-wrap.mjs';

/**
 * @typedef {Object} AgentReport
 * @property {string} id
 * @property {string} sourceMode
 * @property {string} mode
 * @property {string[]} tools
 * @property {string[]} degradations
 * @property {string[]} omittedTools
 * @property {string[]} unknownKeys
 * @property {import('../ir/types.mjs').VocabHit[]} rewrites
 * @property {import('../ir/types.mjs').VocabHit[]} mentions
 * @property {{status: string, scope: string, dependsOn: string|null}} enforcement
 */

/**
 * @typedef {Object} PortReport
 * @property {string} sourceDir
 * @property {AgentReport[]} agents
 * @property {{id: string, agent: string, unknownKeys: string[], notes: string[], rewrites: import('../ir/types.mjs').VocabHit[], mentions: import('../ir/types.mjs').VocabHit[]}[]} commands
 * @property {{id: string, references: string[]}[]} skills
 * @property {{file: string, title: string}[]} instructions
 */

/**
 * @param {import('../ir/types.mjs').AgentCapabilities} capabilities
 * @returns {string[]} tools in allowlist order
 */
export function toolsForCapabilities(capabilities) {
  const selected = new Set();
  for (const capability of ['fsRead', 'fsWrite', 'execShell', 'netFetch']) {
    if (!capabilities[capability]) continue;
    for (const token of CAPABILITY_TO_CLAUDE_TOKENS[capability]) selected.add(token);
  }
  if (capabilities.delegate.length > 0) {
    for (const token of CAPABILITY_TO_CLAUDE_TOKENS.delegate) selected.add(token);
  }
  for (const pluginToken of capabilities.pluginOnly) {
    const mapped = PLUGIN_TOKEN_TO_CLAUDE_TOKEN[pluginToken];
    if (mapped) selected.add(mapped);
  }
  return CLAUDE_TOOL_ALLOWLIST.filter((token) => selected.has(token));
}

/**
 * MCP tool tokens for an agent's `mcp_tools` map. Only servers the bundle ships
 * are granted: a subagent with a `tools:` allowlist sees no MCP tool it does not
 * list, so without these entries the declared memory tools were unreachable.
 *
 * @param {Record<string, 'all' | string[]>} mcp
 * @returns {{tokens: string[], omitted: string[]}} granted tokens and the servers left out
 */
export function mcpToolsFor(mcp) {
  const shipped = new Set(MCP_SERVERS.map((server) => server.name));
  const tokens = [];
  const omitted = [];
  for (const [server, value] of Object.entries(mcp)) {
    if (!shipped.has(server)) {
      omitted.push(server);
      continue;
    }
    if (MCP_RESOURCE_SERVERS.includes(server)) {
      for (const token of CLAUDE_MCP_RESOURCE_TOOLS) {
        if (!tokens.includes(token)) tokens.push(token);
      }
      continue;
    }
    if (value === 'all') {
      tokens.push(`mcp__${server}__*`);
      continue;
    }
    for (const tool of value) tokens.push(`mcp__${server}__${tool}`);
  }
  return { tokens, omitted };
}

/**
 * The closed gate for a `tools:` token: a built-in tool from the allowlist, an
 * MCP resource tool, or a tool of a server this bundle ships.
 *
 * @param {string} token
 * @returns {boolean}
 */
export function isGrantableToolToken(token) {
  if (CLAUDE_TOOL_ALLOWLIST.includes(token) || CLAUDE_MCP_RESOURCE_TOOLS.includes(token)) return true;
  const match = /^mcp__([a-z0-9-]+)__([a-z_]+|\*)$/.exec(token);
  if (match === null) return false;
  return MCP_SERVERS.some((server) => server.name === match[1]) && !MCP_RESOURCE_SERVERS.includes(match[1]);
}

/**
 * Frontmatter `hooks` block that runs the guard inside one agent only. Claude
 * Code scopes frontmatter hooks to the subagent, so the per-agent rule no longer
 * depends on a project `settings.json` being installed.
 *
 * @param {string} command shell command that runs the guard
 * @returns {string[]} indented YAML lines for `serializeFrontmatter`
 */
export function guardHookBlock(command) {
  return [
    '  PreToolUse:',
    `    - matcher: ${JSON.stringify(GUARD_MATCHER)}`,
    '      hooks:',
    '        - type: command',
    `          command: ${JSON.stringify(command)}`,
  ];
}

/**
 * @param {string} guardPath `--guard-path`, empty for the project-bundle default
 * @returns {string}
 */
export function guardCommandFor(guardPath) {
  if (guardPath === '' || guardPath === undefined) return GUARD_DEFAULT_COMMAND;
  if (guardPath.includes('"')) throw new Error('--guard-path must not contain a double quote');
  return `node "${guardPath}"`;
}

/**
 * @param {string} sourceDir absolute path to the pantheon-opencode checkout
 * @param {{agents?: string[], installer?: string, modelMap?: Record<string, string>, guardPath?: string}} [options]
 *   optional agent-id subset (`--agents`), the installer source the CLI reads once at the boundary
 *   (`installerFiles`), per-agent `model` overrides (`--model-map`) and the guard location for the
 *   per-agent hook (`--guard-path`)
 * @returns {{files: Map<string, string>, report: PortReport}}
 */
export function buildClaudeCode(sourceDir, options = {}) {
  const agentsDir = path.join(sourceDir, 'src', 'agents');
  if (!fs.existsSync(agentsDir)) {
    throw new Error(`source is not a pantheon-opencode checkout: ${agentsDir} missing`);
  }

  /** @type {Map<string, string>} */
  const files = new Map();
  /** @type {PortReport} */
  const report = {
    sourceDir,
    agents: [],
    commands: [],
    skills: [],
    instructions: [],
  };

  const allIds = fs
    .readdirSync(agentsDir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.replace(/\.md$/, ''))
    .sort();

  const modelMap = options.modelMap ?? {};
  for (const [id, model] of Object.entries(modelMap)) {
    if (!allIds.includes(id)) {
      throw new Error(`--model-map names unknown agent ${JSON.stringify(id)} (known: ${allIds.join(', ')})`);
    }
    if (!CLAUDE_MODEL_PATTERN.test(model)) {
      throw new Error(`--model-map: ${JSON.stringify(model)} is not a Claude Code model alias or id`);
    }
  }
  const guardCommand = guardCommandFor(options.guardPath ?? '');
  const shipsMcp = fs.existsSync(path.join(sourceDir, 'src', 'mcp'));

  const instructions = readInstructions(path.join(sourceDir, 'src', 'instructions'));
  const shared = sharedInstructions(instructions);

  for (const id of selectAgentIds(allIds, options.agents)) {
    const full = path.join(agentsDir, `${id}.md`);
    const doc = parseDocument(fs.readFileSync(full, 'utf8'), full);
    const { ir, notes } = parseAgentDocument(doc, id);

    const relPath = `.claude/agents/${id}.md`;
    const { text, rewrites, mentions } = rewriteBody(ir.body, ir.bodyStartLine, relPath);
    const tools = toolsForCapabilities(ir.capabilities);

    const degradations = [...notes];
    const omittedTools = [];
    for (const pluginToken of ir.capabilities.pluginOnly) {
      if (!PLUGIN_TOKEN_TO_CLAUDE_TOKEN[pluginToken]) {
        omittedTools.push(pluginToken);
      }
    }

    const sourceMode = doc.data.mode === undefined || doc.data.mode === null ? 'absent' : String(doc.data.mode);
    if (sourceMode !== ir.mode) {
      degradations.push(
        ir.mode === 'primary'
          ? `mode \`${sourceMode}\` → \`primary\`: this prompt is the session orchestrator (Claude Code has no \`mode\` field)`
          : `mode \`${sourceMode}\` → \`subagent\`: \`.claude/agents/\` entries are always delegated; only a source \`primary\` becomes the session prompt`,
      );
    }
    /** @type {string|null} */
    let effort = null;
    if (ir.reasoningEffort !== undefined) {
      if (CLAUDE_EFFORT_LEVELS.includes(ir.reasoningEffort)) {
        effort = ir.reasoningEffort;
      } else {
        degradations.push(
          `reasoning_effort \`${ir.reasoningEffort}\` is not a Claude Code \`effort\` level (${CLAUDE_EFFORT_LEVELS.join('/')}) — omitted`,
        );
      }
    }
    if (ir.temperature !== undefined) {
      degradations.push(`temperature \`${ir.temperature}\` has no Claude Code equivalent — omitted`);
    }
    if (ir.suggestedModel !== null && modelMap[id] === undefined) {
      degradations.push(
        `suggested_model \`${ir.suggestedModel}\` is an OpenCode model ref — not mapped; pass \`--model-map ${id}=<alias>\` to pin a Claude model`,
      );
    }
    if (ir.skills.length > 0) {
      degradations.push(
        `skills scope (${ir.skills.length} ids) is not expressed — the \`skills:\` field would preload every listed skill in full, so skills stay on demand and visible to every agent`,
      );
    }
    if (shipsMcp) {
      const { tokens: mcpTokens, omitted } = mcpToolsFor(ir.mcp);
      tools.push(...mcpTokens);
      if (omitted.length > 0) {
        degradations.push(`mcp_tools for servers not shipped in this bundle dropped: ${omitted.join(', ')}`);
      }
    } else if (Object.keys(ir.mcp).length > 0) {
      degradations.push('mcp_tools dropped: the source has no `src/mcp/`, so no server is bundled');
    }
    if (ir.unknownKeys.length > 0) {
      degradations.push(`unknown frontmatter keys kept aside: ${ir.unknownKeys.join(', ')}`);
    }

    const enforcement = enforcementFor(id);
    /** @type {({key: string, value: string} | {key: string, block: string[]})[]} */
    const frontmatter = [
      { key: 'name', value: ir.name },
      { key: 'description', value: ir.description },
      { key: 'tools', value: tools.join(', ') },
    ];
    if (modelMap[id] !== undefined) frontmatter.push({ key: 'model', value: modelMap[id] });
    if (effort !== null) frontmatter.push({ key: 'effort', value: effort });
    if (enforcement.binding === 'agent_type') {
      frontmatter.push({ key: 'hooks', block: guardHookBlock(guardCommand) });
    }

    const own = instructionsFor(id, instructions);
    files.set(
      relPath,
      serializeFrontmatter(frontmatter) + (text.startsWith('\n') ? text : `\n${text}`) + renderAgentInstructions(own),
    );

    report.agents.push({
      id,
      sourceMode,
      mode: ir.mode,
      tools,
      degradations,
      omittedTools,
      unknownKeys: ir.unknownKeys,
      rewrites,
      mentions,
      enforcement,
      model: modelMap[id] ?? null,
      scopedInstructions: own.map((instruction) => instruction.file),
      effort,
    });
  }

  for (const { ir: command, notes } of readCommands(path.join(sourceDir, 'commands'))) {
    const relPath = `.claude/commands/${command.id}.md`;
    const { text, rewrites, mentions } = rewriteBody(command.body, command.bodyStartLine, relPath);
    const lead = command.agent
      ? `> **Runs as:** \`${command.agent}\`\n`
      : '> **Runs as:** _no target agent declared_\n';
    files.set(
      relPath,
      serializeFrontmatter([{ key: 'description', value: command.description }]) +
        (text.startsWith('\n') ? `\n${lead}${text}` : `\n${lead}\n${text}`),
    );
    report.commands.push({
      id: command.id,
      agent: command.agent,
      unknownKeys: command.unknownKeys,
      notes: [...notes],
      rewrites: [...rewrites],
      mentions: [...mentions],
    });
  }

  for (const { ir: skill, raw, files: refFiles } of readSkills(path.join(sourceDir, 'src', 'skills'))) {
    files.set(`.claude/skills/${skill.id}/SKILL.md`, raw);
    for (const ref of refFiles) {
      files.set(`.claude/skills/${skill.id}/${ref.relPath}`, ref.content);
    }
    report.skills.push({ id: skill.id, references: skill.references });
  }

  report.instructions = instructions.map(({ file, title, agents }) => ({ file, title, agents }));
  files.set('CLAUDE.md', renderClaudeMd(sourceDir, shared));
  files.set('PANTHEON-SHARED.md', renderSharedInstructions(shared));

  // The MCP bundle is copied from the source tree; a synthetic source without
  // `src/mcp/` simply has no bundle to ship (same rule as missing commands/).
  if (shipsMcp) {
    files.set('.mcp.json', renderMcpJson());
    for (const [relPath, content] of mcpBundleFiles(sourceDir, files)) {
      files.set(relPath, content);
    }
  }

  // One installer for every bundle with resolvable configuration: it resolves
  // `.mcp.json`, builds the venv and is the same file on both platforms. Cline
  // is the exception — its rules are plain files with nothing to resolve.
  for (const [relPath, content] of installerFiles(options.installer)) {
    files.set(relPath, content);
  }

  for (const [relPath, content] of guardFiles()) {
    files.set(relPath, content);
  }

  const reportText = renderReport(report);
  files.set('PORTABILITY.md', reportText);

  return { files, report, reportText };
}

/**
 * The instructions every session may use: the source's shared set (`agents: ["*"]`
 * or no selector). A user-level install imports this file from `~/.claude/CLAUDE.md`;
 * agent-scoped rules, such as Zeus's, stay in their agents so the main session is
 * not turned into an orchestrator that never implements.
 *
 * @param {{file: string, title: string, body: string}[]} instructions shared instructions only
 * @returns {string}
 */
export function renderSharedInstructions(instructions) {
  const parts = [
    '# Pantheon — shared instructions',
    '',
    'Generated by `pantheon-port`. Imported from `~/.claude/CLAUDE.md` by `install/setup.mjs --install-claude-user`;',
    'agent-scoped rules (`agents:` in the source) live in their agents: in Claude Code the main session orchestrates.',
    '',
  ];
  for (const instruction of instructions) {
    parts.push(`## ${instruction.title}`, '', `<!-- source: src/instructions/${instruction.file} -->`, '');
    parts.push(instruction.body.trimEnd(), '');
  }
  return parts.join('\n');
}

/**
 * The instructions scoped to one agent, appended after its prompt.
 *
 * @param {{file: string, title: string, body: string}[]} instructions
 * @returns {string}
 */
function renderAgentInstructions(instructions) {
  if (instructions.length === 0) return '';
  const parts = [
    '',
    '---',
    '',
    '# Agent-scoped instructions',
    '',
    'Scoped to this agent in the source pack (`agents:` in their frontmatter); the shared ones are in `CLAUDE.md`.',
    '',
  ];
  for (const instruction of instructions) {
    parts.push(`## ${instruction.title}`, '', `<!-- source: src/instructions/${instruction.file} -->`, '');
    parts.push(instruction.body.trimEnd(), '');
  }
  return parts.join('\n');
}

/**
 * Concatenate the instruction files in alphabetical order with a heading per
 * file. The instruction frontmatter is metadata for the OpenCode loader, so the
 * body is what carries over.
 *
 * @param {string} sourceDir
 * @param {{file: string, title: string, body: string}[]} instructions
 * @returns {string}
 */
function renderClaudeMd(sourceDir, instructions) {
  const parts = [
    '# Pantheon — Claude Code port',
    '',
    `Generated by \`pantheon-port\` from \`${path.basename(sourceDir)}\`. Do not edit by hand: run the port instead.`,
    '',
    '## What changed',
    '',
    '- Agent definitions live in `.claude/agents/`, commands in `.claude/commands/`, skills in `.claude/skills/`.',
    '- Delegation is `Agent`; shell access is `Bash`; plugin-only tools are dropped (see `PORTABILITY.md`).',
    '- MCP servers are declared in `.mcp.json` and read their state from `mcp-home/`; run `./setup.sh` (or `setup.cmd` on Windows) once to create `mcp/venv` and resolve the bundle path. Installing needs Node 20+.',
    '- Only a source `primary` becomes the session prompt; every `.claude/agents/` entry is delegated.',
    '- This file carries the shared instructions only; an instruction scoped to some agents (`agents:` in the source) is appended to those agents\' prompts.',
    '- Permissions are global and deny-first in `.claude/settings.json`; `.claude/hooks/pantheon-guard.mjs` is per-agent **instrumentation**: it runs from the frontmatter `hooks` of the agents it scopes and decides on `agent_type` (see its README for what is enforced globally, what is instrumented and what is prose).',
    '',
    '---',
    '',
  ];
  for (const instruction of instructions) {
    parts.push(`## ${instruction.title}`, '', `<!-- source: src/instructions/${instruction.file} -->`, '');
    parts.push(instruction.body.trimEnd(), '');
  }
  return parts.join('\n');
}
