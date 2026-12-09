/**
 * `install/setup.mjs --install-claude-user`: a real Claude Code bundle installed
 * into a temp home. Python and the `claude` CLI are stubs; the real user home is
 * never read or written.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { run } from '../src/cli.mjs';
import { envFor, requireRealSource, sourceDir, tempDir } from './helpers.mjs';

/** @param {string} dir */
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
 * A `claude` stub that appends each argv (JSON) to a log file.
 *
 * @param {string} dir
 * @param {string} logFile
 */
function stubClaude(dir, logFile) {
  const file = path.join(dir, 'stub-claude');
  fs.writeFileSync(
    file,
    `#!/usr/bin/env node\nrequire('node:fs').appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`,
  );
  fs.chmodSync(file, 0o755);
  return file;
}

function setup() {
  requireRealSource();
  const work = tempDir('pantheon-claude-user-');
  const out = path.join(work, 'bundle');
  const { exitCode } = run(['--source', sourceDir, '--out', out]);
  assert.equal(exitCode, 0);
  const home = path.join(work, 'home');
  const log = path.join(work, 'claude-calls.jsonl');
  const env = {
    ...envFor(out, 'posix', { home, python: stubPython(path.join(work, 'bin')) }),
    PANTHEON_CLAUDE: stubClaude(path.join(work, 'bin'), log),
  };
  const install = () =>
    spawnSync(process.execPath, [path.join(out, 'install', 'setup.mjs'), '--platform', 'posix', '--install-claude-user'], {
      env,
      encoding: 'utf8',
    });
  return { out, home, log, install };
}

test('installs agents with the guard hook re-pointed to the user copy', () => {
  const { home, install } = setup();
  const result = install();
  assert.equal(result.status, 0, result.stderr);

  const claudeHome = path.join(home, '.claude');
  assert.equal(fs.readdirSync(path.join(claudeHome, 'agents')).filter((f) => f.endsWith('.md')).length, 8);
  const iris = fs.readFileSync(path.join(claudeHome, 'agents', 'iris.md'), 'utf8');
  const guard = `${claudeHome}/hooks/pantheon-guard.mjs`;
  assert.ok(iris.includes(`command: ${JSON.stringify(`node "${guard}"`)}`), 'hook points at the user guard');
  assert.doesNotMatch(iris, /CLAUDE_PROJECT_DIR/);
  assert.ok(fs.existsSync(guard));
  assert.ok(fs.existsSync(path.join(claudeHome, 'skills', 'reflect', 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(claudeHome, 'commands', 'pantheon.md')));
});

test('imports only the shared instructions and keeps the rest of CLAUDE.md', () => {
  const { home, install } = setup();
  const claudeMd = path.join(home, '.claude', 'CLAUDE.md');
  fs.mkdirSync(path.dirname(claudeMd), { recursive: true });
  fs.writeFileSync(claudeMd, '# Mine\n\nKeep this line.\n');

  assert.equal(install().status, 0);
  const text = fs.readFileSync(claudeMd, 'utf8');
  assert.match(text, /^# Mine\n\nKeep this line\.\n\n<!-- pantheon-port:begin -->\n@.+PANTHEON-SHARED\.md\n<!-- pantheon-port:end -->\n$/);
  const shared = fs.readFileSync(path.join(home, '.claude', 'pantheon', 'PANTHEON-SHARED.md'), 'utf8');
  assert.doesNotMatch(shared, /zeus-(anti-stall|council-synthesis|memory-operations|timeout-retry)|backend-standards|frontend-standards/);
  assert.match(shared, /zeus-communication-rules/, 'selector-less instructions stay shared');
  assert.match(shared, /yagni/i);

  assert.equal(install().status, 0);
  assert.equal(fs.readFileSync(claudeMd, 'utf8'), text, 'a second run leaves one block');
});

test('registers both MCP servers at user scope with resolved paths', () => {
  const { out, log, install } = setup();
  assert.equal(install().status, 0);
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
  const adds = calls.filter((argv) => argv[1] === 'add-json');
  assert.deepEqual(adds.map((argv) => argv.slice(0, 5)), [
    ['mcp', 'add-json', '--scope', 'user', 'pantheon-memory'],
    ['mcp', 'add-json', '--scope', 'user', 'pantheon-resources'],
  ]);
  for (const argv of adds) {
    assert.doesNotMatch(argv[5], /PANTHEON_BUNDLE_ROOT/);
    assert.ok(JSON.parse(argv[5]).command.startsWith(out), 'interpreter inside the bundle');
  }
});

test('a changed user file is kept as .bak; a rerun reports no changes', () => {
  const { home, install } = setup();
  const target = path.join(home, '.claude', 'agents', 'apollo.md');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, 'old apollo\n');

  const first = install();
  assert.equal(first.status, 0, first.stderr);
  assert.equal(fs.readFileSync(`${target}.bak`, 'utf8'), 'old apollo\n');

  const second = install();
  assert.match(second.stderr, /0 new, 0 updated \(previous kept as \.bak\), \d+ unchanged/);
});

test('--install-claude-user refuses a bundle without .claude/agents', () => {
  const { out, install } = setup();
  fs.rmSync(path.join(out, '.claude', 'agents'), { recursive: true });
  const result = install();
  assert.equal(result.status, 2);
  assert.match(result.stderr, /needs a Claude Code bundle/);
});
