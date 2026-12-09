/**
 * S1 — frontmatter parsing and IR normalisation.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parseDocument } from '../src/parse/frontmatter.mjs';
import { parseAgentDocument, normalizeMode, permissionToCapabilities } from '../src/parse/agent.mjs';
import { AGENT_IDS, edgeSourceDir, requireRealSource, sourceDir } from './helpers.mjs';

/**
 * @param {string} dir
 * @param {string} id
 */
function loadAgent(dir, id) {
  const full = path.join(dir, `${id}.md`);
  return parseAgentDocument(parseDocument(fs.readFileSync(full, 'utf8'), full), id);
}

test('all 8 real agents parse into the IR shape', () => {
  requireRealSource();
  const dir = path.join(sourceDir, 'src', 'agents');
  const ids = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .map((file) => file.replace(/\.md$/, ''))
    .sort();

  assert.deepEqual(ids, [...AGENT_IDS].sort());

  for (const id of AGENT_IDS) {
    const { ir } = loadAgent(dir, id);
    assert.equal(ir.id, id, `${id}: id`);
    assert.equal(typeof ir.name, 'string');
    assert.ok(ir.name.length > 0, `${id}: name`);
    assert.equal(typeof ir.description, 'string');
    assert.ok(ir.description.length > 0, `${id}: description`);
    assert.ok(ir.mode === 'primary' || ir.mode === 'subagent', `${id}: mode`);
    assert.equal(typeof ir.body, 'string');
    assert.ok(ir.body.length > 0, `${id}: body`);
    assert.ok(Number.isInteger(ir.bodyStartLine) && ir.bodyStartLine > 1, `${id}: bodyStartLine`);
    assert.ok(Array.isArray(ir.skills), `${id}: skills`);
    assert.equal(typeof ir.mcp, 'object', `${id}: mcp`);
    assert.ok(Array.isArray(ir.capabilities.pluginOnly), `${id}: pluginOnly`);
    assert.ok(Array.isArray(ir.capabilities.delegate), `${id}: delegate`);
    assert.deepEqual(ir.unknownKeys, [], `${id}: no unknown top-level keys`);
  }
});

test('body starts exactly at bodyStartLine', () => {
  requireRealSource();
  const full = path.join(sourceDir, 'src', 'agents', 'zeus.md');
  const raw = fs.readFileSync(full, 'utf8');
  const doc = parseDocument(raw, full);
  const { ir } = parseAgentDocument(doc, 'zeus');
  const line = raw.split('\n')[doc.bodyStartLine - 1];
  assert.equal(doc.body.split('\n')[0], line);
  assert.equal(ir.body, doc.body);
});

test('agent without temperature is accepted (athena)', () => {
  requireRealSource();
  const { ir } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'athena');
  assert.equal(ir.temperature, undefined);
  assert.equal(ir.reasoningEffort, 'medium');

  const { ir: aphrodite } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'aphrodite');
  assert.equal(aphrodite.temperature, 0.3);
});

test('permission map converts to abstract capabilities', () => {
  requireRealSource();
  const { ir } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'aphrodite');
  assert.equal(ir.capabilities.fsRead, true);
  assert.equal(ir.capabilities.fsWrite, true);
  assert.equal(ir.capabilities.execShell, true);
  assert.equal(ir.capabilities.netFetch, true);
  assert.deepEqual(ir.capabilities.delegate, []);

  const { ir: apollo } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'apollo');
  assert.equal(apollo.capabilities.fsWrite, false);
  assert.equal(apollo.capabilities.execShell, false);
  assert.equal(apollo.capabilities.fsRead, true);
});

test('delegation allowlist is extracted from task.<agent>', () => {  requireRealSource();
  const { ir: zeus } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'zeus');
  assert.deepEqual(zeus.capabilities.delegate, ['*']);
  assert.equal(zeus.mode, 'primary');

  for (const id of ['athena', 'hermes']) {
    const { ir } = loadAgent(path.join(sourceDir, 'src', 'agents'), id);
    assert.deepEqual(ir.capabilities.delegate, ['apollo'], `${id}: delegate`);
  }

  const { ir: aphrodite } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'aphrodite');
  assert.deepEqual(aphrodite.capabilities.delegate, []);
});

