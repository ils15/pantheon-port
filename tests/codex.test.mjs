/**
 * S7 — Codex emitter: one TOML per agent, a measured `AGENTS.md`, the shared
 * skills tree, the MCP/hook config, the adapter guard and the IR-only boundary.
 *
 * `smol-toml` is a devDependency used here (and only here, plus the writer's own
 * test) to prove the emitted TOML parses with a third-party parser.
 */

import { scopedInstructions, sharedInstructions } from '../src/ir/instruction-scope.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { parse } from 'smol-toml';
import yaml from 'js-yaml';
import { run } from '../src/cli.mjs';
import { readCodexGuardAssets } from '../src/emit/codex-assets.mjs';
import { CODEX_HOOK_MATCHER } from '../src/emit/codex-config.mjs';
import { buildCodex, instructionId } from '../src/emit/codex.mjs';
import { readInstallerAsset } from '../src/emit/installer-assets.mjs';
import { INSTALLER_PATH, SETUP_CMD_PATH, SETUP_SH_PATH } from '../src/emit/installer-wrap.mjs';
import { validateCodexConfig, validateCodexHooks } from '../src/emit/codex-validate.mjs';
import { buildIr } from '../src/ir/build.mjs';
import {
  CODEX_AGENTS_MD,
  CODEX_AGENTS_MD_MAX_BYTES,
  CODEX_AGENT_DIR,
  CODEX_README_PATH,
  CODEX_SKILL_DIR,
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
/** @type {ReturnType<typeof buildCodex> | null} */
let built = null;

function real() {
  if (built === null || bundle === null) {
    requireRealSource();
    bundle = buildIr(sourceDir);
    built = buildCodex(bundle, { guard: readCodexGuardAssets(), installer: readInstallerAsset() });
  }
  return built;
}

/** @param {string} relPath */
function artifact(relPath) {
  const content = real().files.get(relPath);
  assert.ok(content !== undefined, `missing generated file ${relPath}`);
  return content;
}

/** The emitted TOML parsed by an independent parser. */
function parseAgent(id) {
  return /** @type {any} */ (JSON.parse(JSON.stringify(parse(artifact(`${CODEX_AGENT_DIR}/${id}.toml`)))));
}

const POLICY_KEYS = ['sandbox_mode', 'approval_policy', 'model_provider', 'mcp_servers', 'tools', 'model'];

test('one TOML per agent, exactly three fields, no policy key anywhere', () => {
  const { files } = real();
  const tomls = [...files.keys()].filter((relPath) => /^\.codex\/agents\/[^/]+\.toml$/.test(relPath));
  assert.equal(tomls.length, 8);
  assert.deepEqual(
    tomls.map((relPath) => path.basename(relPath, '.toml')).sort(),
    [...AGENT_IDS].sort(),
  );
  assert.ok(
    ![...files.keys()].some((relPath) => /^\.codex\/agents\/[^/]+\.md$/.test(relPath)),
    'a custom agent is TOML; no .md agent file may exist',
  );

  for (const id of AGENT_IDS) {
    const content = artifact(`${CODEX_AGENT_DIR}/${id}.toml`);
    for (const key of POLICY_KEYS) {
      assert.doesNotMatch(content, new RegExp(`^${key}\\s*=`, 'm'), `${id}: ${key} must not be emitted`);
    }
    const parsed = parseAgent(id);
    const expectedKeys = ['name', 'description', 'developer_instructions'];
    if (parsed.features !== undefined) expectedKeys.push('features');
    assert.deepEqual(Object.keys(parsed), expectedKeys, `${id}: field order`);
    assert.equal(typeof parsed.name, 'string');
    assert.notEqual(parsed.description, '', `${id}: description is not dropped`);
    assert.ok(parsed.developer_instructions.length > 100, `${id}: body is present`);
  }
});

test('[features] shell_tool = false is the only capability an agent TOML declares', () => {
  real();
  const shellLess = [];
  for (const { id, ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const parsed = parseAgent(id);
    if (ir.capabilities.execShell === false) {
      shellLess.push(id);
      assert.deepEqual(parsed.features, { shell_tool: false }, `${id}: no-shell agent declares the capability`);
    } else {
      assert.equal('features' in parsed, false, `${id}: a shell grant emits no [features] table`);
    }
    // Nothing else is invented: the four tables the target documents are absent.
    for (const table of ['apps', 'plugins', 'memories']) {
      assert.equal(table in parsed, false, `${id}: ${table} must not be emitted`);
    }
    assert.equal('request_permissions_tool' in parsed, false, `${id}: request_permissions_tool must not be emitted`);
    assert.doesNotMatch(artifact(`${CODEX_AGENT_DIR}/${id}.toml`), /^\s*\[(apps|plugins|memories)\]/m, `${id}: no extra table`);
  }
  assert.deepEqual(shellLess.sort(), ['apollo', 'athena', 'zeus']);
});

test('the developer_instructions body is the source body plus the shared rewrite table', () => {
  for (const { ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const emitted = parseAgent(ir.id).developer_instructions;
    const sourceBody = ir.body.startsWith('\n') ? ir.body.slice(1) : ir.body;
    const normalised = sourceBody.endsWith('\n') ? sourceBody : `${sourceBody}\n`;
    const hasScoped = scopedInstructions(/** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).instructions).some(
      (instruction) => instruction.agents.includes(ir.id),
    );
    const prefix = hasScoped ? normalised : emitted;

    assert.ok(
      prefix.startsWith(normalised.slice(0, Math.min(40, normalised.length))),
      `${ir.id}: body starts where the source body starts`,
    );
    const reversed = emitted
      .replace(/`Task\(/g, '`task(')
      .replace(/`Task`/g, '`task`')
      .replace(/`Bash`/g, '`execute`');
    if (hasScoped) {
      assert.ok(
        reversed.startsWith(normalised),
        `${ir.id}: everything before the appended block is the rewritten body`,
      );
      assert.equal(
        reversed.slice(normalised.length).startsWith('\n---\n'),
        true,
        `${ir.id}: the appended block is separated by a rule`,
      );
    } else {
      assert.equal(reversed, normalised, `${ir.id}: only table rewrites changed the body`);
    }
  }
});

test('each agent receives exactly the instruction files scoped to it', () => {
  const scoped = scopedInstructions(/** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).instructions);
  assert.equal(scoped.length, 7);
  for (const id of AGENT_IDS) {
    const body = parseAgent(id).developer_instructions;
    for (const instruction of scoped) {
      const expected = instruction.agents.includes(id);
      assert.equal(body.includes(`## ${instructionId(instruction.file)}\n`), expected, `${id} / ${instruction.file}`);
    }
  }
});

test('AGENTS.md carries only the shared instructions, measured against 32 KiB', () => {
  const content = artifact(CODEX_AGENTS_MD);
  const instructions = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).instructions;
  const shared = sharedInstructions(instructions);

  assert.equal(shared.length, 5);
  for (const instruction of scopedInstructions(instructions)) {
    assert.ok(!content.includes(`## ${instructionId(instruction.file)}\n`), `${instruction.file}: no scoped heading in the shared file`);
  }
  assert.doesNotMatch(content, /^---$/m, 'no frontmatter fence: AGENTS.md is plain markdown');

  const headings = shared.map((instruction) => `## ${instructionId(instruction.file)}`);
  const positions = headings.map((heading) => content.indexOf(`${heading}\n`));
  positions.forEach((position, index) => {
    assert.ok(position >= 0, `${headings[index]}: block is present`);
    if (index > 0) assert.ok(position > positions[index - 1], 'blocks are in alphabetical order');
  });

  const bytes = Buffer.byteLength(content, 'utf8');
  assert.ok(bytes < CODEX_AGENTS_MD_MAX_BYTES, `${bytes} bytes must stay under the ceiling`);
  assert.equal(real().report.agentsMd.bytes, bytes, 'the report measures the emitted file');
  assert.equal(real().report.agentsMd.overLimit, false);

  const reportText = real().reportText;
  assert.match(reportText, /\| \*\*`AGENTS\.md` total\*\* \| \*\*\d+\*\* \|/);
  assert.match(reportText, new RegExp(`\\| Ceiling \\| ${CODEX_AGENTS_MD_MAX_BYTES} \\|`));
  assert.match(reportText, new RegExp(`\\| Headroom \\| ${CODEX_AGENTS_MD_MAX_BYTES - bytes} \\|`));
});

test('AGENTS.md above 32768 bytes fails the build instead of being truncated', () => {
  /** @param {number} size */
  const synthetic = (size) => ({
    sourceDir: '/synthetic',
    agents: [],
    commands: [],
    skills: [],
    instructions: [{ file: 'huge.instructions.md', title: 'Huge', description: 'Huge.', body: 'y'.repeat(size) }],
    mcp: { servers: [], support: [], routing: null },
  });

  assert.throws(
    () => buildCodex(synthetic(40000), { guard: readCodexGuardAssets() }),
    /AGENTS\.md is \d+ bytes, over the 32768-byte project_doc_max_bytes ceiling/,
    'the message carries the real size and the limit',
  );

  const fits = buildCodex(synthetic(30000), { guard: readCodexGuardAssets() });
  assert.ok(fits.files.has(CODEX_AGENTS_MD), 'under the ceiling the file is emitted');
  assert.equal(fits.report.agentsMd.overLimit, false);
  assert.ok(
    !fits.warnings.some((warning) => warning.includes('project_doc_max_bytes')),
    'the ceiling is a build failure, not a warning',
  );
});

test('skills keep the source path and format, references included', () => {
  const { files, report } = real();
  assert.equal(report.skills.length, 26);
  const skillDocs = [...files.keys()].filter((relPath) => /^\.agents\/skills\/[^/]+\/SKILL\.md$/.test(relPath));
  assert.equal(skillDocs.length, 26);

  assert.equal(
    files.get(`${CODEX_SKILL_DIR}/tdd-with-agents/SKILL.md`),
    fs.readFileSync(path.join(sourceDir, 'src/skills/tdd-with-agents/SKILL.md'), 'utf8'),
  );
  assert.ok(files.has(`${CODEX_SKILL_DIR}/tdd-with-agents/references/testing-by-layer.md`));
});

test('config.toml declares the two stdio servers through mcp_home, with no type and no cwd', () => {
  const content = artifact('.codex/config.toml');
  const parsed = /** @type {any} */ (JSON.parse(JSON.stringify(parse(content))));
  const servers = parsed.mcp_servers;

  assert.deepEqual(Object.keys(servers).sort(), ['pantheon-memory', 'pantheon-resources']);
  for (const [name, server] of Object.entries(/** @type {Record<string, any>} */ (servers))) {
    assert.deepEqual(Object.keys(server).sort(), ['args', 'command', 'env'], `${name}: no type, no cwd`);
    assert.match(server.command, /^\$\{PANTHEON_BUNDLE_ROOT\}\/mcp\/venv\/bin\/python3$/);
    const file = name === 'pantheon-memory' ? 'memory_mcp.py' : 'mcp_resources.py';
    assert.deepEqual(server.args, [`\${PANTHEON_BUNDLE_ROOT}/mcp/servers/${file}`]);
    assert.deepEqual(server.env, {
      PANTHEON_HOME: '${PANTHEON_BUNDLE_ROOT}/mcp-home',
      PANTHEON_PROJECT: '${PANTHEON_BUNDLE_ROOT}',
    });
  }
  assert.deepEqual(validateCodexConfig(content), []);
});

test('hooks.json registers PreToolUse for writes and shell, pointing at the adapter', () => {
  const content = artifact('.codex/hooks.json');
  const parsed = JSON.parse(content);

  assert.equal(parsed.hooks.PreToolUse[0].matcher, CODEX_HOOK_MATCHER);
  assert.equal(CODEX_HOOK_MATCHER, '^(Bash|apply_patch|Edit|Write)$');
  assert.match(parsed.hooks.PreToolUse[0].matcher, /Bash/);
  assert.match(parsed.hooks.PreToolUse[0].matcher, /apply_patch/);
  const handler = parsed.hooks.PreToolUse[0].hooks[0];
  assert.equal(handler.type, 'command');
  assert.match(handler.command, /^node "\$\{PANTHEON_BUNDLE_ROOT\}\/\.codex\/hooks\/guard-codex\.mjs"$/);
  assert.deepEqual(validateCodexHooks(content), []);
});

test('the hook matcher is anchored and the validator refuses the unanchored form', () => {
  const pattern = new RegExp(CODEX_HOOK_MATCHER);
  for (const tool of ['Bash', 'apply_patch', 'Edit', 'Write']) {
    assert.equal(pattern.test(tool), true, `${tool}: covered`);
  }
  assert.equal(pattern.test('BashOutput'), false, 'a name that only contains Bash never matches');
  assert.equal(pattern.test('apply_patch_pro'), false, 'no prefix match');
  assert.equal(artifact('.codex/hooks.json').includes('BashOutput'), false, 'undocumented tool is never cited');

  const doc = JSON.parse(artifact('.codex/hooks.json'));
  doc.hooks.PreToolUse[0].matcher = 'Bash|apply_patch|Edit|Write';
  const problems = validateCodexHooks(JSON.stringify(doc));
  assert.ok(problems.some((problem) => /must be anchored/.test(problem)), 'unanchored matcher is drift');
  assert.ok(problems.some((problem) => /must be exactly/.test(problem)), 'and it is not the emitted constant');
});

test('the hook bundle is the shared matrix plus a normaliser, never a copy of the rules', () => {
  const { files } = real();
  assert.equal(
    files.get('.codex/hooks/pantheon-guard.mjs'),
    fs.readFileSync(path.join(repoRoot, 'src/assets/pantheon-guard.mjs'), 'utf8'),
    'the core guard is copied byte for byte',
  );
  const adapter = files.get('.codex/hooks/guard-codex.mjs');
  assert.ok(adapter !== undefined);
  assert.match(adapter, /import \{ decide \} from '\.\/pantheon-guard\.mjs';/);
  assert.match(adapter, /tool_input\.command/, 'apply_patch paths come from the patch body');
  assert.doesNotMatch(adapter, /const WRITE_TOOLS/, 'the rule tables must not be duplicated');
});

test('the emitted adapter passes its own matrix in the generated bundle', () => {
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'codex']).exitCode, 0);

  const adapter = path.join(out, '.codex/hooks/guard-codex.mjs');
  const result = spawnSync(process.execPath, [adapter, '--self-test'], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /15 passed, 0 failed/);

  // A block is exit 2 with the reason on stderr: the documented Codex contract.
  const blocked = spawnSync(process.execPath, [adapter, '--agent', 'apollo'], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }),
    encoding: 'utf8',
  });
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /PANTHEON_GUARD: apollo é read-only/);

  // Unbound: fail-open with the explicit warning, never a silent allow.
  const unbound = spawnSync(process.execPath, [adapter], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } }),
    encoding: 'utf8',
  });
  assert.equal(unbound.status, 0);
  assert.match(unbound.stderr, /agent_type ausente/);
});

