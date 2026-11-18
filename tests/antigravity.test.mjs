/**
 * S12 — Antigravity emitter: a frontmatter-free `AGENTS.md`, one flat
 * `model_decision` rule per agent, the 14 custom agents whose `tools[]`/`skills[]`
 * are declared but unverified, the 25 skills, the MCP and hook configs, the
 * global guard adapter, the bootstrap and the IR-only architectural boundary.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import yaml from 'js-yaml';
import { run } from '../src/cli.mjs';
import { readAntigravityGuardAssets } from '../src/emit/antigravity-assets.mjs';
import {
  assertFileFits,
  buildAntigravity,
  renderAgentsMd,
  renderRuleFile,
  validateRuleFrontmatter,
} from '../src/emit/antigravity.mjs';
import {
  agentRolesFor,
  assertAgentFrontmatterKeys,
  buildToolList,
  declaredMcpServers,
  executionPolicyFor,
  skillPathsFor,
} from '../src/emit/antigravity-agents.mjs';
import {
  validateAntigravityHooks,
  validateAntigravityMcpConfig,
} from '../src/emit/antigravity-validate.mjs';
import { readInstallerAsset } from '../src/emit/installer-assets.mjs';
import { INSTALLER_PATH, SETUP_CMD_PATH, SETUP_SH_PATH } from '../src/emit/installer-wrap.mjs';
import { rewriteBody } from '../src/emit/rewrite.mjs';
import { instructionId } from '../src/emit/instruction-id.mjs';
import { buildIr } from '../src/ir/build.mjs';
import { parseDocument } from '../src/parse/frontmatter.mjs';
import {
  ANTIGRAVITY_AGENTS_MD,
  ANTIGRAVITY_AGENT_DIR,
  ANTIGRAVITY_AGENT_FRONTMATTER_KEYS,
  ANTIGRAVITY_ALWAYS_ON_TOKEN_BUDGET,
  ANTIGRAVITY_HOOKS_PATH,
  ANTIGRAVITY_HOOK_MATCHER,
  ANTIGRAVITY_HOOK_PATH,
  ANTIGRAVITY_MCP_CONFIG_PATH,
  ANTIGRAVITY_README_PATH,
  ANTIGRAVITY_RULE_DIR,
  ANTIGRAVITY_RULE_MAX_BYTES,
  ANTIGRAVITY_RULE_TRIGGERS,
  ANTIGRAVITY_SKILL_DIR,
  ANTIGRAVITY_TOOL_ALLOWLIST,
  ENFORCEMENT_STATUSES,
  MCP_SERVERS,
} from '../src/vocab/tables.mjs';
import {
  AGENT_IDS,
  edgeSourceDir,
  inspectEmitterGraph,
  repoRoot,
  requireRealSource,
  sourceDir,
  tempDir,
} from './helpers.mjs';

/** @type {import('../src/ir/build.mjs').IrBundle | null} */
let bundle = null;
/** @type {ReturnType<typeof buildAntigravity> | null} */
let built = null;

/** Minimal guard pair for bundles built without touching the filesystem. */
const SYNTHETIC_GUARD = { core: '#!/usr/bin/env node\n', adapter: '#!/usr/bin/env node\n' };

function real() {
  if (built === null || bundle === null) {
    requireRealSource();
    bundle = buildIr(sourceDir);
    built = buildAntigravity(bundle, { guard: readAntigravityGuardAssets(), installer: readInstallerAsset() });
  }
  return built;
}

/** @param {string} relPath */
function artifact(relPath) {
  const content = real().files.get(relPath);
  assert.ok(content !== undefined, `missing generated file ${relPath}`);
  return content;
}

/** @param {string} text */
function bytes(text) {
  return Buffer.byteLength(text, 'utf8');
}

/** @param {string} relPath @param {string} content */
function parseAgentFrontmatter(relPath, content) {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(content);
  assert.ok(match, `${relPath}: agent file must start with frontmatter`);
  return /** @type {Record<string, any>} */ (yaml.load(/** @type {string} */ (match[1])));
}

/**
 * Minimal IR bundle, so the failure paths can be exercised without a source
 * checkout and without touching the filesystem.
 *
 * @param {{agents?: any[], instructions?: any[], mcp?: any}} [overrides]
 */
function syntheticBundle(overrides = {}) {
  const agent = {
    id: 'zeus',
    ir: {
      id: 'zeus',
      name: 'zeus',
      description: 'Central orchestrator — routes to specialists.',
      mode: 'primary',
      capabilities: { fsRead: true, fsWrite: false, execShell: false, netFetch: false, delegate: ['*'], pluginOnly: [] },
      skills: [],
      mcp: {},
      body: '\nBody line for the orchestrator.\n',
      bodyStartLine: 3,
      unknownKeys: [],
    },
    notes: [],
    sourceMode: 'primary',
  };
  return {
    sourceDir: '/synthetic',
    agents: [agent],
    commands: [],
    skills: [],
    instructions: [],
    mcp: { servers: [], support: [], routing: null },
    ...overrides,
  };
}

/** @param {any} ir @param {string} [description] */
function syntheticAgent(ir, description) {
  return { ...ir, description };
}

test('AGENTS.md carries the six shared instructions, no frontmatter and no persona', () => {
  const { files, report } = real();
  const agentsMd = artifact(ANTIGRAVITY_AGENTS_MD);

  const doc = parseDocument(agentsMd, ANTIGRAVITY_AGENTS_MD);
  assert.equal(doc.hasFrontmatter, false, 'AGENTS.md carries no frontmatter');
  assert.ok(!agentsMd.startsWith('---'), 'no YAML fence');

  const shared = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).instructions.filter(
    (instruction) => !instruction.file.startsWith('zeus-'),
  );
  assert.equal(shared.length, 6);
  const expected = shared
    .map((instruction) => `## ${instructionId(instruction.file)}\n\n${instruction.body.trimEnd()}\n`)
    .join('\n');
  assert.equal(agentsMd, expected, 'the six blocks, in reader order, and nothing else');
  assert.equal(renderAgentsMd(shared), agentsMd, 'the renderer is the one the build uses');
  assert.equal(report.agentsMd.shared.length, 6);

  for (const instruction of shared) {
    assert.ok(agentsMd.includes(instruction.body.trimEnd()), `${instruction.file}: body is preserved`);
  }
  for (const agent of AGENT_IDS) {
    assert.ok(!new RegExp(`^## .*\\b${agent}\\b`, 'm').test(agentsMd), `${agent}: no persona section in AGENTS.md`);
  }
  assert.ok(bytes(agentsMd) <= ANTIGRAVITY_RULE_MAX_BYTES, 'AGENTS.md fits the per-file limit');
  assert.ok(agentsMd.endsWith('\n'));
  assert.ok(files.has(`${ANTIGRAVITY_AGENT_DIR}/zeus.md`), 'the persona lives in its own file, not in AGENTS.md');
});

