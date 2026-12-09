/**
 * v0.2 — Claude Code subagent fields: `effort`, `model` (opt-in), per-agent
 * guard `hooks`, and MCP tool tokens in the `tools:` allowlist.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildClaudeCode,
  guardCommandFor,
  guardHookBlock,
  isGrantableToolToken,
  mcpToolsFor,
} from '../src/emit/claude-code.mjs';
import { parseArgs, splitModelMap } from '../src/cli.mjs';
import { serializeFrontmatter } from '../src/emit/frontmatter-writer.mjs';
import { GUARD_DEFAULT_COMMAND, GUARD_MATCHER } from '../src/vocab/tables.mjs';
import { requireRealSource, sourceDir } from './helpers.mjs';

/** @param {string} content */
function frontmatterOf(content) {
  const end = content.indexOf('\n---\n', 4);
  return content.slice(4, end);
}

test('effort mirrors the source reasoning_effort on every agent', () => {
  requireRealSource();
  const { files } = buildClaudeCode(sourceDir);
  assert.match(frontmatterOf(files.get('.claude/agents/apollo.md')), /^effort: low$/m);
  assert.match(frontmatterOf(files.get('.claude/agents/iris.md')), /^effort: low$/m);
  assert.match(frontmatterOf(files.get('.claude/agents/hermes.md')), /^effort: medium$/m);
});

test('model is opt-in: absent by default, written from --model-map', () => {
  requireRealSource();
  const plain = buildClaudeCode(sourceDir);
  for (const [relPath, content] of plain.files) {
    if (relPath.startsWith('.claude/agents/')) assert.doesNotMatch(frontmatterOf(content), /^model:/m, relPath);
  }
  const mapped = buildClaudeCode(sourceDir, { modelMap: { apollo: 'haiku', iris: 'claude-haiku-5-5' } });
  assert.match(frontmatterOf(mapped.files.get('.claude/agents/apollo.md')), /^model: haiku$/m);
  assert.match(frontmatterOf(mapped.files.get('.claude/agents/iris.md')), /^model: claude-haiku-5-5$/m);
  assert.doesNotMatch(frontmatterOf(mapped.files.get('.claude/agents/hermes.md')), /^model:/m);
  assert.deepEqual(
    mapped.report.agents.filter((agent) => agent.model !== null).map((agent) => agent.id),
    ['apollo', 'iris'],
  );
});

test('--model-map rejects unknown agents and non-model values', () => {
  requireRealSource();
  assert.throws(() => buildClaudeCode(sourceDir, { modelMap: { talos: 'haiku' } }), /unknown agent "talos"/);
  assert.throws(() => buildClaudeCode(sourceDir, { modelMap: { apollo: 'gpt-4o' } }), /not a Claude Code model/);
  assert.deepEqual(splitModelMap('apollo=haiku, iris = sonnet'), { apollo: 'haiku', iris: 'sonnet' });
  assert.throws(() => splitModelMap('apollo'), /id=model pairs/);
  assert.throws(() => splitModelMap('apollo=haiku,apollo=opus'), /twice/);
  assert.throws(
    () => parseArgs(['--source', 'x', '--target', 'codex', '--model-map', 'apollo=haiku']),
    /--target claude only/,
  );
});

test('the guard runs as a frontmatter hook on the instrumented agents only', () => {
  requireRealSource();
  const { files } = buildClaudeCode(sourceDir);
  const hooked = [];
  for (const [relPath, content] of files) {
    if (!relPath.startsWith('.claude/agents/')) continue;
    if (/^hooks:$/m.test(frontmatterOf(content))) hooked.push(relPath.replace(/^.*\/(.+)\.md$/, '$1'));
  }
  assert.deepEqual(hooked.sort(), ['apollo', 'iris']);
  const apollo = frontmatterOf(files.get('.claude/agents/apollo.md'));
  assert.ok(apollo.includes(guardHookBlock(GUARD_DEFAULT_COMMAND).join('\n')));
  assert.ok(apollo.includes(`matcher: ${JSON.stringify(GUARD_MATCHER)}`));
});

test('--guard-path points the hook at a user-level guard', () => {
  requireRealSource();
  const { files } = buildClaudeCode(sourceDir, { guardPath: '/home/u/.claude/hooks/pantheon-guard.mjs' });
  assert.ok(files.get('.claude/agents/iris.md').includes('command: "node \\"/home/u/.claude/hooks/pantheon-guard.mjs\\""'));
  assert.equal(guardCommandFor(''), GUARD_DEFAULT_COMMAND);
  assert.throws(() => guardCommandFor('/tmp/a"b'), /double quote/);
});

test('MCP tokens cover shipped servers only; resources become resource tools', () => {
  const { tokens, omitted } = mcpToolsFor({
    'pantheon-resources': 'all',
    'pantheon-memory': ['memory_search', 'code_query'],
    'pantheon-code-mode': ['execute_code_script'],
    'pantheon-vision': ['vision_describe'],
  });
  assert.deepEqual(tokens, [
    'ListMcpResourcesTool',
    'ReadMcpResourceTool',
    'mcp__pantheon-memory__memory_search',
    'mcp__pantheon-memory__code_query',
  ]);
  assert.deepEqual(omitted, ['pantheon-code-mode', 'pantheon-vision']);
  assert.deepEqual(mcpToolsFor({ 'pantheon-memory': 'all' }).tokens, ['mcp__pantheon-memory__*']);

  assert.ok(isGrantableToolToken('mcp__pantheon-memory__memory_store'));
  assert.ok(!isGrantableToolToken('mcp__pantheon-code-mode__execute_code_script'), 'excluded server');
  assert.ok(!isGrantableToolToken('mcp__pantheon-resources__anything'), 'resources server has no tools');
  assert.ok(!isGrantableToolToken('mcp__github__create_issue'), 'servers outside the bundle');
});

test('the frontmatter writer accepts indented blocks and rejects malformed ones', () => {
  const text = serializeFrontmatter([
    { key: 'name', value: 'x' },
    { key: 'hooks', block: ['  PreToolUse:', '    - matcher: "Bash"'] },
  ]);
  assert.equal(text, '---\nname: x\nhooks:\n  PreToolUse:\n    - matcher: "Bash"\n---\n');
  assert.throws(() => serializeFrontmatter([{ key: 'hooks', block: [] }]), /non-empty and indented/);
  assert.throws(() => serializeFrontmatter([{ key: 'hooks', block: ['PreToolUse:'] }]), /non-empty and indented/);
});