test('setup.sh forwards to the Node installer and --print resolves both files without side effects', () => {
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'codex']).exitCode, 0);
  assert.ok(fs.existsSync(path.join(out, INSTALLER_PATH)), 'the shared installer ships');
  assert.ok(fs.existsSync(path.join(out, SETUP_SH_PATH)), 'the POSIX wrapper ships');
  assert.ok(fs.existsSync(path.join(out, SETUP_CMD_PATH)), 'the Windows wrapper ships');

  const before = {
    config: fs.readFileSync(path.join(out, '.codex/config.toml'), 'utf8'),
    hooks: fs.readFileSync(path.join(out, '.codex/hooks.json'), 'utf8'),
  };
  const printed = spawnSync('sh', [path.join(out, SETUP_SH_PATH), '--print'], { encoding: 'utf8' });
  assert.equal(printed.status, 0, printed.stderr);
  assert.match(printed.stdout, /=== \.codex\/config\.toml ===/);
  assert.match(printed.stdout, /=== \.codex\/hooks\.json ===/);
  assert.doesNotMatch(printed.stdout, /\$\{PANTHEON_BUNDLE_ROOT\}/, 'no placeholder survives');
  assert.ok(printed.stdout.includes(`${out}/mcp/venv/bin/python3`), 'absolute interpreter');

  assert.equal(fs.readFileSync(path.join(out, '.codex/config.toml'), 'utf8'), before.config, '--print rewrites nothing');
  assert.equal(fs.readFileSync(path.join(out, '.codex/hooks.json'), 'utf8'), before.hooks, '--print rewrites nothing');
  assert.ok(!fs.existsSync(path.join(out, 'mcp/venv')), '--print creates no venv');
});

