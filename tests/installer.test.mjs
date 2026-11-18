/**
 * F5 — the shared install entry point.
 *
 * Everything here runs the real emitted installer against a synthetic bundle in
 * a temp directory, with `HOME`, `USERPROFILE`, `ZCODE_HOME`, `CODEX_HOME` and
 * `PANTHEON_PYTHON` overridden per spawn. The real user home is never read and
 * never written: every home-shaped variable points inside `mkdtemp`.
 *
 * No test needs Windows: `--platform win32` renders the Windows path table from
 * any host, which is exactly why the flag exists.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { renderSetupCmd, renderSetupSh } from '../src/emit/installer-wrap.mjs';
import { readInstallerAsset } from '../src/emit/installer-assets.mjs';
import { repoRoot, tempDir } from './helpers.mjs';

const PLACEHOLDER = '${PANTHEON_BUNDLE_ROOT}';

/** Every file the installer resolves, relative to the bundle root. */
const TARGETS = [
  '.mcp.json',
  '.agents/mcp_config.json',
  '.agents/hooks.json',
  '.codex/config.toml',
  '.codex/hooks.json',
  '.zcode/config.json',
];

/**
 * @param {string} out
 * @param {'posix'|'win32'} platform
 * @param {{home?: string, python?: string, zcodeHome?: string}} [extra]
 * @returns {NodeJS.ProcessEnv}
 */
function envFor(out, platform, extra = {}) {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env };
  delete env.PANTHEON_PYTHON;
  delete env.CODEX_HOME;
  delete env.ZCODE_HOME;
  env.HOME = extra.home ?? path.join(out, 'home');
  env.USERPROFILE = extra.home ?? path.join(out, 'home');
  env.ZCODE_HOME = extra.zcodeHome ?? path.join(out, 'home', '.zcode');
  env.CODEX_HOME = path.join(out, 'home', '.codex');
  if (platform === 'win32') env.USERPROFILE = extra.home ?? 'C:\\Users\\tester';
  if (extra.python !== undefined) env.PANTHEON_PYTHON = extra.python;
  return env;
}

/**
 * @param {string} relPath
 * @returns {string}
 */
function configText(relPath) {
  const command = `${PLACEHOLDER}/mcp/venv/bin/python3`;
  if (relPath === '.codex/config.toml') {
    return `[mcp_servers.sample]\ncommand = "${command}"\n`;
  }
  if (relPath === '.agents/hooks.json') {
    return `${JSON.stringify({ 'pantheon-guard': { PreToolUse: [{ hooks: [{ command: `node "${PLACEHOLDER}/.agents/hooks/guard.mjs"` }] }] } }, null, 2)}\n`;
  }
  if (relPath === '.zcode/config.json') {
    return `${JSON.stringify({ mcp: { servers: { sample: { command } } } }, null, 2)}\n`;
  }
  if (relPath === '.agents/mcp_config.json') {
    return `${JSON.stringify(
      { mcpServers: { 'pantheon-memory': { command, args: [`${PLACEHOLDER}/mcp/servers/memory_mcp.py`] } } },
      null,
      2,
    )}\n`;
  }
  return `${JSON.stringify({ mcpServers: { sample: { command } } }, null, 2)}\n`;
}

/**
 * A minimal bundle: the installer, both wrappers and the six resolvable files.
 *
 * @param {{mcp?: boolean, targets?: string[]}} [options]
 * @returns {string} bundle root
 */
function makeBundle(options = {}) {
  const root = tempDir('pantheon-installer-');
  fs.mkdirSync(path.join(root, 'install'), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, 'src', 'assets', 'installer.mjs'), path.join(root, 'install', 'setup.mjs'));
  fs.writeFileSync(path.join(root, 'setup.sh'), renderSetupSh());
  fs.writeFileSync(path.join(root, 'setup.cmd'), renderSetupCmd());
  for (const relPath of options.targets ?? TARGETS) {
    fs.mkdirSync(path.dirname(path.join(root, relPath)), { recursive: true });
    fs.writeFileSync(path.join(root, relPath), configText(relPath));
  }
  if (options.mcp === true) {
    fs.mkdirSync(path.join(root, 'mcp'), { recursive: true });
    fs.writeFileSync(path.join(root, 'mcp', 'requirements.txt'), 'fastmcp==2.12.4\n');
  }
  return root;
}

/**
 * @param {string} root
 * @param {string[]} [args]
 * @param {NodeJS.ProcessEnv} env
 * @returns {{status: number|null, stdout: string, stderr: string}}
 */
