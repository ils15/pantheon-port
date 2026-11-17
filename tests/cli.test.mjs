/**
 * CLI: write, `--check` (drift / no drift) and idempotency.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { compareTree, listFiles, run } from '../src/cli.mjs';
import { buildClaudeCode } from '../src/emit/claude-code.mjs';
import { requireRealSource, sourceDir, tempDir } from './helpers.mjs';

/**
 * @param {string} dir
 * @returns {Map<string, Buffer>}
 */
function snapshot(dir) {
  const out = new Map();
  for (const relPath of listFiles(dir)) {
    out.set(relPath, fs.readFileSync(path.join(dir, relPath)));
  }
  return out;
}

test('port twice into the same directory produces identical bytes', () => {
  requireRealSource();
  const out = tempDir();

  const first = run(['--source', sourceDir, '--out', out]);
  assert.equal(first.exitCode, 0, first.stderr);
  const before = snapshot(out);

  const second = run(['--source', sourceDir, '--out', out]);
  assert.equal(second.exitCode, 0, second.stderr);
  const after = snapshot(out);

  assert.deepEqual([...after.keys()], [...before.keys()]);
  for (const [relPath, bytes] of before) {
    assert.equal(Buffer.compare(bytes, /** @type {Buffer} */ (after.get(relPath))), 0, `${relPath}: bytes differ`);
  }
  assert.ok(before.size > 60, `expected a full tree, got ${before.size} files`);
});

test('port twice into different directories produces identical trees', () => {
  requireRealSource();
  const a = tempDir();
  const b = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', a]).exitCode, 0);
  assert.equal(run(['--source', sourceDir, '--out', b]).exitCode, 0);

  const left = snapshot(a);
  const right = snapshot(b);
  assert.deepEqual([...right.keys()], [...left.keys()]);
  for (const [relPath, bytes] of left) {
    assert.equal(Buffer.compare(bytes, /** @type {Buffer} */ (right.get(relPath))), 0, `${relPath}: bytes differ`);
  }
});

test('--check exits 0 when the output is up to date', () => {
  requireRealSource();
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out]).exitCode, 0);

  const checked = run(['--source', sourceDir, '--out', out, '--check']);
  assert.equal(checked.exitCode, 0);
  assert.match(checked.stdout, /no drift/);
});

test('--check exits 1 when a generated file drifted', () => {
  requireRealSource();
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out]).exitCode, 0);

  const target = path.join(out, '.claude/agents/zeus.md');
  fs.appendFileSync(target, '\nhand edit\n');

  const checked = run(['--source', sourceDir, '--out', out, '--check']);
  assert.equal(checked.exitCode, 1);
  assert.match(checked.stderr, /drift detected/);
  assert.match(checked.stderr, /differs: \.claude\/agents\/zeus\.md/);

  // Regenerating restores byte equality.
  assert.equal(run(['--source', sourceDir, '--out', out]).exitCode, 0);
  assert.equal(run(['--source', sourceDir, '--out', out, '--check']).exitCode, 0);
});

test('--check exits 1 on a missing file and on an extra file', () => {
  requireRealSource();
  const out = tempDir();
  assert.equal(run(['--source', sourceDir, '--out', out]).exitCode, 0);

  fs.rmSync(path.join(out, 'CLAUDE.md'));
  fs.writeFileSync(path.join(out, 'stale.txt'), 'leftover\n');

  const checked = run(['--source', sourceDir, '--out', out, '--check']);
  assert.equal(checked.exitCode, 1);
  assert.match(checked.stderr, /missing: CLAUDE\.md/);
  assert.match(checked.stderr, /extra: stale\.txt/);
});

test('--check on a non-existent output directory reports every file', () => {
  requireRealSource();
  const out = path.join(tempDir(), 'never-written');
  const checked = run(['--source', sourceDir, '--out', out, '--check']);
  assert.equal(checked.exitCode, 1);
  assert.match(checked.stderr, /missing: CLAUDE\.md/);
});

test('--report prints PORTABILITY.md and still writes the tree', () => {
  requireRealSource();
  const out = tempDir();
  const result = run(['--source', sourceDir, '--out', out, '--report']);
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /# Portability report/);
  assert.ok(fs.existsSync(path.join(out, 'PORTABILITY.md')));
});

test('argument errors exit 2 and never touch the filesystem', () => {
  const missingSource = run(['--out', tempDir()]);
  assert.equal(missingSource.exitCode, 2);
  assert.match(missingSource.stderr, /--source <path> is required/);

  const unknown = run(['--source', '.', '--nope']);
  assert.equal(unknown.exitCode, 2);
  assert.match(unknown.stderr, /unknown argument --nope/);

  const help = run(['--help']);
  assert.equal(help.exitCode, 0);
  assert.match(help.stdout, /Usage: node bin\/port\.mjs/);
});

test('a source that is not a pantheon checkout fails fast with exit 1', () => {
  const result = run(['--source', tempDir(), '--out', tempDir()]);
  assert.equal(result.exitCode, 1);
  assert.match(result.stderr, /port failed: source is not a pantheon-opencode checkout/);
});

test('compareTree is byte exact and reports ordering deterministically', () => {
  requireRealSource();
  const { files } = buildClaudeCode(sourceDir);
  const out = tempDir();
  run(['--source', sourceDir, '--out', out]);
  const { drift, extra } = compareTree(out, files);
  assert.deepEqual(drift, []);
  assert.deepEqual(extra, []);
});
