/**
 * Prose counts in emitted reports must follow the real pack, not a frozen
 * snapshot. A future roster change should update the reports without a
 * hand-edit: this test compares the numbers printed in PORTABILITY.md and the
 * Antigravity README with the files actually written next to them.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { run } from '../src/cli.mjs';
import { requireRealSource, sourceDir, tempDir } from './helpers.mjs';

function countFiles(dir, predicate) {
  return fs.readdirSync(dir).filter((name) => predicate(name, path.join(dir, name))).length;
}

test('Cline report counts agents and skills from the real pack', () => {
  requireRealSource();
  const out = tempDir('pantheon-counts-cline-');
  const agents = countFiles(path.join(sourceDir, 'src', 'agents'), (name) => name.endsWith('.md'));
  const skills = countFiles(path.join(sourceDir, 'src', 'skills'), (name, full) =>
    fs.statSync(full).isDirectory(),
  );
  const { exitCode: code } = run(['--source', sourceDir, '--out', out, '--target', 'cline']);
  assert.equal(code, 0);
  const report = fs.readFileSync(path.join(out, 'PORTABILITY.md'), 'utf8');
  assert.match(report, new RegExp(`\\| ${agents} agents with \`mode\``));
  assert.match(report, new RegExp(`${agents} agent rules`));
  assert.match(report, new RegExp(`The ${skills} skills are written`));
});

test('Antigravity README counts rules and agents from the files it wrote', () => {
  requireRealSource();
  const out = tempDir('pantheon-counts-antigravity-');
  const agents = countFiles(path.join(sourceDir, 'src', 'agents'), (name) => name.endsWith('.md'));
  const { exitCode: code } = run(['--source', sourceDir, '--out', out, '--target', 'antigravity']);
  assert.equal(code, 0);
  const rules = countFiles(path.join(out, '.agents', 'rules'), (name) => name.startsWith('agent-'));
  const readme = fs.readFileSync(path.join(out, 'antigravity', 'README.md'), 'utf8');
  assert.match(readme, new RegExp(`${rules} rules and ${agents}\\n`));
});
