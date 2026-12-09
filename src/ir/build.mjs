/**
 * Source tree → normalised IR bundle.
 *
 * This module is the bridge between `src/parse/` and an emitter. An emitter that
 * targets a host with no source-reading role (Cline, Codex) takes this bundle as
 * its only input, so neither the parse layer nor the filesystem leaks into it —
 * including the Python servers an MCP-capable bundle ships, carried here as
 * content rather than read again by the emitter.
 *
 * @module ir/build
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from '../parse/frontmatter.mjs';
import { parseAgentDocument } from '../parse/agent.mjs';
import { readCommands, readInstructions } from '../parse/commands.mjs';
import { readSkills } from '../parse/skills.mjs';
import { MCP_SERVERS, MCP_SUPPORT_FILES } from '../vocab/tables.mjs';

/**
 * @typedef {Object} IrBundle
 * @property {string} sourceDir
 * @property {{id: string, ir: import('./types.mjs').AgentIR, notes: string[], sourceMode: string}[]} agents
 * @property {{ir: import('./types.mjs').CommandIR, notes: string[]}[]} commands
 * @property {{ir: import('./types.mjs').SkillIR, raw: string, files: {relPath: string, content: string}[], notes: string[]}[]} skills
 * @property {{file: string, title: string, description: string, agents: string[], body: string}[]} instructions
 * @property {{servers: {name: string, file: string, content: string}[], support: {file: string, content: string}[], routing: string|null}} mcp
 */

/**
 * Filter an agent id list by a requested selection, preserving source order.
 *
 * An unknown id is a hard error: a typo must not silently emit a smaller bundle.
 *
 * @param {string[]} allIds sorted ids present in the source
 * @param {string[]} [requested]
 * @returns {string[]}
 */
export function selectAgentIds(allIds, requested) {
  if (requested === undefined || requested.length === 0) return allIds.slice();

  const unknown = requested.filter((id) => !allIds.includes(id));
  if (unknown.length > 0) {
    throw new Error(`unknown agent id(s): ${unknown.join(', ')} (known: ${allIds.join(', ')})`);
  }

  const wanted = new Set(requested);
  return allIds.filter((id) => wanted.has(id));
}

/**
 * Read the source checkout into plain IR data. No target formatting happens
 * here.
 *
 * @param {string} sourceDir absolute path to the pantheon-opencode checkout
 * @param {{agents?: string[]}} [options]
 * @returns {IrBundle}
 */
export function buildIr(sourceDir, options = {}) {
  const agentsDir = path.join(sourceDir, 'src', 'agents');
  if (!fs.existsSync(agentsDir)) {
    throw new Error(`source is not a pantheon-opencode checkout: ${agentsDir} missing`);
  }

  const allIds = fs
    .readdirSync(agentsDir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.replace(/\.md$/, ''))
    .sort();

  const agents = selectAgentIds(allIds, options.agents).map((id) => {
    const full = path.join(agentsDir, `${id}.md`);
    const doc = parseDocument(fs.readFileSync(full, 'utf8'), full);
    const { ir, notes } = parseAgentDocument(doc, id);
    const sourceMode = doc.data.mode === undefined || doc.data.mode === null ? 'absent' : String(doc.data.mode);
    return { id, ir, notes, sourceMode };
  });

  return {
    sourceDir,
    agents,
    commands: readCommands(path.join(sourceDir, 'commands')),
    skills: readSkills(path.join(sourceDir, 'src', 'skills')),
    instructions: readInstructions(path.join(sourceDir, 'src', 'instructions')),
    mcp: readMcpSource(sourceDir),
  };
}

/**
 * The Python servers an MCP-capable bundle ships, carried as content.
 *
 * An emitter must not read the source tree, so this read happens once, here. A
 * source without `src/mcp/` (the synthetic edge fixture) yields an empty bundle
 * instead of an error: such a bundle simply ships no server. When the directory
 * exists but a listed file is missing the read fails loudly — a bundle with a
 * half-copied server is worse than no bundle.
 *
 * @param {string} sourceDir absolute path to the pantheon-opencode checkout
 * @returns {import('./build.mjs').IrBundle['mcp']}
 */
function readMcpSource(sourceDir) {
  const mcpDir = path.join(sourceDir, 'src', 'mcp');
  /** @type {import('./build.mjs').IrBundle['mcp']} */
  const bundle = { servers: [], support: [], routing: null };
  if (!fs.existsSync(mcpDir)) return bundle;

  const read = (/** @type {string} */ file) => {
    const full = path.join(mcpDir, file);
    if (!fs.existsSync(full)) {
      throw new Error(`source is missing src/mcp/${file} — MCP bundle cannot be built`);
    }
    return fs.readFileSync(full, 'utf8');
  };

  bundle.servers = MCP_SERVERS.map((server) => ({
    name: server.name,
    file: server.file,
    content: read(server.file),
  }));
  bundle.support = MCP_SUPPORT_FILES.map((file) => ({ file, content: read(file) }));

  const routing = path.join(sourceDir, 'src', 'routing.yml');
  bundle.routing = fs.existsSync(routing) ? fs.readFileSync(routing, 'utf8') : null;
  return bundle;
}

