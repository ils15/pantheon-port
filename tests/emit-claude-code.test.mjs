/**
 * S2 — Claude Code emitter.
 */

import { scopedInstructions, sharedInstructions } from '../src/ir/instruction-scope.mjs';
import { readInstructions } from '../src/parse/commands.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildClaudeCode, isGrantableToolToken, toolsForCapabilities } from '../src/emit/claude-code.mjs';
import { CLAUDE_TOOL_ALLOWLIST } from '../src/vocab/tables.mjs';
import { parseDocument } from '../src/parse/frontmatter.mjs';
import { AGENT_IDS, edgeSourceDir, requireRealSource, sourceDir } from './helpers.mjs';

/** @type {{files: Map<string, string>, report: any, reportText: string}} */
let built;

function real() {
  if (!built) {
    requireRealSource();
    built = buildClaudeCode(sourceDir);
  }
  return built;
}

/**
 * @param {string} relPath
 * @returns {import('../src/parse/frontmatter.mjs').FrontmatterDocument}
 */
function readGenerated(relPath, from = real()) {
  const content = from.files.get(relPath);
  assert.ok(content !== undefined, `missing generated file ${relPath}`);
  return parseDocument(content, relPath);
}

test('emits one agent file per agent with a closed tools CSV', () => {
  const { files } = real();
  const agentPaths = [...files.keys()].filter((relPath) => relPath.startsWith('.claude/agents/'));
  assert.equal(agentPaths.length, 8);
  assert.deepEqual(
    agentPaths.map((relPath) => path.basename(relPath, '.md')).sort(),
    [...AGENT_IDS].sort(),
  );

  for (const relPath of agentPaths) {
    const doc = readGenerated(relPath);
    const keys = Object.keys(doc.data);
    assert.deepEqual(keys.slice(0, 3), ['name', 'description', 'tools'], `${relPath}: key order`);
    const optional = ['model', 'effort', 'hooks'];
    const rest = keys.slice(3);
    assert.deepEqual(rest, optional.filter((key) => rest.includes(key)), `${relPath}: optional keys in documented order`);
    const tokens = String(doc.data.tools)
      .split(',')
      .map((token) => token.trim())
      .filter((token) => token !== '');
    for (const token of tokens) {
      assert.ok(isGrantableToolToken(token), `${relPath}: token ${token} is outside the allowlist`);
    }
    assert.equal(new Set(tokens).size, tokens.length, `${relPath}: duplicate tool token`);
  }
});

test('tools derive from capabilities, not from the source tool names', () => {
  const { files } = real();
  const apollo = readGenerated('.claude/agents/apollo.md');
  const apolloTools = String(apollo.data.tools).split(', ');
  assert.deepEqual(
    apolloTools.filter((tool) => CLAUDE_TOOL_ALLOWLIST.includes(tool)),
    ['Read', 'Grep', 'Glob', 'WebFetch'],
  );
  assert.deepEqual(
    apolloTools.filter((tool) => !CLAUDE_TOOL_ALLOWLIST.includes(tool)),
    [
      'ListMcpResourcesTool',
      'ReadMcpResourceTool',
      'mcp__pantheon-memory__memory_search',
      'mcp__pantheon-memory__code_query',
      'mcp__pantheon-memory__code_neighbors',
    ],
  );

  const zeus = readGenerated('.claude/agents/zeus.md');
  assert.match(zeus.data.tools, /^Agent, Read/);
  assert.match(zeus.data.tools, /AskUserQuestion/);
  assert.doesNotMatch(zeus.data.tools, /Bash|Write|Edit/);

  assert.deepEqual(
    toolsForCapabilities({
      fsRead: false,
      fsWrite: false,
      execShell: false,
      netFetch: false,
      delegate: [],
      pluginOnly: [],
    }),
    [],
  );
});