test('the installer ends with the hook-trust instruction', () => {
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'codex']).exitCode, 0);

  // A stub venv python makes the installer skip the pip install: this checks the
  // closing instruction, not PyPI.
  const venvPython = path.join(out, 'mcp', 'venv', 'bin', 'python3');
  fs.mkdirSync(path.dirname(venvPython), { recursive: true });
  fs.writeFileSync(venvPython, '#!/bin/sh\nexit 0\n');
  fs.chmodSync(venvPython, 0o755);

  const result = spawnSync('sh', [path.join(out, SETUP_SH_PATH)], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  // Progress and notes go to stderr: stdout carries only `--print` output.
  assert.match(result.stderr, /hook trust pending/);
  assert.match(result.stderr, /\/hooks in Codex/);
  assert.match(result.stderr, /bound to the script hash/);
  assert.match(result.stderr, /prose-only/);
});

test('codex/README.md states the setup → /hooks trust → use order and the pending binding', () => {
  const readme = artifact(CODEX_README_PATH);
  assert.match(readme, /setup\.sh/);
  assert.match(readme, /Node 20\+/);
  assert.match(readme, /\/hooks/);
  assert.match(readme, /script hash/);
  assert.match(readme, /does not run/);
  assert.match(readme, /prose-only/);
  assert.match(readme, /--dangerously-bypass-hook-trust/);
  assert.match(readme, /not recommended/);
  assert.match(readme, /### Melhoria pendente: binding automático/);
  assert.match(readme, /turn_id/);
  assert.match(readme, /LACUNAS L2/);
  assert.match(readme, /Critério de aceitação/);

  // Even without the Python servers the bundle ships the installer (it still
  // resolves `.codex/hooks.json`) and the note that explains the wrappers.
  const edge = buildCodex(buildIr(edgeSourceDir), { guard: readCodexGuardAssets(), installer: readInstallerAsset() });
  assert.equal(edge.files.has(INSTALLER_PATH), true);
  assert.equal(edge.files.has(CODEX_README_PATH), true);
});

test('--check accepts a resolved config/hooks pair and rejects the field that broke', () => {
  requireRealSource();
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'codex']).exitCode, 0);

  const configFile = path.join(out, '.codex/config.toml');
  const hooksFile = path.join(out, '.codex/hooks.json');
  const originalConfig = fs.readFileSync(configFile, 'utf8');
  const originalHooks = fs.readFileSync(hooksFile, 'utf8');

  const resolve = (/** @type {string} */ text) => text.replaceAll('${PANTHEON_BUNDLE_ROOT}', out);
  fs.writeFileSync(configFile, resolve(originalConfig));
  fs.writeFileSync(hooksFile, resolve(originalHooks));

  const checked = run(['--source', sourceDir, '--out', out, '--target', 'codex', '--check']);
  assert.equal(checked.exitCode, 0, checked.stderr);
  assert.match(checked.stdout, /no drift/);

  /** @type {[string, string, RegExp][]} */
  const cases = [
    [
      'forbidden type',
      resolve(originalConfig).replace('[mcp_servers.pantheon-memory]\n', '[mcp_servers.pantheon-memory]\ntype = "stdio"\n'),
      /type is forbidden/,
    ],
    [
      'unexpected env key',
      resolve(originalConfig).replace('PANTHEON_HOME = ', 'OPENAI_API_KEY = "x"\nPANTHEON_HOME = '),
      /env\.OPENAI_API_KEY is not a recognised key/,
    ],
    ['foreign interpreter', resolve(originalConfig).replace(`${out}/mcp/venv/bin/python3`, '/usr/bin/python3'), /command must end with mcp\/venv\/bin\/python3/],
    ['extra server table', `${resolve(originalConfig)}\n[mcp_servers.phantom]\ncommand = "${out}/mcp/venv/bin/python3"\n`, /unexpected server/],
  ];
  for (const [label, content, pattern] of cases) {
    fs.writeFileSync(configFile, content);
    const result = run(['--source', sourceDir, '--out', out, '--target', 'codex', '--check']);
    assert.equal(result.exitCode, 1, `${label}: exits 1`);
    assert.match(result.stderr, /differs: \.codex\/config\.toml \(structural:/, `${label}: structural label`);
    assert.match(result.stderr, pattern, `${label}: names the failure`);
  }
  fs.writeFileSync(configFile, resolve(originalConfig));

  /** @type {[string, (doc: any) => void, RegExp][]} */
  const hookCases = [
    [
      'extra event',
      (doc) => {
        doc.hooks.Stop = [{ hooks: [{ type: 'command', command: 'true' }] }];
      },
      /must declare exactly \["PreToolUse"\]/,
    ],
    [
      'missing apply_patch alias',
      (doc) => {
        doc.hooks.PreToolUse[0].matcher = 'Bash';
      },
      /matcher must cover apply_patch/,
    ],
    [
      'foreign hook path',
      (doc) => {
        doc.hooks.PreToolUse[0].hooks[0].command = 'node other.mjs';
      },
      /command must end with \.codex\/hooks\/guard-codex\.mjs/,
    ],
  ];
  for (const [label, mutate, pattern] of hookCases) {
    const doc = JSON.parse(resolve(originalHooks));
    mutate(doc);
    fs.writeFileSync(hooksFile, JSON.stringify(doc, null, 2));
    const result = run(['--source', sourceDir, '--out', out, '--target', 'codex', '--check']);
    assert.equal(result.exitCode, 1, `${label}: exits 1`);
    assert.match(result.stderr, /differs: \.codex\/hooks\.json \(structural:/, `${label}: structural label`);
    assert.match(result.stderr, pattern, `${label}: names the failure`);
  }

  fs.writeFileSync(hooksFile, '{ not json\n');
  const broken = run(['--source', sourceDir, '--out', out, '--target', 'codex', '--check']);
  assert.equal(broken.exitCode, 1);
  assert.match(broken.stderr, /not valid JSON/);

  fs.writeFileSync(hooksFile, resolve(originalHooks));
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'codex', '--check']).exitCode, 0);
});

