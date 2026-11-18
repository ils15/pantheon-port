/**
 * S8 — zcode emitter: one `agents/<name>.md` per persona (user scope only), a
 * shared-instructions `AGENTS.md`, the compatibility skills tree, the JSON config
 * (MCP + hook), the command files, the adapter guard and the IR-only boundary.
 *
 * The per-agent definition file exists in this target — `~/.zcode/agents/
 * <name>.md`, Beta, user-level only — so each persona keeps its own prompt and
 * its own `tools` allowlist, and the installer is an explicit flag because the
 * host has no project-scope agent directory.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import yaml from 'js-yaml';
import { run } from '../src/cli.mjs';
import { buildZcode, renderAgentFile, renderCommand, renderZcodeAgentsMd } from '../src/emit/zcode.mjs';
import { readInstallerAsset } from '../src/emit/installer-assets.mjs';
import { INSTALLER_PATH, SETUP_SH_PATH } from '../src/emit/installer-wrap.mjs';
import { readZcodeGuardAssets } from '../src/emit/zcode-assets.mjs';
import { validateZcodeConfig } from '../src/emit/zcode-validate.mjs';
import { instructionId } from '../src/emit/instruction-id.mjs';
import { buildIr } from '../src/ir/build.mjs';
import {
  MCP_SERVERS,
  ZCODE_AGENT_DIR,
  ZCODE_AGENTS_MD,
  ZCODE_COMMAND_DIR,
  ZCODE_CONFIG_PATH,
  ZCODE_CORE_PATH,
  ZCODE_HOOK_PATH,
  ZCODE_SKILL_DIR,
  ZCODE_TOOL_ALLOWLIST,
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
/** @type {ReturnType<typeof buildZcode> | null} */
let built = null;

function real() {
  if (built === null || bundle === null) {
    requireRealSource();
    bundle = buildIr(sourceDir);
    built = buildZcode(bundle, { guard: readZcodeGuardAssets(), installer: readInstallerAsset() });
  }
  return built;
}

/** @param {string} relPath */
function artifact(relPath) {
  const content = real().files.get(relPath);
  assert.ok(content !== undefined, `missing generated file ${relPath}`);
  return content;
}

/**
 * Frontmatter and body of one generated markdown file.
 *
 * @param {string} markdown
 * @returns {{data: Record<string, unknown>, body: string}}
 */
function splitFrontmatter(markdown) {
  const fence = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  assert.ok(fence, 'frontmatter fence');
  return { data: /** @type {Record<string, unknown>} */ (yaml.load(fence[1]) ?? {}), body: markdown.slice(fence[0].length) };
}