test('only a source `primary` becomes primary; `all` stays a subagent', () => {
  requireRealSource();
  const dir = path.join(sourceDir, 'src', 'agents');

  const primaries = AGENT_IDS.filter((id) => loadAgent(dir, id).ir.mode === 'primary');
  assert.deepEqual(primaries, ['zeus'], 'exactly one agent is the session prompt');
  assert.equal(loadAgent(dir, 'aphrodite').ir.mode, 'subagent', 'mode: all does not promote');
  assert.equal(loadAgent(dir, 'apollo').ir.mode, 'subagent');

  assert.equal(normalizeMode('primary'), 'primary');
  assert.equal(normalizeMode('all'), 'subagent');
  assert.equal(normalizeMode('subagent'), 'subagent');
  assert.equal(normalizeMode(undefined), 'subagent');
  assert.equal(normalizeMode(null), 'subagent');
});

test('plugin-only permission keys are preserved, never dropped', () => {
  requireRealSource();
  const { ir: aphrodite } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'aphrodite');
  assert.ok(aphrodite.capabilities.pluginOnly.includes('todowrite'));
  assert.ok(aphrodite.capabilities.pluginOnly.includes('todoread'));

  const { ir: zeus } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'zeus');
  assert.ok(zeus.capabilities.pluginOnly.includes('pantheon_jev_decide'));
  assert.ok(zeus.capabilities.pluginOnly.includes('pantheon_skill_search'));
  assert.ok(zeus.capabilities.pluginOnly.includes('pantheon_deepwork'));
});

test('mcp_tools accepts "all" and explicit lists', () => {
  requireRealSource();
  const { ir } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'aphrodite');
  assert.equal(ir.mcp['pantheon-resources'], 'all');
  assert.deepEqual(ir.mcp['pantheon-memory'], ['memory_search']);
  assert.deepEqual(ir.mcp['pantheon-code-mode'], ['execute_code_script']);
});

test('skills list is read per agent (zeus declares 18)', () => {
  requireRealSource();
  const { ir } = loadAgent(path.join(sourceDir, 'src', 'agents'), 'zeus');
  assert.equal(ir.skills.length, 18);
});

test('absent optional keys are tolerated (edge-a)', () => {
  const { ir, notes } = loadAgent(path.join(edgeSourceDir, 'src', 'agents'), 'edge-a');
  assert.equal(ir.mode, 'subagent');
  assert.equal(ir.temperature, undefined);
  assert.equal(ir.reasoningEffort, undefined);
  assert.deepEqual(ir.skills, []);
  assert.deepEqual(ir.mcp, {});
  assert.deepEqual(ir.unknownKeys, []);
  assert.equal(ir.capabilities.fsRead, false);
  assert.equal(ir.capabilities.fsWrite, false);
  assert.equal(ir.capabilities.execShell, false);
  assert.equal(ir.capabilities.netFetch, false);
  assert.ok(notes.some((note) => note.includes('no `permission` map')));
});

test('unknown permission keys land in pluginOnly (edge-b)', () => {
  const { ir } = loadAgent(path.join(edgeSourceDir, 'src', 'agents'), 'edge-b');
  assert.ok(ir.capabilities.pluginOnly.includes('mystery_tool'));
  assert.ok(ir.capabilities.pluginOnly.includes('another_mystery'));
  assert.deepEqual(ir.capabilities.delegate, ['apollo']);
  assert.equal(ir.mode, 'subagent', '`mode: all` does not promote an agent to primary');
  assert.equal(ir.temperature, 0.5);
  assert.equal(ir.mcp['pantheon-resources'], 'all');
  assert.deepEqual(ir.mcp['pantheon-memory'], ['memory_search', 'memory_recall']);
});

test('unknown top-level keys surface through unknownKeys', () => {
  const doc = parseDocument(
    ['---', 'name: probe', 'description: probe', 'model: gpt-x', 'tools: [read]', '---', 'body', ''].join('\n'),
    'probe.md',
  );
  const { ir } = parseAgentDocument(doc, 'probe');
  assert.deepEqual(ir.unknownKeys, ['model', 'tools']);
});

test('unknown mode value fails loudly', () => {
  const doc = parseDocument(['---', 'name: probe', 'mode: superuser', '---', ''].join('\n'), 'probe.md');
  assert.throws(() => parseAgentDocument(doc, 'probe'), /unknown mode "superuser"/);
});

test('permission value `null` denies without throwing', () => {
  const { capabilities } = permissionToCapabilities({ read: null, edit: undefined });
  assert.equal(capabilities.fsRead, false);
  assert.equal(capabilities.fsWrite, false);
});

test('pattern-map permissions grant the capability and are flagged', () => {
  const { capabilities, notes } = permissionToCapabilities({ bash: { 'git *': 'allow', 'rm *': 'deny' } });
  assert.equal(capabilities.execShell, true);
  assert.ok(notes.some((note) => note.includes('pattern map')));
});
