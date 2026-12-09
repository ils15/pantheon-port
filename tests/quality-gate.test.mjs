/**
 * Quality gate: generated agent frontmatter must be free of source-dialect
 * tokens, and every `tools:` token must come from the closed allowlist.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildClaudeCode, isGrantableToolToken } from '../src/emit/claude-code.mjs';
import { CLAUDE_TOOL_ALLOWLIST, FORBIDDEN_TOKENS } from '../src/vocab/tables.mjs';
import { requireRealSource, sourceDir } from './helpers.mjs';

/**
 * @param {string} content
 * @returns {{frontmatter: string, tools: string[]}}
 */
function inspectAgentFile(content) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
  assert.ok(match, 'agent file must start with a frontmatter block');
  const frontmatter = match[1];
  const toolsLine = /^tools:(.*)$/m.exec(frontmatter);
  assert.ok(toolsLine, 'frontmatter must declare tools');
  const tools = toolsLine[1]
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token !== '');
  return { frontmatter, tools };
}

test('generated frontmatter and tools lists contain no forbidden token', () => {
  requireRealSource();
  const { files } = buildClaudeCode(sourceDir);
  const agentPaths = [...files.keys()].filter((relPath) => relPath.startsWith('.claude/agents/'));
  assert.equal(agentPaths.length, 8);

  for (const relPath of agentPaths) {
    const content = /** @type {string} */ (files.get(relPath));
    const { frontmatter, tools } = inspectAgentFile(content);

    for (const token of FORBIDDEN_TOKENS) {
      assert.ok(
        !frontmatter.includes(token),
        `${relPath}: forbidden token ${JSON.stringify(token)} leaked into frontmatter`,
      );
      assert.ok(
        !tools.some((tool) => tool.includes(token)),
        `${relPath}: forbidden token ${JSON.stringify(token)} leaked into the tools list`,
      );
    }

    for (const tool of tools) {
      assert.ok(
        isGrantableToolToken(tool),
        `${relPath}: ${JSON.stringify(tool)} is not in the closed tool allowlist`,
      );
    }

    assert.doesNotMatch(frontmatter, /^(permission|mcp_tools|skills|model|temperature):/m, `${relPath}: source-only key emitted`);
  }
});

test('gate detects a leak (guard against a vacuous test)', () => {
  const leaked = '---\nname: probe\ndescription: "uses todowrite"\ntools: Read, pantheon_jev_decide\n---\n\nbody\n';
  const { frontmatter, tools } = inspectAgentFile(leaked);
  assert.ok(FORBIDDEN_TOKENS.some((token) => frontmatter.includes(token)));
  assert.ok(tools.some((tool) => !CLAUDE_TOOL_ALLOWLIST.includes(tool)));
});

test('generated names are stable ids and descriptions are non-empty', () => {
  requireRealSource();
  const { files } = buildClaudeCode(sourceDir);
  for (const [relPath, content] of files) {
    if (!relPath.startsWith('.claude/agents/')) continue;
    const name = /^name: (.+)$/m.exec(content);
    assert.ok(name, `${relPath}: name missing`);
    const expected = relPath.replace('.claude/agents/', '').replace('.md', '');
    assert.equal(name[1].trim().replace(/^"|"$/g, ''), expected);
    const description = /^description: (.+)$/m.exec(content);
    assert.ok(description && description[1].trim().length > 2, `${relPath}: description missing`);
  }
});