test('AGENTS.md carries the six shared blocks and nothing else', () => {
  const content = artifact(ZCODE_AGENTS_MD);
  const instructions = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).instructions;
  const shared = instructions.filter((instruction) => !instruction.file.startsWith('zeus-'));

  assert.equal(shared.length, 6);
  assert.equal(content.startsWith(`## ${instructionId(shared[0].file)}\n`), true, 'first block is a shared instruction');
  assert.equal(content.startsWith('## '), true, 'no frontmatter fence: AGENTS.md starts with a heading');

  assert.doesNotMatch(content, /^## Agentes$/m, 'no persona section');
  assert.doesNotMatch(content, /^### `/m, 'no persona heading of any kind');

  const ids = shared.map((instruction) => instructionId(instruction.file));
  assert.ok(content.startsWith(`## ${ids[0]}\n`), 'the file opens with the first shared block');
  let offset = 0;
  for (const id of ids) {
    const match = new RegExp(`^## ${id}$`, 'm').exec(content.slice(offset));
    assert.ok(match !== null, `${id}: block present and in reader order`);
    offset += match.index + match[0].length;
  }

  const bytes = Buffer.byteLength(content, 'utf8');
  assert.ok(bytes < 20000, `AGENTS.md is ${bytes} bytes, over the 20 000-byte ceiling`);

  const reported = real().report.agentsMd;
  assert.equal(reported.chars, content.length, 'the report measures the emitted file');
  assert.equal(reported.tokens, Math.round(content.length / 4), 'tokens are chars / 4, rounded once');
  assert.equal(reported.shared.length, 6);
});

test('every persona is an agents/<name>.md with camelCase name and description', () => {
  const { files } = real();
  const agents = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents;
  const emitted = [...files.keys()].filter((relPath) => relPath.startsWith(`${ZCODE_AGENT_DIR}/`) && relPath.endsWith('.md'));

  assert.equal(agents.length, 14);
  assert.equal(emitted.length, 14, 'one file per persona');
  assert.deepEqual(
    emitted.sort(),
    AGENT_IDS.map((id) => `${ZCODE_AGENT_DIR}/${id}.md`).sort(),
    'file names follow the agent ids',
  );

  for (const { id, ir } of agents) {
    const { data, body } = splitFrontmatter(artifact(`${ZCODE_AGENT_DIR}/${id}.md`));
    assert.deepEqual(Object.keys(data), ['name', 'description', 'tools'], `${id}: only name, description, tools`);
    assert.equal(data.name, ir.name, `${id}: name is the source one`);
    assert.equal(data.description, ir.description, `${id}: description is the source one`);

    const sourceBody = (ir.body.startsWith('\n') ? ir.body.slice(1) : ir.body).trimEnd();
    const reversed = body
      .replace(/`Task\(/g, '`task(')
      .replace(/`Task`/g, '`task`')
      .replace(/`Bash`/g, '`execute`');
    assert.ok(reversed.includes(sourceBody), `${id}: body is preserved apart from the rewrite table`);
  }
});

test('the tools allowlist uses only the verified zcode tool names', () => {
  const agents = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents;

  for (const { id, ir } of agents) {
    const { data } = splitFrontmatter(artifact(`${ZCODE_AGENT_DIR}/${id}.md`));
    const tools = String(data.tools).split(', ');
    for (const token of tools) {
      assert.ok(ZCODE_TOOL_ALLOWLIST.includes(token), `${id}: ${token} is not a confirmed zcode tool name`);
    }
    assert.equal(new Set(tools).size, tools.length, `${id}: no duplicate token`);

    // The list is exhaustive, so it must follow the capabilities exactly.
    const expected = [];
    if (ir.capabilities.fsRead) expected.push('Read', 'Grep', 'Glob');
    if (ir.capabilities.fsWrite) expected.push('Write', 'Edit');
    if (ir.capabilities.execShell) expected.push('Bash');
    if (ir.capabilities.netFetch) expected.push('WebFetch');
    const ordered = ZCODE_TOOL_ALLOWLIST.filter((token) => expected.includes(token));
    assert.deepEqual(tools, ordered, `${id}: allowlist derives from the capabilities`);
  }

  assert.ok(!ZCODE_TOOL_ALLOWLIST.includes('Agent'), 'no invented delegation tool name');
  const apollo = splitFrontmatter(artifact(`${ZCODE_AGENT_DIR}/apollo.md`));
  assert.deepEqual(String(apollo.data.tools).split(', '), ['Read', 'Grep', 'Glob', 'WebFetch'], 'read-only scout loses write and shell');
});

test('the zeus-* instruction files live only inside agents/zeus.md', () => {
  const scoped = /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).instructions.filter((instruction) =>
    instruction.file.startsWith('zeus-'),
  );
  assert.equal(scoped.length, 5);

  const agentsMd = artifact(ZCODE_AGENTS_MD);
  for (const instruction of scoped) {
    assert.doesNotMatch(agentsMd, new RegExp(`^## ${instructionId(instruction.file)}$`, 'm'), `${instruction.file}: not in AGENTS.md`);
  }

  const zeus = artifact(`${ZCODE_AGENT_DIR}/zeus.md`);
  for (const instruction of scoped) {
    assert.ok(zeus.includes(`## ${instructionId(instruction.file)}\n`), `${instruction.file}: heading in zeus.md`);
    assert.ok(zeus.includes(instruction.body.trimEnd()), `${instruction.file}: body in zeus.md`);
  }

  for (const id of AGENT_IDS) {
    if (id === 'zeus') continue;
    const other = artifact(`${ZCODE_AGENT_DIR}/${id}.md`);
    for (const instruction of scoped) {
      assert.ok(
        !other.includes(instruction.body.trimEnd().slice(0, 60)),
        `${id}: must not carry ${instruction.file}`,
      );
    }
  }
  const zeusEntry = real().report.agents.find((agent) => agent.id === 'zeus');
  assert.equal(zeusEntry?.zeusInstructions, 5);
});

test('renderZcodeAgentsMd and renderAgentFile are deterministic', () => {
  const first = renderZcodeAgentsMd([{ file: 'a.instructions.md', body: 'body a' }]);
  const second = renderZcodeAgentsMd([{ file: 'a.instructions.md', body: 'body a' }]);
  assert.equal(first, second);
  assert.equal(first, '## a\n\nbody a\n');

  const agent = { id: 'x', name: 'x', description: 'd', body: '\nbody x\n', bodyStartLine: 4 };
  const file = renderAgentFile(/** @type {any} */ (agent), 'body x', ['Read', 'Grep'], []);
  assert.equal(file, '---\nname: x\ndescription: d\ntools: Read, Grep\n---\n\nbody x\n');

  const withoutTools = renderAgentFile(/** @type {any} */ (agent), 'body x', [], []);
  assert.doesNotMatch(withoutTools, /^tools:/m, 'an empty capability set writes no tools key');
});

test('a command that declares an argument hint keeps it, and nothing invents one', () => {
  const base = { id: 'demo', description: 'Demo', agent: 'zeus', body: '\nUse $ARGUMENTS.\n', bodyStartLine: 4, unknownKeys: [] };
  const withHint = renderCommand({ ...base, argumentHint: '<file-path>' }, base.body);
  assert.match(withHint, /^argument-hint: "<file-path>"$/m);
  assert.match(withHint, /^description: Demo$/m);

  const withoutHint = renderCommand({ ...base, argumentHint: null }, base.body);
  assert.doesNotMatch(withoutHint, /^argument-hint:/m);
  assert.match(withoutHint, /> \*\*Runs as:\*\* `zeus`/);
  assert.match(withoutHint, /Use \$ARGUMENTS\./);
});

test('skills keep the source path and format, references included', () => {
  const { files, report } = real();
  assert.equal(report.skills.length, 25);
  const skillDocs = [...files.keys()].filter((relPath) => relPath.endsWith('/SKILL.md') && relPath.startsWith(`${ZCODE_SKILL_DIR}/`));
  assert.equal(skillDocs.length, 25);

  assert.equal(
    files.get(`${ZCODE_SKILL_DIR}/tdd-with-agents/SKILL.md`),
    fs.readFileSync(path.join(sourceDir, 'src/skills/tdd-with-agents/SKILL.md'), 'utf8'),
  );
  assert.ok(files.has(`${ZCODE_SKILL_DIR}/tdd-with-agents/references/testing-by-layer.md`));

  assert.ok(![...files.keys()].some((relPath) => relPath.startsWith('.zcode/skills/')), 'no duplicate skill root');
  assert.ok(!files.has('.agents/mcp.json'), '.agents must not carry a second MCP truth');
  assert.ok(!files.has('.zcode/mcp.json'));
});

test('config.json declares the two stdio servers and one PreToolUse process hook', () => {
  const content = artifact(ZCODE_CONFIG_PATH);
  const parsed = JSON.parse(content);

  assert.deepEqual(Object.keys(parsed), ['mcp', 'hooks']);
  assert.deepEqual(Object.keys(parsed.mcp.servers).sort(), ['pantheon-memory', 'pantheon-resources']);
  for (const [name, server] of Object.entries(parsed.mcp.servers)) {
    assert.deepEqual(Object.keys(/** @type {any} */ (server)).sort(), ['args', 'command', 'env'], `${name}: no type, no cwd`);
    assert.match(/** @type {any} */ (server).command, /^\$\{PANTHEON_BUNDLE_ROOT\}\/mcp\/venv\/bin\/python3$/);
    const file = MCP_SERVERS.find((entry) => entry.name === name)?.file;
    assert.deepEqual(/** @type {any} */ (server).args, [`\${PANTHEON_BUNDLE_ROOT}/mcp/servers/${file}`]);
    assert.deepEqual(/** @type {any} */ (server).env, {
      PANTHEON_HOME: '${PANTHEON_BUNDLE_ROOT}/mcp-home',
      PANTHEON_PROJECT: '${PANTHEON_BUNDLE_ROOT}',
    });
  }

  assert.equal(parsed.hooks.enabled, true);
  const group = parsed.hooks.events.PreToolUse[0];
  assert.equal(group.matcher, 'Bash|Write|Edit');
  const handler = group.hooks[0];
  assert.equal(handler.type, 'process');
  assert.equal(handler.command, 'node');
  assert.deepEqual(handler.args, ['${PANTHEON_BUNDLE_ROOT}/.zcode/hooks/guard-zcode.mjs']);
  assert.equal(typeof handler.timeoutMs, 'number');

  assert.deepEqual(validateZcodeConfig(content), []);
  assert.deepEqual(validateZcodeConfig(content, content), []);
});

test('config.json is JSON: no comment marker anywhere in the document', () => {
  const content = artifact(ZCODE_CONFIG_PATH);
  assert.doesNotMatch(content, /\/\//, 'no line comment and no doubled slash');
  assert.doesNotMatch(content, /\/\*/, 'no block comment');
  assert.doesNotThrow(() => JSON.parse(content));
});

test('command files keep description, drop agent, and name the persona in the body', () => {
  const { files, report } = real();
  assert.equal(report.commands.length, 8);

  for (const { ir: command } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).commands) {
    const relPath = `${ZCODE_COMMAND_DIR}/${command.id}.md`;
    const content = files.get(relPath);
    assert.ok(content !== undefined, `${relPath}: emitted`);
    const fence = /^---\n([\s\S]*?)\n---\n/.exec(content);
    assert.ok(fence, `${relPath}: frontmatter fence`);
    const data = /** @type {Record<string, unknown>} */ (yaml.load(fence[1]) ?? {});
    assert.deepEqual(Object.keys(data), ['description'], `${relPath}: only description`);
    assert.equal(data.description, command.description);
    assert.doesNotMatch(content, /^argument-hint:/m, `${relPath}: no invented argument hint`);
    assert.ok(content.includes('> **Runs as:**'), `${relPath}: persona named in the body`);
    if (command.agent !== '') assert.ok(content.includes(`\`${command.agent}\``), `${relPath}: source agent preserved`);
    if (command.body.includes('$ARGUMENTS')) assert.ok(content.includes('$ARGUMENTS'), `${relPath}: argument placeholder kept`);
  }
});

test('the hook bundle is the shared matrix plus a normaliser, never a copy of the rules', () => {
  const { files } = real();
  assert.equal(
    files.get(ZCODE_CORE_PATH),
    fs.readFileSync(path.join(repoRoot, 'src/assets/pantheon-guard.mjs'), 'utf8'),
    'the core guard is copied byte for byte',
  );
  const adapter = files.get(ZCODE_HOOK_PATH);
  assert.ok(adapter !== undefined);
  assert.match(adapter, /import \{ decide \} from '\.\/pantheon-guard\.mjs';/);
  assert.match(adapter, /tool_input/, 'the adapter normalises the payload');
  assert.doesNotMatch(adapter, /MNEMOSYNE_WRITE_ROOTS/, 'the rule tables must not be duplicated');
  assert.match(adapter, /PANTHEON_GUARD_AGENT/);
});

test('the emitted adapter passes its own matrix in the generated bundle', () => {
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'zcode']).exitCode, 0);

  const adapter = path.join(out, ZCODE_HOOK_PATH);
  const selfTest = spawnSync(process.execPath, [adapter, '--self-test'], { encoding: 'utf8' });
  assert.equal(selfTest.status, 0, selfTest.stdout + selfTest.stderr);
  assert.match(selfTest.stdout, /25 passed, 0 failed/);

  const payload = JSON.stringify({
    session_id: 'session-123',
    transcript_path: null,
    cwd: '/workspace/demo',
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: 'ls' },
    tool_use_id: 'tool-123',
  });

  const blocked = spawnSync(process.execPath, [adapter, '--agent', 'apollo'], { input: payload, encoding: 'utf8' });
  assert.equal(blocked.status, 2, 'exit 2 is the documented blocking shortcut');
  assert.match(blocked.stderr, /PANTHEON_GUARD: apollo é read-only/);
  const decision = JSON.parse(blocked.stdout);
  assert.equal(decision.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.equal(decision.hookSpecificOutput.permissionDecision, 'deny');
  assert.match(decision.hookSpecificOutput.permissionDecisionReason, /read-only/);

  const unbound = spawnSync(process.execPath, [adapter], { input: payload, encoding: 'utf8' });
  assert.equal(unbound.status, 0);
  assert.equal(unbound.stdout, '', 'an allow writes nothing to stdout');
  assert.match(unbound.stderr, /agent_type ausente/);
});