test('the CLI writes the Codex tree, is idempotent and --check follows an agent TOML', () => {
  requireRealSource();
  const out = tempDir();

  const first = run(['--source', sourceDir, '--out', out, '--target', 'codex']);
  assert.equal(first.exitCode, 0, first.stderr);
  assert.ok(fs.existsSync(path.join(out, '.codex/agents/zeus.toml')));
  assert.ok(fs.existsSync(path.join(out, 'AGENTS.md')));
  assert.ok(fs.existsSync(path.join(out, '.agents/skills/tdd-with-agents/SKILL.md')));
  assert.ok(!fs.existsSync(path.join(out, '.mcp.json')), 'no Claude Code artefact in a Codex bundle');
  assert.ok(!fs.existsSync(path.join(out, 'CLAUDE.md')));

  const checked = run(['--source', sourceDir, '--out', out, '--target', 'codex', '--check']);
  assert.equal(checked.exitCode, 0, checked.stderr);

  fs.appendFileSync(path.join(out, '.codex/agents/hermes.toml'), '\nhand edit\n');
  const drifted = run(['--source', sourceDir, '--out', out, '--target', 'codex', '--check']);
  assert.equal(drifted.exitCode, 1);
  assert.match(drifted.stderr, /differs: \.codex\/agents\/hermes\.toml/);

  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'codex']).exitCode, 0);
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'codex', '--check']).exitCode, 0);
});