test('one flat model_decision rule per agent, description taken from the IR', () => {
  const { report } = real();
  const agentFiles = [...real().files.keys()].filter((relPath) => /^\.agents\/rules\/agent-zeus(-[^/]+)?\.md$/.test(relPath));

  for (const { id, ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const relPath = `${ANTIGRAVITY_RULE_DIR}/agent-${id}.md`;
    const content = artifact(relPath);
    const doc = parseDocument(content, relPath);

    assert.equal(doc.hasFrontmatter, true, `${id}: rules need frontmatter`);
    assert.equal(doc.data.trigger, 'model_decision', `${id}: trigger`);
    assert.equal(doc.data.description, ir.description, `${id}: description comes from the IR, verbatim`);
    assert.deepEqual(Object.keys(doc.data), ['trigger', 'description'], `${id}: no invented key`);
  }

  const agentRules = report.rules.filter((rule) => !rule.zeusScoped);
  assert.equal(agentRules.length, 14);
  assert.deepEqual(agentRules.map((rule) => rule.label).sort(), [...AGENT_IDS].sort());
  assert.ok(agentFiles.includes(`${ANTIGRAVITY_RULE_DIR}/agent-zeus.md`));
  assert.equal(report.rules.length, 19);
});

test('rule and agent bodies are the source body after the shared rewrite table', () => {
  for (const { id, ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const rulePath = `${ANTIGRAVITY_RULE_DIR}/agent-${id}.md`;
    const agentPath = `${ANTIGRAVITY_AGENT_DIR}/${id}.md`;
    const expected = rewriteBody(ir.body, ir.bodyStartLine, rulePath).text.replace(/^\n+/, '').trimEnd();
    const ruleBody = parseDocument(artifact(rulePath), rulePath).body.replace(/^\n+/, '').trimEnd();
    assert.equal(ruleBody, expected, `${id}: only the rewrite table changed the rule body`);

    const agentRaw = artifact(agentPath);
    const agentBody = agentRaw.slice(agentRaw.indexOf('\n---\n') + 5).replace(/^\n+/, '').trimEnd();
    const expectedAgent = rewriteBody(ir.body, ir.bodyStartLine, agentPath).text.replace(/^\n+/, '').trimEnd();
    assert.equal(agentBody, expectedAgent, `${id}: only the rewrite table changed the agent body`);
    assert.ok(ruleBody.length > 100, `${id}: body is present`);
  }
});

test('the zeus-* instructions travel as their own rules, never inside Zeus', () => {
  const { files, report } = real();
  const zeusRule = artifact(`${ANTIGRAVITY_RULE_DIR}/agent-zeus.md`);
  const zeusAgent = artifact(`${ANTIGRAVITY_AGENT_DIR}/zeus.md`);
  const scoped = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).instructions.filter((instruction) =>
    instruction.file.startsWith('zeus-'),
  );
  assert.equal(scoped.length, 5);

  for (const instruction of scoped) {
    const slug = instructionId(instruction.file);
    const relPath = `${ANTIGRAVITY_RULE_DIR}/agent-${slug}.md`;
    const content = artifact(relPath);
    const doc = parseDocument(content, relPath);

    assert.equal(doc.data.trigger, 'model_decision', `${slug}: trigger`);
    assert.equal(doc.data.description, instruction.description, `${slug}: description from the instruction frontmatter`);
    assert.equal(doc.body.replace(/^\n+/, '').trimEnd(), instruction.body.trimEnd(), `${slug}: body copied as written`);
    assert.ok(!zeusRule.includes(instruction.body.trimEnd()), `${slug}: must not be inlined into agent-zeus.md`);
    assert.ok(!zeusAgent.includes(instruction.body.trimEnd()), `${slug}: must not be inlined into the Zeus agent`);
    assert.ok(!zeusAgent.includes(`## ${slug}`), `${slug}: no heading appended to the agent file`);
  }

  assert.equal(report.rules.filter((rule) => rule.zeusScoped).length, 5);
  assert.ok(bytes(zeusRule) <= ANTIGRAVITY_RULE_MAX_BYTES);
  assert.equal(files.has(`${ANTIGRAVITY_RULE_DIR}/agent-zeus-council-synthesis.md`), true);
});

test('the rules layer stays flat and no rules manifest is emitted', () => {
  const { files } = real();
  for (const relPath of files.keys()) {
    if (!relPath.startsWith(`${ANTIGRAVITY_RULE_DIR}/`)) continue;
    assert.ok(
      !relPath.slice(ANTIGRAVITY_RULE_DIR.length + 1).includes('/'),
      `${relPath}: the host reads only immediate .md children`,
    );
    assert.ok(relPath.endsWith('.md'), `${relPath}: only markdown rule files`);
  }
  assert.equal(files.has('.agents/rules.json'), false, 'no manifest: the flat scan resolves everything');
});

test('every agent file carries exactly the documented frontmatter keys', () => {
  const { report } = real();
  assert.equal(report.agents.length, 14);

  for (const { id, ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const relPath = `${ANTIGRAVITY_AGENT_DIR}/${id}.md`;
    const data = parseAgentFrontmatter(relPath, artifact(relPath));

    const expected = ['name', 'description', 'model', 'commandExecutionPolicy', 'tools'];
    if (ir.skills.length > 0) expected.push('skills');
    expected.push('mainAgent', 'subagent');
    assert.deepEqual(Object.keys(data), expected, `${id}: no key outside the documented set`);
    assert.equal(data.name, ir.name, `${id}: name from the IR`);
    assert.equal(data.description, ir.description, `${id}: description from the IR`);
    assert.equal(data.model, 'inherit', `${id}: the session tier is inherited`);
    assert.ok(['off', 'sandbox'].includes(data.commandExecutionPolicy), `${id}: policy is from the emitted two`);
    assert.ok(Array.isArray(data.tools) && data.tools.length > 0, `${id}: a capability list is present`);
  }
});

test('frontmatter-keys: the closed set is the only way in, and mcpServers is out', () => {
  assert.deepEqual([...ANTIGRAVITY_AGENT_FRONTMATTER_KEYS], [
    'name',
    'description',
    'model',
    'commandExecutionPolicy',
    'tools',
    'skills',
    'mainAgent',
    'subagent',
  ]);
  assert.equal(assertAgentFrontmatterKeys([...ANTIGRAVITY_AGENT_FRONTMATTER_KEYS], 'x'), true);

  // The gate is what stops an IR field from leaking into an agent file.
  for (const rogue of ['mcpServers', 'inheritMcp', 'plugins', 'mode', 'permission', 'temperature']) {
    assert.throws(
      () => assertAgentFrontmatterKeys(['name', rogue], 'hermes'),
      new RegExp(`agent hermes: frontmatter key "${rogue}" is outside the closed set`),
      `${rogue}: must be rejected`,
    );
    assert.ok(!ANTIGRAVITY_AGENT_FRONTMATTER_KEYS.includes(rogue));
  }

  const { files } = real();
  const agentPaths = [...files.keys()].filter((relPath) => relPath.startsWith(`${ANTIGRAVITY_AGENT_DIR}/`));
  assert.equal(agentPaths.length, 14, 'the scan is not vacuous');
  for (const relPath of agentPaths) {
    const data = parseAgentFrontmatter(relPath, /** @type {string} */ (files.get(relPath)));
    for (const key of Object.keys(data)) {
      assert.ok(ANTIGRAVITY_AGENT_FRONTMATTER_KEYS.includes(key), `${relPath}: ${key} is in the closed set`);
    }
    assert.equal('mcpServers' in data, false, `${relPath}: mcpServers is not emitted`);
  }
});

test('mainAgent and subagent are derived from mode, one row per source value', () => {
  // The three values the source declares, plus the conservative fallback.
  assert.deepEqual(agentRolesFor('primary'), { mainAgent: true, subagent: false });
  assert.deepEqual(agentRolesFor('all'), { mainAgent: true, subagent: true });
  assert.deepEqual(agentRolesFor('subagent'), { mainAgent: false, subagent: true });
  assert.deepEqual(agentRolesFor(undefined), { mainAgent: false, subagent: true });

  real();
  const primaries = [];
  const subagentOnly = [];
  for (const { id, sourceMode } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const data = parseAgentFrontmatter(`${ANTIGRAVITY_AGENT_DIR}/${id}.md`, artifact(`${ANTIGRAVITY_AGENT_DIR}/${id}.md`));
    const expected = agentRolesFor(sourceMode);
    assert.equal(data.mainAgent, expected.mainAgent, `${id}: mainAgent`);
    assert.equal(data.subagent, expected.subagent, `${id}: subagent`);
    if (data.mainAgent === true) primaries.push(id);
    if (data.mainAgent === false) subagentOnly.push(id);
  }

  // `all` means both roles: the selector lists zeus plus the eleven `all` agents.
  // The IR keeps the cross-target normalisation (`all` → `subagent`); the raw
  // value the role flags need is `sourceMode`.
  const hermesEntry = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents.find((entry) => entry.id === 'hermes');
  assert.equal(hermesEntry?.sourceMode, 'all');
  assert.equal(hermesEntry?.ir.mode, 'subagent');

  assert.equal(primaries.length, 12, 'exactly twelve agents carry mainAgent: true');
  assert.deepEqual(primaries.sort(), [
    'aphrodite',
    'athena',
    'demeter',
    'hephaestus',
    'hermes',
    'iris',
    'mnemosyne',
    'nyx',
    'prometheus',
    'talos',
    'themis',
    'zeus',
  ]);
  assert.deepEqual(subagentOnly.sort(), ['apollo', 'gaia'], 'only the source `subagent` pair loses mainAgent');
  assert.equal(real().report.agents.filter((agent) => agent.mainAgent).length, 12);
  assert.equal(real().report.agents.filter((agent) => agent.subagent).length, 13);
});

test('tools[] is the capability mapping, in documented order', () => {
  const { report } = real();
  const byId = new Map(report.agents.map((agent) => [agent.id, agent]));

  assert.deepEqual(byId.get('apollo').tools, [
    'view_file',
    'list_dir',
    'find_by_name',
    'grep_search',
    'search_web',
    'read_url_content',
  ]);
  assert.ok(byId.get('apollo').tools.every((tool) => !['run_command', 'write_to_file'].includes(tool)));
  assert.deepEqual(byId.get('zeus').tools, [
    'view_file',
    'list_dir',
    'find_by_name',
    'grep_search',
    'invoke_subagent',
    'ask_question',
  ]);
  assert.ok(byId.get('hephaestus').tools.includes('run_command'));
  assert.ok(byId.get('hephaestus').tools.includes('invoke_subagent') === false, 'no wildcard grant, no delegation tool');
  assert.ok(byId.get('hermes').tools.includes('invoke_subagent'), 'a named delegation target grants the tool');
  assert.ok(byId.get('mnemosyne').tools.includes('write_to_file'), 'restricted writes still grant the write tool');
  assert.ok(!byId.get('mnemosyne').tools.includes('run_command'), 'no shell grant, no shell tool');
  assert.ok(!byId.get('themis').tools.includes('write_to_file'), 'edit: deny leaves the write tools out');
  assert.ok(byId.get('iris').tools.includes('run_command'), 'a pattern grant is still a shell grant');

  for (const agent of report.agents) {
    for (const tool of agent.tools) {
      assert.ok(ANTIGRAVITY_TOOL_ALLOWLIST.includes(tool), `${agent.id}: ${tool} is a documented tool`);
    }
    assert.deepEqual(agent.tools, buildToolList(
      /** @type {any} */ (/** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents.find((entry) => entry.id === agent.id)).ir.capabilities,
      agent.id,
    ), `${agent.id}: the emitted list is the build's mapping`);
  }
});

test('a tool name outside the 20 documented tools fails the build and names the agent', () => {
  const bundle = syntheticBundle();
  bundle.agents[0].ir = syntheticAgent(
    { ...bundle.agents[0].ir, capabilities: { fsRead: true, fsWrite: false, execShell: false, netFetch: false, delegate: [], pluginOnly: [] } },
    'Zeus.',
  );

  assert.throws(
    () => buildAntigravity(bundle, { guard: SYNTHETIC_GUARD, toolTokens: { fsRead: ['read_file'] } }),
    /agent zeus: tool "read_file" is outside the documented Antigravity tool set/,
  );
  assert.throws(
    () => buildAntigravity(bundle, { guard: SYNTHETIC_GUARD, toolTokens: { fsRead: ['mcp'] } }),
    /agent zeus: tool "mcp"/,
  );
  assert.throws(() => buildToolList(bundle.agents[0].ir.capabilities, 'zeus', { fsRead: ['command'] }), /agent zeus.*"command"/);
  assert.throws(() => buildToolList(bundle.agents[0].ir.capabilities, 'zeus', { fsRead: ['write_file'] }), /"write_file"/);
  assert.equal(buildToolList(bundle.agents[0].ir.capabilities, 'zeus').includes('view_file'), true);
});

test('no emitted tools[] ever contains permission vocabulary', () => {
  const { files } = real();
  const forbidden = ['command', 'read_file', 'write_file', 'mcp', 'bash', 'shell', 'execute', 'edit', 'write', 'read'];
  const agentPaths = [...files.keys()].filter((relPath) => relPath.startsWith(`${ANTIGRAVITY_AGENT_DIR}/`));
  assert.equal(agentPaths.length, 14, 'the scan is not vacuous');

  for (const relPath of agentPaths) {
    const data = parseAgentFrontmatter(relPath, /** @type {string} */ (files.get(relPath)));
    assert.ok(Array.isArray(data.tools), `${relPath}: tools is a list`);
    for (const tool of data.tools) {
      assert.ok(!forbidden.includes(tool), `${relPath}: ${JSON.stringify(tool)} is permission vocabulary, not a tool`);
      assert.ok(ANTIGRAVITY_TOOL_ALLOWLIST.includes(tool), `${relPath}: ${JSON.stringify(tool)} is not in the 20`);
    }
  }
});

test('commandExecutionPolicy is off without a shell grant and sandbox otherwise', () => {
  const off = [];
  for (const { id, ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const expected = ir.capabilities.execShell ? 'sandbox' : 'off';
    assert.equal(executionPolicyFor(ir.capabilities), expected, `${id}: policy`);
    const data = parseAgentFrontmatter(`${ANTIGRAVITY_AGENT_DIR}/${id}.md`, artifact(`${ANTIGRAVITY_AGENT_DIR}/${id}.md`));
    assert.equal(data.commandExecutionPolicy, expected, `${id}: emitted policy`);
    if (expected === 'off') off.push(id);
  }
  assert.deepEqual(off.sort(), ['apollo', 'athena', 'gaia', 'mnemosyne', 'zeus']);
});

test('skills[] keeps only shipped ids, as documented paths, never expanded', () => {
  const available = new Set(/** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).skills.map(({ ir }) => ir.id));
  assert.equal(available.size, 25);

  for (const { id, ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const data = parseAgentFrontmatter(`${ANTIGRAVITY_AGENT_DIR}/${id}.md`, artifact(`${ANTIGRAVITY_AGENT_DIR}/${id}.md`));
    const expected = ir.skills.filter((skill) => available.has(skill));
    assert.deepEqual(data.skills ?? [], expected.map((skill) => `skills/${skill}`), `${id}: exact declared set`);
    for (const declared of data.skills ?? []) {
      const skillId = declared.replace(/^skills\//, '');
      assert.ok(available.has(skillId), `${id}: ${declared} points at a shipped skill`);
      assert.ok(real().files.has(`${ANTIGRAVITY_SKILL_DIR}/${skillId}/SKILL.md`), `${id}: ${declared} resolves`);
    }
  }

  // A declared skill the bundle does not ship is dropped, not written as a dangling path.
  assert.deepEqual(skillPathsFor(['reflect', 'not-shipped'], available), {
    paths: ['skills/reflect'],
    dropped: ['not-shipped'],
  });
  assert.deepEqual(skillPathsFor([], available), { paths: [], dropped: [] });
});

test('.agents/skills mirrors the 25 skills with SKILL.md and references', () => {
  const { files, report } = real();
  const skills = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).skills;
  assert.equal(report.skills.length, 25);

  for (const { ir, raw, files: refFiles } of skills) {
    const relPath = `${ANTIGRAVITY_SKILL_DIR}/${ir.id}/SKILL.md`;
    assert.equal(files.get(relPath), raw, `${ir.id}: SKILL.md copied verbatim`);
    const doc = parseDocument(raw, relPath);
    assert.deepEqual(Object.keys(doc.data).sort(), ['description', 'name'], `${ir.id}: only name + description`);
    for (const ref of refFiles) {
      assert.equal(files.get(`${ANTIGRAVITY_SKILL_DIR}/${ir.id}/${ref.relPath}`), ref.content, `${ir.id}: ${ref.relPath}`);
    }
  }

  // One level deep: `<id>/SKILL.md` and `<id>/references/*`, never deeper nesting.
  for (const relPath of files.keys()) {
    if (!relPath.startsWith(`${ANTIGRAVITY_SKILL_DIR}/`)) continue;
    const rest = relPath.slice(ANTIGRAVITY_SKILL_DIR.length + 1);
    const depth = rest.split('/').length;
    assert.ok(depth === 2 || (depth === 3 && rest.split('/')[1] === 'references'), `${relPath}: ${depth} levels`);
  }
});

test('.agents/mcp_config.json is an object with the two stdio servers', () => {
  const content = artifact(ANTIGRAVITY_MCP_CONFIG_PATH);
  const doc = JSON.parse(content);
  assert.deepEqual(Object.keys(doc), ['mcpServers']);
  assert.deepEqual(Object.keys(doc.mcpServers).sort(), MCP_SERVERS.map((server) => server.name).sort());

  for (const server of MCP_SERVERS) {
    const entry = doc.mcpServers[server.name];
    assert.equal(entry.command, '${PANTHEON_BUNDLE_ROOT}/mcp/venv/bin/python3');
    assert.deepEqual(entry.args, [`${'${PANTHEON_BUNDLE_ROOT}'}/mcp/servers/${server.file}`]);
    assert.equal(entry.env.PANTHEON_HOME, '${PANTHEON_BUNDLE_ROOT}/mcp-home');
    assert.equal(entry.env.PANTHEON_PROJECT, '${PANTHEON_BUNDLE_ROOT}');
    assert.equal('serverUrl' in entry, false, 'stdio only');
  }
  assert.deepEqual(validateAntigravityMcpConfig(content, content), []);
});

test('.agents/hooks.json registers PreToolUse for shell and the three write tools', () => {
  const content = artifact(ANTIGRAVITY_HOOKS_PATH);
  const doc = JSON.parse(content);
  assert.deepEqual(Object.keys(doc), ['pantheon-guard']);
  const groups = doc['pantheon-guard'].PreToolUse;
  assert.equal(groups.length, 1);
  assert.equal(groups[0].matcher, ANTIGRAVITY_HOOK_MATCHER);
  for (const tool of ['run_command', 'write_to_file', 'replace_file_content', 'multi_replace_file_content']) {
    assert.ok(groups[0].matcher.includes(tool), `matcher covers ${tool}`);
  }
  const handler = groups[0].hooks[0];
  assert.equal(handler.type, 'command');
  assert.equal(handler.command, `node "\${PANTHEON_BUNDLE_ROOT}/${ANTIGRAVITY_HOOK_PATH}"`);
  assert.equal(handler.timeout, 30);
  assert.deepEqual(validateAntigravityHooks(content), []);
});

test('matcher is anchored and the validator rejects the unanchored form', () => {
  assert.equal(
    ANTIGRAVITY_HOOK_MATCHER,
    '^(run_command|write_to_file|replace_file_content|multi_replace_file_content)$',
  );

  const pattern = new RegExp(ANTIGRAVITY_HOOK_MATCHER);
  for (const tool of ['run_command', 'write_to_file', 'replace_file_content', 'multi_replace_file_content']) {
    assert.equal(pattern.test(tool), true, `${tool}: covered`);
  }
  // An unanchored matcher matches by substring; the anchored one must not.
  assert.equal(pattern.test('run_command_extra'), false, 'no substring match');
  assert.equal(pattern.test('xwrite_to_file'), false, 'no prefix match');
  assert.equal(pattern.test('BashOutput'), false, 'an undocumented name never matches');

  const doc = JSON.parse(artifact(ANTIGRAVITY_HOOKS_PATH));
  doc['pantheon-guard'].PreToolUse[0].matcher =
    'run_command|write_to_file|replace_file_content|multi_replace_file_content';
  const problems = validateAntigravityHooks(JSON.stringify(doc));
  assert.ok(problems.some((problem) => /must be anchored/.test(problem)), 'unanchored matcher is drift');
  assert.ok(problems.some((problem) => /must be exactly/.test(problem)), 'and it is not the emitted constant');
  assert.deepEqual(validateAntigravityHooks(artifact(ANTIGRAVITY_HOOKS_PATH)), []);
});

test('the guard is emitted next to the shared parser and speaks stdout JSON only', () => {
  const { files } = real();
  assert.equal(files.get(ANTIGRAVITY_HOOK_PATH), readAntigravityGuardAssets().adapter);
  assert.equal(files.get('.agents/hooks/pantheon-guard.mjs'), readAntigravityGuardAssets().core);

  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'antigravity']).exitCode, 0);
  const guard = path.join(out, ANTIGRAVITY_HOOK_PATH);

  const selfTest = spawnSync(process.execPath, [guard, '--self-test'], { encoding: 'utf8' });
  assert.equal(selfTest.status, 0, selfTest.stdout + selfTest.stderr);
  assert.match(selfTest.stdout, /0 failed/);

  const deny = spawnSync(process.execPath, [guard], {
    input: JSON.stringify({
      toolCall: { name: 'run_command', args: { CommandLine: 'rm -rf /' } },
      workspacePaths: ['/workspace/demo'],
    }),
    encoding: 'utf8',
  });
  assert.equal(deny.status, 0, 'the exit code is not the mechanism on this host');
  const denyDoc = JSON.parse(deny.stdout);
  assert.equal(denyDoc.decision, 'deny');
  assert.match(denyDoc.reason, /rm -rf/);

  const allow = spawnSync(process.execPath, [guard], {
    input: JSON.stringify({ toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } } }),
    encoding: 'utf8',
  });
  assert.equal(allow.status, 0);
  assert.deepEqual(JSON.parse(allow.stdout), { decision: 'allow' });

  const printing = spawnSync(process.execPath, [guard, '--print'], {
    input: JSON.stringify({ toolCall: { name: 'write_to_file', args: { TargetFile: '/workspace/demo/.env' } } }),
    encoding: 'utf8',
  });
  assert.equal(printing.status, 0);
  assert.match(printing.stdout, /decision=deny/);
  assert.match(printing.stdout, /host stdout: \{"decision":"deny"/);
});

test('setup.sh --print resolves both files and rewrites nothing', () => {
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'antigravity']).exitCode, 0);

  const mcpFile = path.join(out, ANTIGRAVITY_MCP_CONFIG_PATH);
  const hooksFile = path.join(out, ANTIGRAVITY_HOOKS_PATH);
  const before = {
    mcp: fs.readFileSync(mcpFile, 'utf8'),
    hooks: fs.readFileSync(hooksFile, 'utf8'),
  };
  const printed = spawnSync('sh', [path.join(out, SETUP_SH_PATH), '--print'], { encoding: 'utf8' });
  assert.equal(printed.status, 0, printed.stderr);
  assert.match(printed.stdout, /=== \.agents\/mcp_config\.json ===/);
  assert.match(printed.stdout, /=== \.agents\/hooks\.json ===/);
  assert.match(printed.stdout, new RegExp(`${out}/mcp/venv/bin/python3`));
  assert.doesNotMatch(printed.stdout, /\$\{PANTHEON_BUNDLE_ROOT\}/, 'placeholder resolved');
  assert.equal(fs.readFileSync(mcpFile, 'utf8'), before.mcp, '--print rewrites nothing');
  assert.equal(fs.readFileSync(hooksFile, 'utf8'), before.hooks, '--print rewrites nothing');

  const dry = spawnSync('sh', [path.join(out, SETUP_SH_PATH), '--dry-run'], { encoding: 'utf8' });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stderr, /would rewrite \.agents\/mcp_config\.json/);
  assert.match(dry.stderr, /would rewrite \.agents\/hooks\.json/);
  assert.match(dry.stderr, /nothing was written/);
  assert.equal(fs.readFileSync(mcpFile, 'utf8'), before.mcp, '--dry-run rewrites nothing');

  const syntax = spawnSync('sh', ['-n', path.join(out, SETUP_SH_PATH)], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);

  const installer = fs.readFileSync(path.join(out, INSTALLER_PATH), 'utf8');
  assert.match(fs.readFileSync(path.join(out, SETUP_CMD_PATH), 'utf8'), /node "%~dp0install\\setup\.mjs" %\*/);
  assert.match(installer, /--platform/);
});

/**
 * Write a venv Python that exits 0, so the installer in normal mode skips the
 * pip install: these tests exercise the merge, not PyPI.
 *
 * @param {string} out bundle root
 */
function stubVenvPython(out) {
  const venvPython = path.join(out, 'mcp', 'venv', 'bin', 'python3');
  fs.mkdirSync(path.dirname(venvPython), { recursive: true });
  fs.writeFileSync(venvPython, '#!/bin/sh\nexit 0\n');
  fs.chmodSync(venvPython, 0o755);
}

test('--install-mcp merges into a temp HOME, keeps foreign keys and backs up', () => {
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'antigravity']).exitCode, 0);
  stubVenvPython(out);

  const home = tempDir('pantheon-home-');
  const env = { ...process.env, HOME: home };
  const setup = path.join(out, SETUP_SH_PATH);

  // Without the flag, a real bundle (with MCP servers) still leaves $HOME alone.
  const unflagged = spawnSync('sh', [setup], { encoding: 'utf8', env });
  assert.equal(unflagged.status, 0, unflagged.stderr);
  assert.match(unflagged.stderr, /MCP servers load from the workspace \.agents\/mcp_config\.json/);
  assert.match(unflagged.stderr, /--install-mcp is the fallback/);
  assert.equal(fs.existsSync(path.join(home, '.gemini')), false, 'no --install-mcp means no $HOME write');

  const dest = path.join(home, '.gemini', 'config', 'mcp_config.json');
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const seeded = {
    theme: 'dark',
    mcpServers: {
      'other-product': { command: '/usr/bin/other', args: ['--serve'] },
      'pantheon-memory': { command: '/stale/entry', args: [] },
    },
  };
  const original = `${JSON.stringify(seeded, null, 2)}\n`;
  fs.writeFileSync(dest, original);

  const dry = spawnSync('sh', [setup, '--dry-run', '--install-mcp'], { encoding: 'utf8', env });
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stderr, /would write .*\.gemini\/config\/mcp_config\.json/);
  assert.match(dry.stderr, /\+ mcpServers\.pantheon-resources/);
  assert.match(dry.stderr, /~ mcpServers\.pantheon-memory \(replaced\)/);
  assert.match(dry.stderr, /untouched/);
  assert.equal(fs.readFileSync(dest, 'utf8'), original, '--dry-run writes nothing');
  assert.equal(fs.existsSync(`${dest}.bak`), false, '--dry-run writes no backup');

  const first = spawnSync('sh', [setup, '--install-mcp'], { encoding: 'utf8', env });
  assert.equal(first.status, 0, first.stderr);
  const merged = JSON.parse(fs.readFileSync(dest, 'utf8'));
  assert.equal(merged.theme, 'dark', 'unrelated top-level keys survive');
  assert.deepEqual(merged.mcpServers['other-product'], seeded.mcpServers['other-product'], 'foreign server survives');
  assert.deepEqual(
    Object.keys(merged.mcpServers).sort(),
    ['other-product', ...MCP_SERVERS.map((server) => server.name)].sort(),
  );
  assert.equal(merged.mcpServers['pantheon-memory'].command, `${out}/mcp/venv/bin/python3`, 'bundle server replaces the stale entry');
  assert.equal(fs.readFileSync(`${dest}.bak`, 'utf8'), original, '.bak holds the pre-merge file');

  const beforeSecond = fs.readFileSync(dest, 'utf8');
  const second = spawnSync('sh', [setup, '--install-mcp'], { encoding: 'utf8', env });
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stderr, /already up to date/);
  assert.equal(fs.readFileSync(dest, 'utf8'), beforeSecond, 'the merge is idempotent');
  assert.equal(fs.readFileSync(`${dest}.bak`, 'utf8'), original, 'the second run takes no new backup');

  const broken = '{ not json\n';
  fs.writeFileSync(dest, broken);
  const failed = spawnSync('sh', [setup, '--install-mcp'], { encoding: 'utf8', env });
  assert.notEqual(failed.status, 0, 'invalid JSON must fail');
  assert.match(failed.stderr, /left untouched/);
  assert.equal(fs.readFileSync(dest, 'utf8'), broken, 'the original stays intact');

  fs.rmSync(dest);
  fs.rmSync(`${dest}.bak`);
  const created = spawnSync('sh', [setup, '--install-mcp'], { encoding: 'utf8', env });
  assert.equal(created.status, 0, created.stderr);
  const fresh = JSON.parse(fs.readFileSync(dest, 'utf8'));
  assert.deepEqual(Object.keys(fresh.mcpServers).sort(), MCP_SERVERS.map((server) => server.name).sort());
  assert.equal(fs.existsSync(`${dest}.bak`), false, 'no backup when there was no file to back up');
});