test('setup.sh forwards to the installer and --print resolves the config without side effects', () => {
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'zcode']).exitCode, 0);
  const script = path.join(out, SETUP_SH_PATH);
  assert.ok(fs.existsSync(path.join(out, INSTALLER_PATH)), 'the shared installer ships');

  const syntax = spawnSync('sh', ['-n', script], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);

  const configFile = path.join(out, ZCODE_CONFIG_PATH);
  const before = fs.readFileSync(configFile, 'utf8');
  const printed = spawnSync('sh', [script, '--print'], { encoding: 'utf8' });
  assert.equal(printed.status, 0, printed.stderr);
  assert.doesNotMatch(printed.stdout, /\$\{PANTHEON_BUNDLE_ROOT\}/, 'no placeholder survives');
  assert.ok(printed.stdout.includes(`${out}/mcp/venv/bin/python3`), 'absolute interpreter');
  assert.doesNotThrow(() => JSON.parse(printed.stdout), 'the printed document is JSON');
  assert.equal(fs.readFileSync(configFile, 'utf8'), before, '--print rewrites nothing');
  assert.ok(!fs.existsSync(path.join(out, 'mcp/venv')), '--print creates no venv');

  // The hook only runs from user scope: the installer prints the constraint and
  // never writes outside the bundle without a flag.
  const ran = spawnSync('sh', [script, '--dry-run'], { encoding: 'utf8' });
  assert.equal(ran.status, 0, ran.stderr);
  assert.match(ran.stderr, /--install-agents not given/);
  assert.ok(!fs.existsSync(path.join(out, 'mcp/venv')), '--dry-run creates no venv');
});

