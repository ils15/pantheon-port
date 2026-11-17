/**
 * S4 — MCP bundle: copied servers, catalogue mirror, bootstrap and template.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import yaml from 'js-yaml';
import { run } from '../src/cli.mjs';
import { buildClaudeCode } from '../src/emit/claude-code.mjs';
import {
  MCP_EXCLUDED_SERVERS,
  MCP_REQUIREMENTS_PACKAGES,
  MCP_REQUIREMENTS_REMOVED,
  MCP_SERVERS,
  MCP_SUPPORT_FILES,
} from '../src/vocab/tables.mjs';
import { requireRealSource, sourceDir, tempDir } from './helpers.mjs';

/** @type {ReturnType<typeof buildClaudeCode> | null} */
let built = null;

function real() {
  if (built === null) {
    requireRealSource();
    built = buildClaudeCode(sourceDir);
  }
  return built;
}

/** @param {string} relPath */
function artifact(relPath) {
  const content = real().files.get(relPath);
  assert.ok(content !== undefined, `missing generated file ${relPath}`);
  return content;
}

/** Write a tree once and return its root. */
function writtenTree() {
  const out = tempDir();
  const result = run(['--source', sourceDir, '--out', out]);
  assert.equal(result.exitCode, 0, result.stderr);
  return out;
}

/**
 * The exact frontmatter extraction `mcp_resources.py` performs: fence regex plus
 * `yaml.safe_load`. If this returns a map, the resource server can read it.
 *
 * @param {string} text
 * @returns {Record<string, unknown>}
 */
function parseLikeResources(text) {
  const match = /^---\s*\n([\s\S]*?)\n---/.exec(text);
  if (!match) return {};
  return /** @type {Record<string, unknown>} */ (yaml.load(match[1]) ?? {});
}

test('the bundle copies exactly the two servers and their local imports', () => {
  const { files } = real();
  const copied = [...files.keys()]
    .filter((relPath) => relPath.startsWith('mcp/servers/'))
    .map((relPath) => path.basename(relPath))
    .sort();

  const expected = [...MCP_SERVERS.map((server) => server.file), ...MCP_SUPPORT_FILES].sort();
  assert.deepEqual(copied, expected);

  for (const [name, relPath] of [
    ...MCP_SERVERS.map((server) => [server.file, `mcp/servers/${server.file}`]),
    ...MCP_SUPPORT_FILES.map((file) => [file, `mcp/servers/${file}`]),
  ]) {
    const sourceText = fs.readFileSync(path.join(sourceDir, 'src', 'mcp', /** @type {string} */ (name)), 'utf8');
    assert.equal(artifact(/** @type {string} */ (relPath)), sourceText, `${name}: copied byte for byte`);
  }

  for (const excluded of ['code_mode.py', 'mcp_persistence.py', 'pantheon_vision.py', 'install-mcp.mjs']) {
    assert.ok(!files.has(`mcp/servers/${excluded}`), `${excluded} must not ship`);
  }
});

test('requirements.txt pins the direct imports plus the two explicit pins', () => {
  const text = artifact('mcp/requirements.txt');
  const pins = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));

  assert.deepEqual(
    pins,
    MCP_REQUIREMENTS_PACKAGES.map((pkg) => `${pkg.name}==${pkg.pin}`),
    'exactly the packages this bundle installs, in table order',
  );
  const names = pins.map((pin) => pin.split('==')[0]);
  assert.deepEqual(names, [...names].sort(), 'pins stay in alphabetical order');

  const sourcePins = fs
    .readFileSync(path.join(sourceDir, 'src', 'mcp', 'requirements-mcp.txt'), 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));

  for (const pin of pins) {
    assert.ok(sourcePins.includes(pin), `${pin} is a verbatim source pin`);
  }

  for (const removed of MCP_REQUIREMENTS_REMOVED) {
    assert.ok(
      !pins.some((pin) => pin.startsWith(`${removed.name}==`)),
      `${removed.name} must not be installed`,
    );
  }
  assert.doesNotMatch(text, /^httpx==/m, 'the vision-only dependency is gone');

  assert.match(text, /^mcp==2\.2\.0$/m, 'the SDK pin is explicit');
  assert.match(text, /^pydantic-settings==2\.14\.2$/m, 'the settings pin is explicit');
  assert.match(text, /explicit on purpose/, 'the header explains the explicit pins');
});