test('every agent keeps its body, minus the table rewrites', () => {
  const { files, report } = real();
  const rewritten = new Set(report.agents.filter((agent) => agent.rewrites.length > 0).map((agent) => agent.id));

  for (const id of AGENT_IDS) {
    const expected = parseDocument(
      fs.readFileSync(path.join(sourceDir, 'src', 'agents', `${id}.md`), 'utf8'),
      id,
    );
    const emitted = /** @type {string} */ (files.get(`.claude/agents/${id}.md`));
    const afterFrontmatter = emitted.slice(emitted.indexOf('\n---\n') + 5);
    const cut = afterFrontmatter.indexOf('\n---\n\n# Agent-scoped instructions\n');
    const body = cut >= 0 ? afterFrontmatter.slice(0, cut) : afterFrontmatter;

    if (!rewritten.has(id)) {
      assert.equal(body, expected.body, `${id}: body preserved verbatim`);
      continue;
    }

    // Only the closed rewrite table may touch the body.
    assert.equal(
      body.replace(/`Task\(/g, '`task(').replace(/`Task`/g, '`task`').replace(/`Bash`/g, '`execute`'),
      expected.body,
      `${id}: only table rewrites changed the body`,
    );
  }
});

test('skills are copied verbatim, references included', () => {
  const { files, report } = real();
  assert.equal(report.skills.length, 26);

  const skillFiles = [...files.keys()].filter((relPath) => relPath.startsWith('.claude/skills/'));
  const skillDocs = skillFiles.filter((relPath) => relPath.endsWith('/SKILL.md'));
  assert.equal(skillDocs.length, 26);

  const tdd = '.claude/skills/tdd-with-agents/SKILL.md';
  assert.equal(
    files.get(tdd),
    fs.readFileSync(path.join(sourceDir, 'src/skills/tdd-with-agents/SKILL.md'), 'utf8'),
  );

  const sourceRefs = [];
  for (const skill of report.skills) {
    for (const ref of skill.references) {
      sourceRefs.push(`.claude/skills/${skill.id}/references/${ref}`);
    }
  }
  const generatedRefs = skillFiles.filter((relPath) => relPath.includes('/references/'));
  assert.deepEqual(generatedRefs.sort(), sourceRefs.sort());
  assert.ok(generatedRefs.length > 0);
  assert.ok(files.has('.claude/skills/tdd-with-agents/references/testing-by-layer.md'));
});

test('commands drop the agent key and restate it in the body', () => {
  const { files, report } = real();
  assert.equal(report.commands.length, 8);

  const doc = readGenerated('.claude/commands/pantheon-audit.md');
  assert.deepEqual(Object.keys(doc.data), ['description']);
  assert.match(doc.body, /^>\s\*\*Runs as:\*\* `zeus`/m);
  assert.match(doc.body, /# \/pantheon-audit/);

  const focus = readGenerated('.claude/commands/pantheon-focus.md');
  assert.match(focus.body, /`zeus`/);
  assert.ok(!focus.body.includes('agent: zeus'));
});

test('CLAUDE.md carries the shared instructions; each agent carries its scoped ones', () => {
  const { files } = real();
  const claudeMd = files.get('CLAUDE.md');
  assert.equal(typeof claudeMd, 'string');

  const instructions = readInstructions(path.join(sourceDir, 'src', 'instructions'));
  const headings = [...claudeMd.matchAll(/<!-- source: src\/instructions\/(.+?) -->/g)].map((m) => m[1]);
  assert.deepEqual(headings, sharedInstructions(instructions).map((instruction) => instruction.file));
  assert.equal(headings.length, 5);
  assert.deepEqual(headings, [...headings].sort());

  for (const id of AGENT_IDS) {
    const agent = files.get(`.claude/agents/${id}.md`);
    for (const instruction of scopedInstructions(instructions)) {
      assert.equal(
        agent.includes(`<!-- source: src/instructions/${instruction.file} -->`),
        instruction.agents.includes(id),
        `${id} / ${instruction.file}`,
      );
    }
  }
});

test('.mcp.json declares the two bundled servers as a resolved-later template', () => {
  const { files } = real();
  const json = JSON.parse(/** @type {string} */ (files.get('.mcp.json')));
  assert.deepEqual(Object.keys(json.mcpServers).sort(), ['pantheon-memory', 'pantheon-resources']);

  for (const [name, server] of Object.entries(/** @type {Record<string, any>} */ (json.mcpServers))) {
    assert.deepEqual(Object.keys(server), ['command', 'args', 'env'], `${name}: key set`);
    assert.equal(server.type, undefined, `${name}: stdio transport is inferred, no type key`);
    assert.equal(server.cwd, undefined, `${name}: both servers resolve from the environment`);
    assert.equal(server.command, '${PANTHEON_BUNDLE_ROOT}/mcp/venv/bin/python3', `${name}: command`);
    assert.match(server.args[0], /^\$\{PANTHEON_BUNDLE_ROOT\}\/mcp\/servers\/[a-z_]+\.py$/, `${name}: args`);
    assert.deepEqual(server.env, {
      PANTHEON_HOME: '${PANTHEON_BUNDLE_ROOT}/mcp-home',
      PANTHEON_PROJECT: '${PANTHEON_BUNDLE_ROOT}',
    });
  }
});

test('PORTABILITY.md reports degradations, rewrites and untokenised capabilities', () => {
  const { reportText } = real();
  assert.match(reportText, /## a\) Degraded features, by agent/);
  assert.match(reportText, /## b\) Vocabulary rewritten in bodies/);
  assert.match(reportText, /## c\) Capabilities with no target token/);
  assert.doesNotMatch(reportText, /reasoning_effort `medium` has no Claude Code equivalent/, 'effort is emitted now');
  assert.match(reportText, /would preload every listed skill in full/);
  assert.match(reportText, /temperature `0\.3`/);
  assert.match(reportText, /todowrite/);
  assert.match(reportText, /## e\) MCP servers/);
  assert.match(reportText, /PANTHEON_BUNDLE_ROOT/);
  assert.doesNotMatch(reportText, /\d{4}-\d{2}-\d{2}T\d{2}:/, 'no timestamps: idempotency');
});

test('vocabulary rewrite fires on tool syntax only', () => {
  const edge = buildClaudeCode(edgeSourceDir);
  const zeus = real().files.get('.claude/agents/zeus.md');
  assert.ok(zeus.includes('Task(..., background: true)'), 'delegation call rewritten');
  assert.ok(zeus.includes('`todowrite`'), 'prose tool mention preserved');

  const edgeDoc = readGenerated('.claude/agents/edge-b.md', edge);
  assert.match(edgeDoc.body, /`Task\(\.\.\.\)`/);
  assert.match(edgeDoc.body, /`Bash`/, '`execute` code span rewritten to Bash');
  assert.doesNotMatch(edgeDoc.body, /`task\(/);
  assert.doesNotMatch(edgeDoc.body, /`execute`/);
});

test('edge fixture: unknown permissions never reach the tools CSV', () => {
  const edge = buildClaudeCode(edgeSourceDir);
  const doc = readGenerated('.claude/agents/edge-b.md', edge);
  assert.deepEqual(Object.keys(doc.data).slice(0, 3), ['name', 'description', 'tools']);
  const tokens = String(doc.data.tools).split(', ').filter(Boolean);
  assert.deepEqual(tokens, ['Agent', 'Read', 'Grep', 'Glob', 'Bash']);
  assert.ok(!String(doc.data.tools).includes('mystery'));

  const report = edge.reportText;
  assert.match(report, /mystery_tool/);
  assert.match(report, /another_mystery/);
  assert.match(report, /pattern map/);
});

test('edge fixture: agent without permission map yields an empty tools list', () => {
  const edge = buildClaudeCode(edgeSourceDir);
  const doc = readGenerated('.claude/agents/edge-a.md', edge);
  assert.equal(doc.data.tools, '');
});