test('--install-agents copies the personas into ZCODE_HOME, backfilling a .bak first', () => {
  requireRealSource();
  const out = tempDir();
  const home = tempDir('pantheon-zcode-home-');
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'zcode']).exitCode, 0);
  const script = path.join(out, SETUP_SH_PATH);
  const env = { ...process.env, ZCODE_HOME: home };

  // Without the flag the home directory is not touched at all: the venv "python3"
  // is stubbed so the rest of the script can finish without a real install.
  const venvPython = path.join(out, 'mcp/venv/bin/python3');
  fs.mkdirSync(path.dirname(venvPython), { recursive: true });
  fs.writeFileSync(venvPython, '#!/bin/sh\nexit 0\n');
  fs.chmodSync(venvPython, 0o755);

  const withoutFlag = spawnSync('sh', [script], { encoding: 'utf8', env });
  assert.equal(withoutFlag.status, 0, withoutFlag.stderr);
  assert.ok(!fs.existsSync(path.join(home, 'agents')), 'no home write without --install-agents');
  assert.match(withoutFlag.stderr, /agent definitions were not installed/);

  const dryRun = spawnSync('sh', [script, '--install-agents', '--dry-run'], { encoding: 'utf8', env });
  assert.equal(dryRun.status, 0, dryRun.stderr);
  assert.match(dryRun.stderr, new RegExp(`would write ${home}/agents/zeus\\.md`));
  assert.match(dryRun.stderr, /dry run — nothing was written/);
  assert.ok(!fs.existsSync(path.join(home, 'agents')), '--dry-run writes nothing');

  // A pre-existing definition is backed up before it is replaced.
  const target = path.join(home, 'agents');
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'apollo.md'), 'hand-written\n');

  const installed = spawnSync('sh', [script, '--install-agents'], { encoding: 'utf8', env });
  assert.equal(installed.status, 0, installed.stderr);
  assert.deepEqual(
    fs.readdirSync(path.join(home, 'agents')).filter((name) => !name.endsWith('.bak')).sort(),
    AGENT_IDS.map((id) => `${id}.md`).sort(),
    'every persona landed in the host directory',
  );
  assert.equal(fs.readFileSync(path.join(target, 'apollo.md.bak'), 'utf8'), 'hand-written\n', 'the overwritten file is backed up');
  assert.equal(
    fs.readFileSync(path.join(target, 'apollo.md'), 'utf8'),
    fs.readFileSync(path.join(out, 'agents/apollo.md'), 'utf8'),
    'the installed file is the bundle file',
  );
  assert.match(installed.stderr, /14 agent definition\(s\) installed/);
});