test('without --install-mcp the installer never touches $HOME and prints the hint', () => {
  const out = tempDir();
  // The edge source ships no MCP servers, so normal mode skips the venv and the
  // pip install and this test stays offline and fast.
  assert.equal(run(['--source', edgeSourceDir, '--out', out, '--target', 'antigravity']).exitCode, 0);

  const home = tempDir('pantheon-home-');
  const env = { ...process.env, HOME: home };
  const setup = path.join(out, SETUP_SH_PATH);

  const normal = spawnSync('sh', [setup], { encoding: 'utf8', env });
  assert.equal(normal.status, 0, normal.stderr);
  assert.match(normal.stderr, /MCP servers load from the workspace \.agents\/mcp_config\.json/);
  assert.match(normal.stderr, /--install-mcp is the fallback/);
  assert.equal(fs.existsSync(path.join(home, '.gemini')), false, '$HOME untouched without the flag');
  assert.equal(fs.readdirSync(home).length, 0, 'nothing else written to $HOME');
});

test('PORTABILITY.md never claims enforced-agent: the agent layer is declared-unverified', () => {
  const { reportText } = real();
  assert.equal(ENFORCEMENT_STATUSES.includes('enforced-agent'), false);
  assert.equal(ENFORCEMENT_STATUSES.includes('declared-unverified'), true);
  assert.doesNotMatch(reportText, /enforced-agent/);
  assert.match(reportText, /`declared-unverified`/);
  assert.match(reportText, /## Como provar/);
  assert.match(reportText, /Se os 14 agentes não aparecerem/);
  assert.match(reportText, /o contrato de frontmatter estava errado/);

  // The pending-proof reservation is part of the report, in both places: the
  // status table and the closing paragraph of "Como provar".
  assert.match(
    reportText,
    /\| Antigravity \| `\.agents\/hooks\.json` \(deny em `run_command`\/escrita\) \| \*\*enforced-global pendente de prova\*\* \(passo 6\) \|/,
  );
  assert.match(reportText, /claim pending proof\*\*: only after step 6/);
  assert.match(reportText, /`enforced-global` \*\*somente depois\*\* do passo 6/);

  // `declared-unverified` names both declared per-agent lists, not `tools[]` only.
  assert.match(reportText, /`tools\[\]`, `skills\[\]`, `commandExecutionPolicy`/);
  assert.match(reportText, /`tools\[\]` e `skills\[\]` permanecem `declared-unverified`/);

  // The generated file, not just the in-memory report.
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'antigravity']).exitCode, 0);
  const onDisk = fs.readFileSync(path.join(out, 'PORTABILITY.md'), 'utf8');
  assert.doesNotMatch(onDisk, /enforced-agent/);
  assert.match(onDisk, /## Como provar/);
  assert.match(onDisk, /\*\*enforced-global pendente de prova\*\* \(passo 6\)/, 'status table carries the reservation');
  assert.match(onDisk, /claim pending proof\*\*: only after step 6/, 'status vocabulary carries it too');
  assert.match(onDisk, /`enforced-global` \*\*somente depois\*\* do passo 6/, '"Como provar" carries it too');
  assert.match(onDisk, /`tools\[\]` e `skills\[\]` permanecem `declared-unverified`/);
});