test('setup.sh installs the generated file and the audit copy stays verbatim', () => {
  const { files } = real();
  const setup = artifact('mcp/setup.sh');

  assert.match(setup, /-r "\$script_dir\/requirements\.txt"/);
  assert.doesNotMatch(setup, /requirements-mcp\.txt/, 'setup installs the pruned file only');

  assert.equal(
    files.get('mcp/servers/requirements-mcp.txt'),
    fs.readFileSync(path.join(sourceDir, 'src', 'mcp', 'requirements-mcp.txt'), 'utf8'),
    'the faithful copy is still available for audit',
  );
});

test('mcp/README.md documents the removals and the structural --check', () => {
  const readme = artifact('mcp/README.md');

  for (const removed of MCP_REQUIREMENTS_REMOVED) {
    assert.ok(readme.includes(`\`${removed.name}\``), `${removed.name}: named in the removal table`);
  }
  assert.match(readme, /`mcp==2\.2\.0`/, 'mcp is documented as an explicit pin');
  assert.match(readme, /`pydantic-settings==2\.14\.2`/, 'pydantic-settings is an explicit pin');
  assert.doesNotMatch(readme, /`mcp` \| 2\.2\.0/, 'mcp is not listed as removed');
  assert.match(readme, /requirements-mcp\.txt/, 'the audit copy is explained');
  assert.match(readme, /structurally/, 'the .mcp.json exception is documented');
  assert.match(readme, /No `type`, no `cwd`, no extra server/);
});

test('the catalogue mirror reproduces the emitted agents and skills', () => {
  const { files } = real();
  const agentPaths = [...files.keys()].filter((relPath) => relPath.startsWith('.claude/agents/'));
  assert.ok(agentPaths.length > 0);
  for (const relPath of agentPaths) {
    const mirrored = `mcp-home/agents/${path.basename(relPath)}`;
    assert.equal(files.get(mirrored), files.get(relPath), `${mirrored}: mirrors the emitted agent`);
  }

  const skillPaths = [...files.keys()].filter(
    (relPath) => relPath.startsWith('.claude/skills/') && relPath.endsWith('/SKILL.md'),
  );
  assert.ok(skillPaths.length > 0);
  for (const relPath of skillPaths) {
    const id = relPath.slice('.claude/skills/'.length, -'/SKILL.md'.length);
    assert.equal(files.get(`mcp-home/skills/${id}/SKILL.md`), files.get(relPath), `${id}: mirrors the emitted skill`);
  }

  assert.equal(
    artifact('mcp-home/routing.yml'),
    fs.readFileSync(path.join(sourceDir, 'src', 'routing.yml'), 'utf8'),
    'routing.yml is copied from the source',
  );
});

test('the mirrored catalogue parses the way mcp_resources.py reads it', () => {
  const { files } = real();
  const agentMirrors = [...files.entries()].filter(([relPath]) => relPath.startsWith('mcp-home/agents/'));
  assert.equal(agentMirrors.length, 14);

  for (const [relPath, content] of agentMirrors) {
    const frontmatter = parseLikeResources(content);
    assert.equal(typeof frontmatter.name, 'string', `${relPath}: name is a string`);
    assert.equal(typeof frontmatter.description, 'string', `${relPath}: description is a string`);
    assert.ok(/** @type {string} */ (frontmatter.description).length > 0, `${relPath}: non-empty description`);
  }

  const skillMirrors = [...files.entries()].filter(
    ([relPath]) => relPath.startsWith('mcp-home/skills/') && relPath.endsWith('/SKILL.md'),
  );
  assert.ok(skillMirrors.length > 0);
  for (const [relPath, content] of skillMirrors) {
    const frontmatter = parseLikeResources(content);
    assert.equal(typeof frontmatter.name, 'string', `${relPath}: name is a string`);
    assert.equal(typeof frontmatter.description, 'string', `${relPath}: description is a string`);
  }
});

test('setup.sh is valid POSIX sh and --print resolves the bundle root without side effects', () => {
  const out = writtenTree();
  const script = path.join(out, 'mcp/setup.sh');

  const syntax = spawnSync('sh', ['-n', script], { encoding: 'utf8' });
  assert.equal(syntax.status, 0, syntax.stderr);

  const before = fs.readFileSync(path.join(out, '.mcp.json'), 'utf8');
  const printed = spawnSync('sh', [script, '--print'], { encoding: 'utf8' });
  assert.equal(printed.status, 0, printed.stderr);

  const resolved = JSON.parse(printed.stdout);
  assert.deepEqual(Object.keys(resolved.mcpServers).sort(), ['pantheon-memory', 'pantheon-resources']);
  for (const [name, server] of Object.entries(/** @type {Record<string, any>} */ (resolved.mcpServers))) {
    assert.equal(server.command, `${out}/mcp/venv/bin/python3`, `${name}: absolute interpreter`);
    assert.equal(server.args[0], `${out}/mcp/servers/${name === 'pantheon-memory' ? 'memory_mcp.py' : 'mcp_resources.py'}`, `${name}: absolute script`);
    assert.deepEqual(server.env, { PANTHEON_HOME: `${out}/mcp-home`, PANTHEON_PROJECT: out });
  }
  assert.doesNotMatch(printed.stdout, /\$\{PANTHEON_BUNDLE_ROOT\}/, 'no placeholder survives');

  assert.equal(fs.readFileSync(path.join(out, '.mcp.json'), 'utf8'), before, '--print rewrites nothing');
  assert.ok(!fs.existsSync(path.join(out, 'mcp/venv')), '--print creates no venv');
});