test('a bundle path with a quote is escaped, so the resolved config still parses', () => {
  requireRealSource();
  // JSON has no comment syntax and no raw strings: the installer has to escape
  // the quote instead of writing a document the host cannot load.
  const hostile = path.join(tempDir(), 'bundle"quoted');
  assert.equal(run(['--source', sourceDir, '--out', hostile, '--target', 'zcode']).exitCode, 0);

  const configFile = path.join(hostile, ZCODE_CONFIG_PATH);
  const template = fs.readFileSync(configFile, 'utf8');
  const stub = path.join(tempDir('pantheon-stub-'), 'python3');
  fs.writeFileSync(
    stub,
    [
      '#!/bin/sh',
      'if [ "$1" = "-m" ] && [ "$2" = "venv" ]; then',
      '  mkdir -p "$3/bin"',
      '  printf \'#!/bin/sh\\nexit 0\\n\' > "$3/bin/python3"',
      '  chmod +x "$3/bin/python3"',
      '  exit 0',
      'fi',
      'if [ "$1" = "-c" ]; then echo "3.12.0"; fi',
      'exit 0',
      '',
    ].join('\n'),
  );
  fs.chmodSync(stub, 0o755);

  const result = spawnSync(process.execPath, [path.join(hostile, INSTALLER_PATH)], {
    encoding: 'utf8',
    env: { ...process.env, PANTHEON_PYTHON: stub },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.notEqual(fs.readFileSync(configFile, 'utf8'), template, 'the template was resolved');

  const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
  const command = parsed.mcp.servers['pantheon-memory'].command;
  assert.equal(command, `${hostile}/mcp/venv/bin/python3`, 'the quote survived in the emitted path');
  assert.ok(
    fs.readFileSync(configFile, 'utf8').includes('bundle\\"quoted'),
    'the raw document carries the escaped quote',
  );
});

test('--check accepts a resolved config and rejects the field that broke', () => {
  requireRealSource();
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'zcode']).exitCode, 0);

  const configFile = path.join(out, ZCODE_CONFIG_PATH);
  const original = fs.readFileSync(configFile, 'utf8');
  const resolve = (/** @type {string} */ text) => text.replaceAll('${PANTHEON_BUNDLE_ROOT}', out);
  fs.writeFileSync(configFile, resolve(original));

  const checked = run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']);
  assert.equal(checked.exitCode, 0, checked.stderr);
  assert.match(checked.stdout, /no drift/);

  /** @type {[string, (doc: any) => void, RegExp][]} */
  const cases = [
    [
      'forbidden type',
      (doc) => {
        doc.mcp.servers['pantheon-memory'].type = 'stdio';
      },
      /mcp\.servers\.pantheon-memory\.type is forbidden/,
    ],
    [
      'extra server',
      (doc) => {
        doc.mcp.servers.phantom = { command: `${out}/mcp/venv/bin/python3`, args: [`${out}/mcp/servers/x.py`], env: { PANTHEON_HOME: out, PANTHEON_PROJECT: out } };
      },
      /mcp\.servers\.phantom is an unexpected server/,
    ],
    [
      'cwd is not a recognised key',
      (doc) => {
        doc.mcp.servers['pantheon-memory'].cwd = '/tmp';
      },
      /mcp\.servers\.pantheon-memory\.cwd is not a recognised key/,
    ],
    [
      'unknown top-level key',
      (doc) => {
        doc.features = { telemetry: false };
      },
      /top-level key features is not recognised/,
    ],
    [
      'hooks disabled',
      (doc) => {
        doc.hooks.enabled = false;
      },
      /hooks\.enabled must be true/,
    ],
    [
      'matcher loses the write alias',
      (doc) => {
        doc.hooks.events.PreToolUse[0].matcher = 'Bash';
      },
      /matcher must cover Write/,
    ],
    [
      'handler type is a shell command',
      (doc) => {
        doc.hooks.events.PreToolUse[0].hooks[0].type = 'command';
      },
      /type must be "process"/,
    ],
    [
      'foreign hook path',
      (doc) => {
        doc.hooks.events.PreToolUse[0].hooks[0].args = ['other.mjs'];
      },
      /args\[0\] must end with \.zcode\/hooks\/guard-zcode\.mjs/,
    ],
  ];

  for (const [label, mutate, pattern] of cases) {
    const doc = JSON.parse(resolve(original));
    mutate(doc);
    fs.writeFileSync(configFile, JSON.stringify(doc, null, 2));
    const result = run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']);
    assert.equal(result.exitCode, 1, `${label}: exits 1`);
    assert.match(result.stderr, /differs: \.zcode\/config\.json \(structural:/, `${label}: structural label`);
    assert.match(result.stderr, pattern, `${label}: names the failing field`);
  }

  // A deleted `mcp` section is drift, not "this source has no servers": the
  // check compares the section set against the template the emitter produced.
  fs.writeFileSync(configFile, JSON.stringify({ hooks: JSON.parse(resolve(original)).hooks }, null, 2));
  const stripped = run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']);
  assert.equal(stripped.exitCode, 1);
  assert.match(stripped.stderr, /top-level key mcp is missing/);

  fs.writeFileSync(configFile, '{ not json\n');
  const broken = run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']);
  assert.equal(broken.exitCode, 1);
  assert.match(broken.stderr, /not valid JSON/);

  fs.writeFileSync(configFile, resolve(original));
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']).exitCode, 0);
});