test('antigravity/README.md documents the placeholder and the generate → setup → use order', () => {
  const readme = artifact(ANTIGRAVITY_README_PATH);
  assert.match(readme, /\$\{PANTHEON_BUNDLE_ROOT\}/);
  assert.match(readme, /Only the installer replaces it/);
  assert.match(readme, /Generate the bundle/);
  assert.match(readme, /Run `\.\/setup\.sh` \(POSIX\) or `setup\.cmd` \(Windows\) once/);
  assert.match(readme, /without running\s+it leaves a path/);
  assert.match(readme, /Node 20\+/);
  assert.match(readme, /--install-mcp/);

  const report = real().reportText;
  assert.match(report, /## Ordem de instalação/);
  assert.match(report, /\*\*gerar → `setup\.sh` → usar\*\*/);
  assert.match(report, /Copiar esses arquivos para\s+outro lugar sem rodar o setup/);
});

test('--check accepts a resolved pair and rejects the field that broke', () => {
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'antigravity']).exitCode, 0);

  const mcpFile = path.join(out, ANTIGRAVITY_MCP_CONFIG_PATH);
  const hooksFile = path.join(out, ANTIGRAVITY_HOOKS_PATH);
  const originalMcp = fs.readFileSync(mcpFile, 'utf8');
  const originalHooks = fs.readFileSync(hooksFile, 'utf8');
  const resolve = (/** @type {string} */ text) => text.split('${PANTHEON_BUNDLE_ROOT}').join(out);

  fs.writeFileSync(mcpFile, resolve(originalMcp));
  fs.writeFileSync(hooksFile, resolve(originalHooks));
  const resolved = run(['--source', sourceDir, '--out', out, '--target', 'antigravity', '--check']);
  assert.equal(resolved.exitCode, 0, resolved.stderr);
  assert.match(resolved.stdout, /no drift: \d+ files match/);

  const broken = JSON.parse(originalHooks);
  broken['pantheon-guard'].PreToolUse[0].hooks[0].command = 'node "/tmp/other.mjs"';
  fs.writeFileSync(hooksFile, JSON.stringify(broken, null, 2));
  assert.match(
    run(['--source', sourceDir, '--out', out, '--target', 'antigravity', '--check']).stderr,
    /differs: \.agents\/hooks\.json \(structural: pantheon-guard\.PreToolUse\[0\]\.hooks\[0\]\.command must end with \.agents\/hooks\/guard-antigravity\.mjs\)/,
  );

  fs.writeFileSync(hooksFile, resolve(originalHooks));
  const mcpDoc = JSON.parse(originalMcp);
  delete mcpDoc.mcpServers['pantheon-memory'];
  fs.writeFileSync(mcpFile, JSON.stringify(mcpDoc, null, 2));
  assert.match(
    run(['--source', sourceDir, '--out', out, '--target', 'antigravity', '--check']).stderr,
    /differs: \.agents\/mcp_config\.json \(structural: mcpServers\.pantheon-memory is missing\)/,
  );

  fs.writeFileSync(mcpFile, '{ not json\n');
  assert.match(
    run(['--source', sourceDir, '--out', out, '--target', 'antigravity', '--check']).stderr,
    /differs: \.agents\/mcp_config\.json \(structural: not valid JSON/,
  );

  fs.writeFileSync(mcpFile, resolve(originalMcp));
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'antigravity', '--check']).exitCode, 0);
});