function runInstaller(root, args, env) {
  const result = spawnSync(process.execPath, [path.join(root, 'install', 'setup.mjs'), ...(args ?? [])], {
    encoding: 'utf8',
    env,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

/**
 * A POSIX stub interpreter: answers the version probe, creates a venv holding a
 * no-op python, and accepts the pip call. No network, no real install.
 *
 * @param {string} dir
 * @returns {string} absolute interpreter path
 */
function stubPython(dir) {
  const file = path.join(dir, 'stub-python');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    file,
    [
      '#!/bin/sh',
      'if [ "$1" = "-m" ] && [ "$2" = "venv" ]; then',
      '  mkdir -p "$3/bin"',
      "  printf '#!/bin/sh\\nexit 0\\n' > \"$3/bin/python3\"",
      '  chmod +x "$3/bin/python3"',
      '  exit 0',
      'fi',
      'if [ "$1" = "-c" ]; then echo "3.12.0"; exit 0; fi',
      'exit 0',
      '',
    ].join('\n'),
  );
  fs.chmodSync(file, 0o755);
  return file;
}

/**
 * @param {string} root
 * @returns {Map<string, string>}
 */
function hashTree(root) {
  /** @type {Map<string, string>} */
  const digests = new Map();
  const walk = (/** @type {string} */ dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) digests.set(full, createHash('sha256').update(fs.readFileSync(full)).digest('hex'));
    }
  };
  walk(root);
  return digests;
}

test('--platform posix --print resolves the POSIX interpreter and the host home', () => {
  const root = makeBundle();
  const env = envFor(root, 'posix');

  const printed = runInstaller(root, ['--platform', 'posix', '--print'], env);
  assert.equal(printed.status, 0, printed.stderr);
  assert.match(printed.stdout, /mcp\/venv\/bin\/python3/);
  assert.doesNotMatch(printed.stdout, /Scripts\/python\.exe/);
  assert.doesNotMatch(printed.stdout, /\$\{PANTHEON_BUNDLE_ROOT\}/, 'no placeholder survives');
  // On POSIX the installer uses os.homedir(), which Node derives from HOME.
  assert.ok(printed.stderr.includes(`user home ${env.HOME}`), 'os.homedir() is the POSIX home');
});

test('--platform win32 --print renders Scripts/python.exe and the USERPROFILE home', () => {
  const root = makeBundle();
  const env = envFor(root, 'win32', { home: 'C:\\Users\\tester' });

  const printed = runInstaller(root, ['--platform', 'win32', '--print'], env);
  assert.equal(printed.status, 0, printed.stderr);
  assert.match(printed.stdout, /mcp\/venv\/Scripts\/python\.exe/);
  assert.doesNotMatch(printed.stdout, /mcp\/venv\/bin\/python3/, 'the POSIX interpreter is rewritten');
  assert.match(printed.stderr, /user home C:\/Users\/tester/, 'USERPROFILE, normalized to forward slashes');
  assert.doesNotMatch(printed.stderr, new RegExp(os.homedir()), 'os.homedir() is not consulted on win32');
});

test('--print writes nothing in either platform', () => {
  const root = makeBundle({ mcp: true });
  for (const platform of ['posix', 'win32']) {
    const before = hashTree(root);
    const printed = runInstaller(root, ['--platform', platform, '--print'], envFor(root, platform));
    assert.equal(printed.status, 0, printed.stderr);
    assert.deepEqual(hashTree(root), before, `${platform}: --print changed bytes`);
    assert.ok(!fs.existsSync(path.join(root, 'mcp', 'venv')), `${platform}: --print created a venv`);
  }
});

test('--dry-run writes nothing and lists the plan', () => {
  const root = makeBundle({ mcp: true });
  const env = envFor(root, 'posix');
  const before = hashTree(root);

  const dry = runInstaller(root, ['--dry-run'], env);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stderr, /would rewrite \.codex\/config\.toml/);
  assert.match(dry.stderr, /--install-mcp not given/);
  assert.match(dry.stderr, /--install-agents not given/);
  assert.match(dry.stderr, /dry run — nothing was written/);
  assert.deepEqual(hashTree(root), before, '--dry-run changed bytes');
  assert.ok(!fs.existsSync(path.join(root, 'mcp', 'venv')), '--dry-run created a venv');
});

test('PANTHEON_PYTHON wins over a python3 earlier in the order', () => {
  const root = makeBundle({ mcp: true });
  const bin = tempDir('pantheon-path-');
  const marker = path.join(bin, 'python3-ran');
  const shim = path.join(bin, 'python3');
  fs.writeFileSync(shim, `#!/bin/sh\necho ran >> "${marker}"\nexit 1\n`);
  fs.chmodSync(shim, 0o755);
  const stub = stubPython(path.join(bin, 'stub'));

  const env = envFor(root, 'posix', { python: stub });
  env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ''}`;

  const done = runInstaller(root, [], env);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stderr, new RegExp(`python interpreter: PANTHEON_PYTHON=${stub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.equal(fs.existsSync(marker), false, 'the PATH python3 was never probed');
});

test('with servers and no interpreter the install fails with an actionable message', () => {
  const root = makeBundle({ mcp: true });
  const env = envFor(root, 'posix');
  env.PATH = '/nonexistent';

  const failed = runInstaller(root, [], env);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /no usable Python found/);
  assert.match(failed.stderr, /Python 3\.11\+/);
  assert.match(failed.stderr, /PANTHEON_PYTHON/);
  assert.ok(!fs.existsSync(path.join(root, 'mcp', 'venv')), 'nothing was created');
});