test('--agents narrows the bundle, the catalogue mirror and the scoped instructions', () => {
  requireRealSource();
  const subset = buildCodex(buildIr(sourceDir, { agents: ['zeus', 'apollo'] }), {
    guard: readCodexGuardAssets(),
  });
  const agents = [...subset.files.keys()].filter((relPath) => relPath.startsWith(`${CODEX_AGENT_DIR}/`));
  assert.deepEqual(agents.sort(), ['.codex/agents/apollo.toml', '.codex/agents/zeus.toml']);
  assert.deepEqual(
    [...subset.files.keys()].filter((relPath) => relPath.startsWith('mcp-home/agents/')).sort(),
    ['mcp-home/agents/apollo.md', 'mcp-home/agents/zeus.md'],
  );
  assert.equal(subset.report.agentsMd.shared.length, 5, 'shared instructions are not agent-filtered');

  const withoutZeus = buildCodex(buildIr(sourceDir, { agents: ['hermes'] }), { guard: readCodexGuardAssets() });
  const body = /** @type {any} */ (
    JSON.parse(JSON.stringify(parse(/** @type {string} */ (withoutZeus.files.get('.codex/agents/hermes.toml')))))
  );
  assert.ok(!body.developer_instructions.includes('## zeus-anti-stall\n'), 'zeus rules stay with zeus');
  assert.ok(body.developer_instructions.includes('## backend-standards\n'), 'hermes keeps its own scoped rules');
});