test('the CLI writes the zcode tree, is idempotent and --check follows an artifact', () => {
  requireRealSource();
  const out = tempDir();

  const first = run(['--source', sourceDir, '--out', out, '--target', 'zcode']);
  assert.equal(first.exitCode, 0, first.stderr);
  assert.ok(fs.existsSync(path.join(out, ZCODE_AGENTS_MD)));
  assert.ok(fs.existsSync(path.join(out, ZCODE_CONFIG_PATH)));
  assert.ok(fs.existsSync(path.join(out, `${ZCODE_SKILL_DIR}/tdd-with-agents/SKILL.md`)));
  assert.ok(fs.existsSync(path.join(out, `${ZCODE_COMMAND_DIR}/pantheon-focus.md`)));
  assert.ok(fs.existsSync(path.join(out, `${ZCODE_AGENT_DIR}/zeus.md`)));
  assert.equal(fs.readdirSync(path.join(out, ZCODE_AGENT_DIR)).length, 14, 'agents/ holds one file per persona');
  assert.ok(!fs.existsSync(path.join(out, 'CLAUDE.md')), 'the target does not read CLAUDE.md');
  assert.ok(!fs.existsSync(path.join(out, '.claude')), 'no Claude Code artefact');

  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']).exitCode, 0);

  fs.appendFileSync(path.join(out, ZCODE_AGENTS_MD), '\nhand edit\n');
  const drifted = run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']);
  assert.equal(drifted.exitCode, 1);
  assert.match(drifted.stderr, /differs: AGENTS\.md/);

  // `--check` covers the persona payload too, not only the shared file.
  fs.appendFileSync(path.join(out, `${ZCODE_AGENT_DIR}/apollo.md`), '\nhand edit\n');
  const agentDrift = run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']);
  assert.equal(agentDrift.exitCode, 1);
  assert.match(agentDrift.stderr, /differs: agents\/apollo\.md/);

  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'zcode']).exitCode, 0);
  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'zcode', '--check']).exitCode, 0);
});