test('an invalid trigger fails the build instead of emitting a rule the host would discard', () => {
  for (const trigger of ['alwaysOn', 'modelDecision', 'ALWAYS_ON', 'always-on', 'ALWAYS ON', 'glob ', 'manual ', '', 'on']) {
    assert.throws(
      () => renderRuleFile({ label: 'x (.agents/rules/agent-x.md)', description: 'a description', body: 'body', trigger }),
      /trigger .* is not one of always_on, model_decision, glob, manual/,
      `${JSON.stringify(trigger)}: must fail`,
    );
    assert.throws(() => validateRuleFrontmatter({ trigger, description: 'd' }, 'x'), /is not one of/);
  }

  assert.deepEqual([...ANTIGRAVITY_RULE_TRIGGERS], ['always_on', 'model_decision', 'glob', 'manual']);
  for (const trigger of ['always_on', 'manual']) {
    assert.equal(validateRuleFrontmatter({ trigger, description: 'd' }, 'x'), true, `${trigger}: legal value`);
  }

  for (const [relPath, content] of real().files) {
    if (!relPath.startsWith(`${ANTIGRAVITY_RULE_DIR}/`)) continue;
    assert.equal(parseDocument(content, relPath).data.trigger, 'model_decision', `${relPath}: trigger`);
  }
});