test('the catalogue mirror keeps the YAML shape pantheon-resources parses', () => {
  const content = artifact('mcp-home/agents/hermes.md');
  const match = /^---\s*\n([\s\S]*?)\n---/.exec(content);
  assert.ok(match, 'frontmatter fence present');
  const data = /** @type {Record<string, unknown>} */ (yaml.load(/** @type {string} */ (match[1])) ?? {});
  assert.equal(data.name, 'hermes');
  assert.equal(typeof data.description, 'string');
  assert.notEqual(data.description, '');
});

test('a source without src/mcp/ emits no config, still ships the installer and warns', () => {
  const result = buildCodex(buildIr(edgeSourceDir), { guard: readCodexGuardAssets(), installer: readInstallerAsset() });
  assert.ok(!result.files.has('.codex/config.toml'));
  assert.ok(result.files.has(INSTALLER_PATH), 'the installer is not part of the MCP half');
  assert.ok(result.files.has('.codex/agents/edge-a.toml'), 'agents are still emitted');
  assert.ok(
    result.warnings.some((warning) => warning.includes('no src/mcp/')),
    'the missing bundle is announced, never papered over with a stub',
  );
  assert.equal(result.report.mcp.servers.length, 0);
});

test('the emitter graph never imports the parser and never reads the filesystem', () => {
  const seen = inspectEmitterGraph(path.join(repoRoot, 'src', 'emit', 'codex.mjs'), repoRoot);
  assert.ok(seen > 1, 'the import walk visited more than one module');
});