/**
 * A PATH with only the external tools `--print` needs, so a stray `python3`
 * lookup would fail the test.
 */
function minimalPath() {
  const bin = tempDir('pantheon-mcp-bin-');
  for (const tool of ['dirname', 'sed']) {
    const resolved = spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' });
    assert.equal(resolved.status, 0, `${tool} must exist for the test`);
    fs.symlinkSync(resolved.stdout.trim(), path.join(bin, tool));
  }
  return bin;
}

/** Absolute shell path: the restricted PATH cannot resolve `sh` itself. */
function shellPath() {
  const resolved = spawnSync('sh', ['-c', 'command -v sh'], { encoding: 'utf8' });
  assert.equal(resolved.status, 0);
  return resolved.stdout.trim();
}

test('setup.sh --print runs no interpreter, and a missing python3 fails loudly', () => {
  const out = writtenTree();
  const script = path.join(out, 'mcp/setup.sh');
  const env = { ...process.env, PATH: minimalPath() };
  const sh = shellPath();

  const printed = spawnSync(sh, [script, '--print'], { encoding: 'utf8', env });
  assert.equal(printed.status, 0, printed.stderr ?? '');
  assert.match(printed.stdout, /"mcpServers"/);

  const failed = spawnSync(sh, [script], { encoding: 'utf8', env });
  assert.equal(failed.status, 1, 'no python3 must stop the install');
  assert.match(failed.stderr ?? '', /python3 not found/);
  assert.ok(!fs.existsSync(path.join(out, 'mcp/venv')), 'nothing was installed');
});

test('PORTABILITY.md §e grades all five servers with the real reason', () => {
  const reportText = real().reportText;
  const section = reportText.slice(reportText.indexOf('## e) MCP servers'));
  assert.ok(section.length > 0, 'section e exists');

  for (const server of MCP_SERVERS) {
    const row = section.match(new RegExp(`^\\| \`${server.name}\` \\| (.+?) \\|`, 'm'));
    assert.ok(row, `${server.name}: row missing`);
    assert.equal(row[1], 'included', `${server.name}: included`);
  }
  for (const server of MCP_EXCLUDED_SERVERS) {
    const row = section.match(new RegExp(`^\\| \`${server.name}\` \\| (.+?) \\| (.+?) \\|$`, 'm'));
    assert.ok(row, `${server.name}: row missing`);
    assert.equal(row[1], 'excluded');
    assert.ok(/** @type {string} */ (row[2]).length > 20, `${server.name}: a real reason, not a placeholder`);
  }
  assert.match(section, /Python 3\.11\+/);
  assert.match(section, /setup\.sh/);
  assert.match(section, /self-service script execution/, 'code_mode reason is the approval gate');
  assert.match(section, /ai\.opencode\/sessionID/, 'persistence reason names the missing field');
  assert.match(section, /Zen endpoint/, 'vision reason names the endpoint dependency');
});

test('--check covers the MCP bundle and the catalogue mirror', () => {
  const out = writtenTree();
  for (const relPath of ['mcp/README.md', 'mcp-home/agents/iris.md', '.mcp.json', 'mcp/servers/memory_mcp.py']) {
    assert.ok(fs.existsSync(path.join(out, relPath)), `${relPath}: written`);
  }

  fs.appendFileSync(path.join(out, 'mcp/README.md'), 'hand edit\n');
  const checked = run(['--source', sourceDir, '--out', out, '--check']);
  assert.equal(checked.exitCode, 1);
  assert.match(checked.stderr, /differs: mcp\/README\.md/);

  assert.equal(run(['--source', sourceDir, '--out', out]).exitCode, 0);
  assert.equal(run(['--source', sourceDir, '--out', out, '--check']).exitCode, 0);
});

test('the bundle carries no secret and no credential-shaped value', () => {
  const { files } = real();
  const secret = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|BEGIN [A-Z ]*PRIVATE KEY)/;
  for (const [relPath, content] of files) {
    assert.doesNotMatch(content, secret, `${relPath}: credential-shaped value`);
  }
});