test('a model_decision rule with an empty description fails the build', () => {
  assert.throws(
    () => renderRuleFile({ label: 'hermes (.agents/rules/agent-hermes.md)', description: '   ', body: 'body' }),
    /description.*is required for `trigger: model_decision`/,
  );

  const bundle = syntheticBundle();
  bundle.agents[0].ir = syntheticAgent(bundle.agents[0].ir, '');
  assert.throws(
    () => buildAntigravity(bundle, { guard: SYNTHETIC_GUARD }),
    /zeus \(\.agents\/rules\/agent-zeus\.md\).*description.*required/,
  );
});

test('a description with a line break is escaped by the writer, never written raw', () => {
  const content = renderRuleFile({
    label: 'x (.agents/rules/agent-x.md)',
    description: 'line one\nline two',
    body: 'body\n',
  });
  const fenced = content.slice(0, content.indexOf('---', 4) + 3).split('\n');
  assert.equal(fenced.length, 4, 'frontmatter is exactly trigger + description — no raw newline');
  assert.ok(fenced[2].startsWith('description: "'), 'the writer quotes the value');
  assert.ok(fenced[2].includes('line one\\nline two'), 'the line break is the two-character escape');
  assert.equal(parseDocument(content, 'x').data.description, 'line one\nline two', 'the value survives YAML');
});