test('PORTABILITY.md records the measured ceiling, the rule statuses and the omissions', () => {
  const { reportText } = real();

  assert.match(reportText, /## a\) What degrades/);
  assert.match(reportText, /command policy is otherwise \*\*global\*\*/);
  assert.match(reportText, /profiles are now \*\*separate files\*\*/);
  assert.match(reportText, /## b\) `AGENTS\.md` against the 32 KiB ceiling/);
  assert.match(reportText, /## agent-return-format`/);
  assert.match(reportText, /## d\) Guard hook: payload verified, agent identity not/);
  assert.match(reportText, /Baseline measured: Codex \*\*0\.170\.0\*\*/);
  assert.match(reportText, /A hook without trust does not run/);
  assert.match(reportText, /bound to the\s+script hash/);
  assert.match(reportText, /`allowlist-only`/);
  assert.match(reportText, /### Melhoria pendente: binding automático/);
  assert.match(reportText, /turn_id/);
  assert.match(reportText, /Critério de aceitação/);
  assert.match(reportText, /`instrumented` with `--agent iris`; `prose-only` without a binding/);
  assert.doesNotMatch(reportText, /enforced-by-hook/, 'the false claim is gone');
  assert.match(reportText, /no `enforced-global` claim at all/);
  assert.match(reportText, /## Garantias e não-garantias/);
  assert.match(
    reportText,
    /\| Codex \| `sandbox_mode`\/`approval_policy` documentados; hooks exigem trust \| \*\*não observado\*\* \|/,
  );
  assert.doesNotMatch(reportText, /aplicada pelo host quando o host a suporta/, 'no tautological qualifier');
  assert.match(reportText, /Restrição por especialista é \*\*convenção de prompt\*\*/);
  assert.match(reportText, /## e\) Not emitted, and why/);
  assert.doesNotMatch(reportText, /\d{4}-\d{2}-\d{2}T\d{2}:/, 'no timestamps: idempotency');
});

test('the Codex bundle carries no secret and no credential-shaped value', () => {
  const { files } = real();
  const secret = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|BEGIN [A-Z ]*PRIVATE KEY)/;
  for (const [relPath, content] of files) {
    assert.doesNotMatch(content, secret, `${relPath}: credential-shaped value`);
  }
});