test('a bundle without Python servers never needs Python', () => {
  const root = makeBundle();
  const env = envFor(root, 'posix');
  env.PATH = '/nonexistent';

  const done = runInstaller(root, [], env);
  assert.equal(done.status, 0, done.stderr);
  assert.match(done.stderr, /no Python servers in this bundle; no venv step/);
  for (const relPath of TARGETS) {
    assert.doesNotMatch(fs.readFileSync(path.join(root, relPath), 'utf8'), /\$\{PANTHEON_BUNDLE_ROOT\}/, `${relPath}: resolved`);
  }
});

test('the placeholder is resolved in all six files for both platforms', () => {
  for (const platform of ['posix', 'win32']) {
    const root = makeBundle();
    const done = runInstaller(root, ['--platform', platform], envFor(root, platform));
    assert.equal(done.status, 0, done.stderr);

    for (const relPath of TARGETS) {
      const text = fs.readFileSync(path.join(root, relPath), 'utf8');
      assert.doesNotMatch(text, /\$\{PANTHEON_BUNDLE_ROOT\}/, `${platform} ${relPath}: placeholder gone`);
      assert.ok(text.includes(root), `${platform} ${relPath}: absolute bundle root`);
      if (text.includes('venv')) assert.ok(text.includes(`${root}/mcp/venv`), `${platform} ${relPath}: absolute venv`);
      if (relPath.endsWith('.json')) assert.doesNotThrow(() => JSON.parse(text), `${platform} ${relPath}: still parses`);
      if (!text.includes('venv')) continue;
      if (platform === 'win32') assert.ok(text.includes('mcp/venv/Scripts/python.exe'), `${platform} ${relPath}: Windows interpreter`);
      else assert.ok(text.includes('mcp/venv/bin/python3'), `${platform} ${relPath}: POSIX interpreter`);
    }
  }
});

test('--install-mcp merges into a temp home, backs up, and is idempotent', () => {
  const root = makeBundle({ targets: ['.agents/mcp_config.json', '.agents/hooks.json'] });
  const home = tempDir('pantheon-installer-home-');
  const env = envFor(root, 'posix', { home });
  const dest = path.join(home, '.gemini', 'config', 'mcp_config.json');

  // No flag: the home directory is untouched, and nothing is created for it.
  const plain = runInstaller(root, [], env);
  assert.equal(plain.status, 0, plain.stderr);
  assert.equal(fs.existsSync(path.join(home, '.gemini')), false, 'no flag means no home write');

  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const seeded = { theme: 'dark', mcpServers: { 'other-product': { command: '/usr/bin/other' } } };
  const original = `${JSON.stringify(seeded, null, 2)}\n`;
  fs.writeFileSync(dest, original);

  const dry = runInstaller(root, ['--dry-run', '--install-mcp'], env);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(fs.readFileSync(dest, 'utf8'), original, '--dry-run wrote the destination');
  assert.equal(fs.existsSync(`${dest}.bak`), false, '--dry-run wrote a backup');

  const first = runInstaller(root, ['--install-mcp'], env);
  assert.equal(first.status, 0, first.stderr);
  const merged = JSON.parse(fs.readFileSync(dest, 'utf8'));
  assert.equal(merged.theme, 'dark', 'unrelated top-level key survives');
  assert.deepEqual(merged.mcpServers['other-product'], seeded.mcpServers['other-product'], 'foreign server survives');
  assert.equal(merged.mcpServers['pantheon-memory'].command, `${root}/mcp/venv/bin/python3`);
  assert.equal(fs.readFileSync(`${dest}.bak`, 'utf8'), original, '.bak holds the pre-merge file');

  const afterFirst = hashTree(home);
  const second = runInstaller(root, ['--install-mcp'], env);
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stderr, /already up to date/);
  assert.deepEqual(hashTree(home), afterFirst, 'a second run is byte-identical, backup included');
});

test('install/setup.mjs is the checked-in asset and the wrappers are the documented one-liners', () => {
  const root = makeBundle();
  assert.equal(
    fs.readFileSync(path.join(root, 'install', 'setup.mjs'), 'utf8'),
    readInstallerAsset(),
    'the emitted installer is the single source, byte for byte',
  );

  const sh = fs.readFileSync(path.join(root, 'setup.sh'), 'utf8');
  assert.match(sh, /^#!\/bin\/sh\n/);
  assert.match(sh, /exec node "\$\(dirname "\$0"\)\/install\/setup\.mjs" "\$@"\n$/);

  const cmd = fs.readFileSync(path.join(root, 'setup.cmd'), 'utf8');
  assert.match(cmd, /^@echo off\r\n/);
  assert.match(cmd, /node "%~dp0install\\setup\.mjs" %\*\r\n$/);
});

test('the installer rejects an unknown flag instead of guessing', () => {
  const root = makeBundle();
  const bad = runInstaller(root, ['--install-global'], envFor(root, 'posix'));
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown argument: --install-global/);

  const badPlatform = runInstaller(root, ['--platform', 'beos'], envFor(root, 'posix'));
  assert.equal(badPlatform.status, 2);
  assert.match(badPlatform.stderr, /unknown platform/);
});