test('a rule above 24,000 bytes fails the build instead of being truncated', () => {
  const bundle = syntheticBundle();
  bundle.agents[0].id = 'hermes';
  bundle.agents[0].ir = syntheticAgent({ ...bundle.agents[0].ir, id: 'hermes', name: 'hermes' }, 'Hermes.');
  bundle.agents[0].ir.body = `\n${'x'.repeat(30000)}\n`;

  assert.throws(
    () => buildAntigravity(bundle, { guard: SYNTHETIC_GUARD }),
    /agent hermes: \.agents\/rules\/agent-hermes\.md is \d+ bytes, over the 24000-byte Antigravity per-file limit/,
  );
  assert.throws(
    () => assertFileFits('.agents/rules/agent-hermes.md', 'x'.repeat(ANTIGRAVITY_RULE_MAX_BYTES + 1), 'agent hermes'),
    /is 24001 bytes/,
  );
  assert.equal(assertFileFits('x.md', 'x'.repeat(ANTIGRAVITY_RULE_MAX_BYTES)), ANTIGRAVITY_RULE_MAX_BYTES);
});

test('AGENTS.md above 24,000 bytes fails the build with its own name', () => {
  const bundle = syntheticBundle({
    instructions: [{ file: 'huge.instructions.md', title: 'Huge', description: 'Huge.', body: 'y'.repeat(30000) }],
  });
  assert.throws(
    () => buildAntigravity(bundle, { guard: SYNTHETIC_GUARD }),
    /AGENTS\.md is \d+ bytes, over the 24000-byte/,
  );
  assert.throws(
    () => assertFileFits(ANTIGRAVITY_AGENTS_MD, 'z'.repeat(24001)),
    /AGENTS\.md is 24001 bytes, over the 24000-byte/,
  );
});