test('--agents narrows the agent files, keeps the shared blocks and the zeus scope', () => {
  requireRealSource();
  const subset = buildZcode(buildIr(sourceDir, { agents: ['zeus', 'apollo'] }), { guard: readZcodeGuardAssets() });
  const agentFiles = [...subset.files.keys()].filter((relPath) => relPath.startsWith(`${ZCODE_AGENT_DIR}/`));
  assert.deepEqual(agentFiles.sort(), [`${ZCODE_AGENT_DIR}/apollo.md`, `${ZCODE_AGENT_DIR}/zeus.md`]);
  const agentsMd = /** @type {string} */ (subset.files.get(ZCODE_AGENTS_MD));
  assert.equal(agentsMd.includes('apollo'), false, 'the shared file never carries a persona');
  assert.equal(subset.report.agentsMd.shared.length, 6, 'shared instructions are not agent-filtered');
  assert.equal(subset.report.agents.length, 2);

  const withoutZeus = buildZcode(buildIr(sourceDir, { agents: ['hermes'] }), { guard: readZcodeGuardAssets() });
  const zeusFile = /** @type {string} */ (withoutZeus.files.get(`${ZCODE_AGENT_DIR}/hermes.md`));
  assert.doesNotMatch(zeusFile, /^## zeus-/m, 'only zeus.md carries the zeus-* blocks');
  assert.match(withoutZeus.reportText, /was not part of this bundle/);
});

test('a source without src/mcp/ emits a hook-only config, the shared installer and a warning', () => {
  const result = buildZcode(buildIr(edgeSourceDir), { guard: readZcodeGuardAssets(), installer: readInstallerAsset() });
  const content = /** @type {string} */ (result.files.get(ZCODE_CONFIG_PATH));
  const parsed = JSON.parse(content);
  assert.deepEqual(Object.keys(parsed), ['hooks'], 'no mcp section without servers');
  assert.equal(parsed.hooks.events.PreToolUse[0].hooks[0].command, 'node');
  assert.ok(result.files.has(ZCODE_HOOK_PATH), 'the guard still ships');
  assert.ok(result.files.has(`${ZCODE_AGENT_DIR}/edge-a.md`), 'the personas still ship');
  const edgeAgent = splitFrontmatter(/** @type {string} */ (result.files.get(`${ZCODE_AGENT_DIR}/edge-a.md`)));
  assert.deepEqual(Object.keys(edgeAgent.data), ['name', 'description'], 'no tools key without a permission map');

  // The installer is not part of the MCP half: it ships once, from the shared
  // asset, and decides the venv step from what the bundle actually contains.
  assert.equal(result.files.get(INSTALLER_PATH), readInstallerAsset());
  assert.match(/** @type {string} */ (result.files.get(INSTALLER_PATH)), /--install-agents/);

  assert.ok(
    result.warnings.some((warning) => warning.includes('no src/mcp/')),
    'the missing bundle is announced, never papered over with a stub',
  );
});

test('the emitter graph never imports the parser and never reads the filesystem', () => {
  const seen = inspectEmitterGraph(path.join(repoRoot, 'src', 'emit', 'zcode.mjs'), repoRoot);
  assert.ok(seen > 1, 'the import walk visited more than one module');
});

test('PORTABILITY.md records the measured cost, the user-level scope and the omission list', () => {
  const { reportText, report } = real();

  assert.match(reportText, /## Garantias e não-garantias/);
  assert.match(
    reportText,
    /\| zcode \| allow\/ask\/deny na config; hooks de projeto ignorados \| \*\*não observado\*\* \|/,
  );
  assert.doesNotMatch(reportText, /aplicada pelo host quando o host a suporta/, 'no tautological qualifier');
  assert.match(reportText, /the list is documented by the host as exhaustive/);
  assert.match(reportText, /documented\s+restriction — not a hint — with application in the host \*\*not observed\*\*/);
  assert.match(reportText, /Restrição por especialista[^\n]*é \*\*convenção de prompt\*\*/);
  assert.match(reportText, /## b\) `AGENTS\.md` cost, measured/);
  assert.match(reportText, new RegExp(`\\| \\*\\*\`AGENTS\\.md\` total\\*\\* \\| \\*\\*${report.agentsMd.chars}\\*\\* \\|`));
  assert.match(reportText, /a `tools` list removes a \*\*whole tool\*\*/);

  assert.match(reportText, /## c\) Agent files and their user-level-only scope/, 'the per-agent artifact is reported');
  assert.match(reportText, /user scope|user-level/, 'the scope is user-level only');
  assert.match(reportText, /\$\{ZCODE_HOME:-\$HOME\/\.zcode\}\/agents\//, 'the install target is named');
  assert.match(reportText, /setup\.sh --install-agents/);
  assert.match(reportText, /### Tool names: verified, and emitted only where verified/);
  assert.match(reportText, /`zcode\.z\.ai\/en\/docs\/subagents`, “Tools and MCP”/);
  assert.match(reportText, /apps\/zcode-cli\/docs\/usage\/04-tools\.md/);
  assert.match(reportText, /Not emitted:\*\* the `delegate` capability/);

  assert.match(reportText, /config_project_hooks_ignored/);
  assert.match(reportText, /`instrumented` with an explicit binding; `prose-only` without one/);
  assert.doesNotMatch(reportText, /enforced-global claim\b(?! at all)/);
  assert.match(reportText, /nothing in this bundle makes an `enforced-global` claim/i);
  assert.match(reportText, /No size limit is documented/);
  assert.match(reportText, /not in the source — not invented/);
  assert.doesNotMatch(reportText, /\d{4}-\d{2}-\d{2}T\d{2}:/, 'no timestamps: idempotency');

  for (const agent of report.agents) {
    assert.ok(reportText.includes(`| \`${agent.id}\` |`), `${agent.id}: listed as an agent file`);
  }
});

test('the zcode bundle carries no secret and no credential-shaped value', () => {
  const { files } = real();
  const secret = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|BEGIN [A-Z ]*PRIVATE KEY)/;
  for (const [relPath, content] of files) {
    assert.doesNotMatch(content, secret, `${relPath}: credential-shaped value`);
  }
});