test('PORTABILITY.md states the agent layer, the global-only hook and the status vocabulary', () => {
  const { reportText, report } = real();

  assert.match(reportText, /## Garantias e não-garantias/);
  assert.match(
    reportText,
    /\| Antigravity \| `\.agents\/hooks\.json` \(deny em `run_command`\/escrita\) \| \*\*enforced-global pendente de prova\*\* \(passo 6\) \|/,
  );
  assert.doesNotMatch(reportText, /aplicada pelo host quando o host a suporta/, 'no tautological qualifier');
  assert.match(reportText, /Restrição por especialista é \*\*declarada, não verificada no app\*\*/);
  assert.match(reportText, /não carrega identidade de agente/);
  assert.match(reportText, /## a\) Enforcement status vocabulary/);
  for (const status of ENFORCEMENT_STATUSES) {
    assert.ok(reportText.includes(`\`${status}\``), `${status}: named in the report`);
  }
  assert.match(reportText, /`declared-unverified` \| o artefato declara a restrição/);
  assert.doesNotMatch(reportText, /enforced-agent/);
  assert.match(reportText, /## b\) Per-agent capability matrix/);
  assert.match(reportText, /seletor de agente primário lista \*\*12 nomes\*\*/);
  assert.match(reportText, /isso é fidelidade à fonte, não ruído/);
  assert.match(reportText, /não 14: `apollo` e `gaia` são `subagent` na fonte/);
  assert.match(reportText, /\| Agents with `mainAgent: true` \(primary-agent selector\) \| 12 of 14 \|/);
  assert.doesNotMatch(reportText, /11 agentes estreitados/i, 'the narrowing degradation entry is gone');
  assert.doesNotMatch(reportText, /become subagents/i, 'no claim that `all` is narrowed');
  assert.match(reportText, /## c\) The global hook: what it denies, and what it cannot do/);
  assert.match(reportText, /`rm -rf`.*`sudo`.*`doas`/);
  assert.match(reportText, /`decision` at the \*\*root\*\*/);
  assert.match(reportText, /## d\) Skills and MCP/);
  assert.match(reportText, /`skills\/<name>`/);
  assert.match(reportText, /## e\) Size, measured against the two host limits/);
  assert.match(reportText, /`round\(chars \/ 4\)`/);
  assert.match(reportText, /20,000-token aggregate/);
  assert.match(reportText, /## f\) Loading model: personas load on demand/);
  assert.match(reportText, /sees the body \*\*only when the\s+description matches the task\*\*/);
  assert.match(reportText, /discard the\s+rule silently/i);
  assert.doesNotMatch(reportText, /\d{4}-\d{2}-\d{2}T\d{2}:/, 'no timestamps: idempotency');

  assert.match(reportText, new RegExp(`\\| \\\`${ANTIGRAVITY_AGENTS_MD}\\\` \\(\\\`always_on\\\`\\) \\| \\d+ \\| \\d+ \\|`));
  for (const rule of report.rules) {
    assert.ok(reportText.includes(`\`${rule.relPath}\``), `${rule.relPath}: measured in the report`);
  }
  const measured = reportText.match(/^\| `\.agents\/rules\/agent-[^`]+\.md` \| (\d+) \| (\d+) \|$/gm) ?? [];
  assert.equal(measured.length, 19, 'every rule has a size row');
  for (const agent of report.agents) {
    assert.ok(reportText.includes(`| \`${agent.id}\` |`), `${agent.id}: in the per-agent matrix`);
  }
  assert.equal(report.layer.bytes, report.agentsMd.bytes + report.rules.reduce((sum, rule) => sum + rule.bytes, 0));
  assert.equal(report.layer.tokenBudget, ANTIGRAVITY_ALWAYS_ON_TOKEN_BUDGET);
  assert.ok(report.layer.alwaysOnTokens < report.layer.tokenBudget, 'AGENTS.md fits the aggregate budget');
});

test('--agents narrows rules and agents, and drops the zeus-* rules with zeus', () => {
  requireRealSource();
  const subset = buildAntigravity(buildIr(sourceDir, { agents: ['apollo'] }), {
    guard: readAntigravityGuardAssets(),
  });
  const rules = [...subset.files.keys()].filter((relPath) => relPath.startsWith(`${ANTIGRAVITY_RULE_DIR}/`));
  const agents = [...subset.files.keys()].filter((relPath) => relPath.startsWith(`${ANTIGRAVITY_AGENT_DIR}/`));
  assert.deepEqual(rules, [`${ANTIGRAVITY_RULE_DIR}/agent-apollo.md`]);
  assert.deepEqual(agents, [`${ANTIGRAVITY_AGENT_DIR}/apollo.md`]);
  assert.equal(subset.report.rules.filter((rule) => rule.zeusScoped).length, 0);
  assert.equal(subset.warnings.length, 1);
  assert.match(subset.warnings[0], /zeus is not part of this bundle/);
  assert.equal(subset.report.agentsMd.shared.length, 6, 'shared instructions are not agent-filtered');
  assert.equal(subset.report.skills.length, 25, 'skills are a catalogue, not an agent selection');
});

test('a source without src/mcp/ emits an empty mcpServers map and warns', () => {
  const result = buildAntigravity(buildIr(edgeSourceDir), { guard: readAntigravityGuardAssets(), installer: readInstallerAsset() });
  const config = JSON.parse(/** @type {string} */ (result.files.get(ANTIGRAVITY_MCP_CONFIG_PATH)));
  assert.deepEqual(config, { mcpServers: {} });
  assert.equal(result.files.has(INSTALLER_PATH), true, 'the hook half still needs the installer');
  assert.equal(result.files.has(ANTIGRAVITY_HOOKS_PATH), true);
  assert.equal(result.report.mcp.servers.length, 0);
  assert.ok(result.warnings.some((warning) => warning.includes('no src/mcp/')));
  // An agent with no permission map gets an empty, valid tool list — never an invalid `tools:` key.
  const edgeA = parseAgentFrontmatter('.agents/agents/edge-a.md', /** @type {string} */ (result.files.get('.agents/agents/edge-a.md')));
  assert.deepEqual(edgeA.tools, []);
  assert.equal(edgeA.commandExecutionPolicy, 'off');
});

test('the emitter graph never imports the parser and never reads the filesystem', () => {
  const seen = inspectEmitterGraph(path.join(repoRoot, 'src', 'emit', 'antigravity.mjs'), repoRoot);
  assert.ok(seen > 1, 'the import walk actually ran');
  assert.ok(seen >= 7, 'the walk reached the agent, config and report helpers');
});

test('the boundary guard is not vacuous: a parse or fs import fails it', () => {
  const root = tempDir('pantheon-guard-');
  const emitDir = path.join(root, 'src', 'emit');
  fs.mkdirSync(path.join(root, 'src', 'parse'), { recursive: true });
  fs.mkdirSync(emitDir, { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'parse', 'frontmatter.mjs'), 'export {};\n');
  fs.writeFileSync(
    path.join(emitDir, 'bad.mjs'),
    "import fs from 'node:fs';\nimport { parseDocument } from '../parse/frontmatter.mjs';\nexport { fs, parseDocument };\n",
  );

  assert.throws(() => inspectEmitterGraph(path.join(emitDir, 'bad.mjs'), root), /must not read the filesystem/);
  fs.writeFileSync(
    path.join(emitDir, 'bad.mjs'),
    "import { parseDocument } from '../parse/frontmatter.mjs';\nexport { parseDocument };\n",
  );
  assert.throws(() => inspectEmitterGraph(path.join(emitDir, 'bad.mjs'), root), /resolves inside src\/parse/);
});

test('the CLI writes the whole Antigravity tree, is idempotent and --check follows it', () => {
  requireRealSource();
  const out = tempDir();

  const first = run(['--source', sourceDir, '--out', out, '--target', 'antigravity']);
  assert.equal(first.exitCode, 0, first.stderr);
  assert.match(first.stdout, /14 custom agents/);
  assert.match(first.stdout, /25 skills/);
  assert.ok(fs.existsSync(path.join(out, ANTIGRAVITY_AGENTS_MD)));
  assert.ok(fs.existsSync(path.join(out, ANTIGRAVITY_RULE_DIR, 'agent-hermes.md')));
  assert.ok(fs.existsSync(path.join(out, ANTIGRAVITY_AGENT_DIR, 'hermes.md')));
  assert.ok(fs.existsSync(path.join(out, ANTIGRAVITY_SKILL_DIR, 'tdd-with-agents', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(out, ANTIGRAVITY_MCP_CONFIG_PATH)));
  assert.ok(fs.existsSync(path.join(out, ANTIGRAVITY_HOOKS_PATH)));
  assert.ok(fs.existsSync(path.join(out, ANTIGRAVITY_HOOK_PATH)));
  assert.ok(fs.existsSync(path.join(out, INSTALLER_PATH)));
  assert.ok(fs.existsSync(path.join(out, SETUP_SH_PATH)));
  assert.ok(fs.existsSync(path.join(out, SETUP_CMD_PATH)));
  assert.ok(!fs.existsSync(path.join(out, '.mcp.json')), 'no Claude Code artefact in an Antigravity bundle');

  const { report } = real();
  const skillFiles = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).skills.reduce(
    (sum, skill) => sum + 1 + skill.files.length,
    0,
  );
  const mcpFiles =
    report.mcp.servers.length +
    /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).mcp.support.length +
    1 // requirements.txt
    + 1 // routing.yml
    + report.agents.length // mcp-home agents
    + report.skills.length; // mcp-home skills
  // `install/setup.mjs` + `setup.sh` + `setup.cmd` replaced the per-target
  // `antigravity/setup.sh`, so the fixed part is two files larger than before.
  const expectedFiles = 1 + report.rules.length + report.agents.length + skillFiles + 2 + 2 + 1 + 1 + 1 + mcpFiles + 2;
  assert.equal(real().files.size, expectedFiles, 'the tree is exactly the accounted artefacts');

  const checked = run(['--source', sourceDir, '--out', out, '--target', 'antigravity', '--check']);
  assert.equal(checked.exitCode, 0, checked.stderr);
  assert.match(checked.stdout, new RegExp(`no drift: ${expectedFiles} files match`));

  fs.appendFileSync(path.join(out, ANTIGRAVITY_AGENT_DIR, 'hermes.md'), '\nhand edit\n');
  const drifted = run(['--source', sourceDir, '--out', out, '--target', 'antigravity', '--check']);
  assert.equal(drifted.exitCode, 1);
  assert.match(drifted.stderr, /differs: \.agents\/agents\/hermes\.md/);

  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'antigravity']).exitCode, 0);
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'antigravity', '--check']).exitCode, 0);
});

test('the Antigravity bundle carries no secret and no credential-shaped value', () => {
  const { files } = real();
  const secret = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|BEGIN [A-Z ]*PRIVATE KEY)/;
  for (const [relPath, content] of files) {
    assert.doesNotMatch(content, secret, `${relPath}: credential-shaped value`);
  }
});
