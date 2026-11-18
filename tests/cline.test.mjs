/**
 * S5 — Cline emitter: one rule per agent, no frontmatter, measured context cost
 * and the IR-only architectural boundary.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildCline } from '../src/emit/cline.mjs';
import { buildIr } from '../src/ir/build.mjs';
import { installerNotice, run } from '../src/cli.mjs';
import { parseDocument } from '../src/parse/frontmatter.mjs';
import {
  CHARS_PER_TOKEN_ESTIMATE,
  CLINE_CONTEXT_WARN_CHARS,
  CLINE_RULE_PREPEND,
} from '../src/vocab/tables.mjs';
import { AGENT_IDS, inspectEmitterGraph, repoRoot, requireRealSource, sourceDir, tempDir } from './helpers.mjs';

/** @type {import('../src/ir/build.mjs').IrBundle | null} */
let bundle = null;
/** @type {ReturnType<typeof buildCline> | null} */
let built = null;

function real() {
  if (built === null || bundle === null) {
    requireRealSource();
    bundle = buildIr(sourceDir);
    built = buildCline(bundle);
  }
  return built;
}

/** @param {string} relPath */
function artifact(relPath) {
  const content = real().files.get(relPath);
  assert.ok(content !== undefined, `missing generated file ${relPath}`);
  return content;
}

test('one markdown rule per agent, no frontmatter, prepend line first', () => {
  const { files } = real();
  const direct = [...files.keys()].filter((relPath) => /^\.clinerules\/[^/]+\.md$/.test(relPath));

  assert.equal(direct.length, 14);
  assert.deepEqual(
    direct.map((relPath) => path.basename(relPath, '.md')).sort(),
    [...AGENT_IDS].sort(),
  );

  for (const relPath of direct) {
    const content = artifact(relPath);
    assert.ok(content.startsWith(`${CLINE_RULE_PREPEND}\n`), `${relPath}: prepend line missing`);
    const doc = parseDocument(content, relPath);
    assert.equal(doc.hasFrontmatter, false, `${relPath}: rules carry no frontmatter`);
    assert.ok(!content.startsWith('---'), `${relPath}: no YAML fence`);
  }
});

test('the agent identity the target has no slot for is kept as a heading', () => {
  const { files } = real();
  for (const { ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const content = artifact(`.clinerules/${ir.id}.md`);
    assert.ok(content.includes(`\n# ${ir.name}\n`), `${ir.id}: heading carries the agent name`);
    assert.ok(content.includes(`\n${ir.description}\n`), `${ir.id}: description is not dropped silently`);
    assert.ok(files.has(`.clinerules/${ir.id}.md`), `${ir.id}: rule file exists`);
  }
});

test('agent bodies survive apart from the shared rewrite table', () => {
  for (const { ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).agents) {
    const head = `${CLINE_RULE_PREPEND}\n\n# ${ir.name}\n\n${ir.description}\n\n`;
    const emitted = artifact(`.clinerules/${ir.id}.md`);
    assert.ok(emitted.startsWith(head), `${ir.id}: head layout`);

    const sourceBody = ir.body.startsWith('\n') ? ir.body.slice(1) : ir.body;
    const emittedBody = emitted.slice(head.length);
    assert.equal(
      emittedBody.replace(/`Task\(/g, '`task(').replace(/`Task`/g, '`task`').replace(/`Bash`/g, '`execute`'),
      sourceBody,
      `${ir.id}: only table rewrites changed the body`,
    );
  }
});

test('commands become on-demand workflows, not auto-loaded rules', () => {
  const { files, report } = real();
  const workflows = [...files.keys()].filter((relPath) => relPath.startsWith('.clinerules/workflows/'));
  assert.equal(workflows.length, 8);
  assert.equal(report.workflows.length, 8);

  for (const { ir } of /** @type {import('../src/ir/build.mjs').IrBundle} */ (bundle).commands) {
    const relPath = `.clinerules/workflows/${ir.id}.md`;
    const content = artifact(relPath);
    assert.equal(parseDocument(content, relPath).hasFrontmatter, false, `${relPath}: no frontmatter`);
    assert.ok(!files.has(`.clinerules/${ir.id}.md`), `${relPath}: must not sit in the auto-loaded root`);
  }

  const audit = artifact('.clinerules/workflows/pantheon-audit.md');
  assert.match(audit, /^> Audit:/, 'command description leads the workflow');
  assert.match(audit, /^# \/pantheon-audit/m, 'command body is preserved');
});

test('skills sit outside .clinerules and are copied verbatim', () => {
  const { files, report } = real();
  assert.equal(report.skills.length, 25);

  const skillDocs = [...files.keys()].filter((relPath) => /^skills\/[^/]+\/SKILL\.md$/.test(relPath));
  assert.equal(skillDocs.length, 25);
  assert.ok(
    ![...files.keys()].some((relPath) => relPath.startsWith('.clinerules/skills/')),
    'no skill may live inside the rules tree',
  );

  assert.equal(
    files.get('skills/tdd-with-agents/SKILL.md'),
    fs.readFileSync(path.join(sourceDir, 'src/skills/tdd-with-agents/SKILL.md'), 'utf8'),
  );
  assert.ok(files.has('skills/tdd-with-agents/references/testing-by-layer.md'));
});

test('PORTABILITY.md records the three absences and the measured cost', () => {
  const { reportText, report } = real();

  assert.match(reportText, /delegation becomes prose/);
  assert.match(reportText, /no allowlist exists in the target/);
  assert.match(reportText, /no per-agent model routing/);
  assert.match(reportText, /## Garantias e não-garantias/);
  assert.match(reportText, /\| Cline \| sem superfície \| \*\*inexistente\*\* \|/);
  assert.doesNotMatch(reportText, /aplicada pelo host quando o host a suporta/, 'no tautological qualifier');
  assert.match(reportText, /Restrição por especialista é \*\*convenção de prompt\*\*/);
  assert.match(reportText, /every per-agent rule in this/);
  assert.match(reportText, /bundle is `prose-only`/);
  assert.match(reportText, /## c\) Context cost, measured/);
  assert.match(reportText, new RegExp(`round\\(chars / ${CHARS_PER_TOKEN_ESTIMATE}\\)`));
  assert.match(reportText, /Workflows are \*\*not\*\* part of that total/);
  assert.doesNotMatch(reportText, /\d{4}-\d{2}-\d{2}T\d{2}:/, 'no timestamps: idempotency');

  const totalRow = reportText.match(/^\| \*\*Total, auto-loaded\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \|$/m);
  assert.ok(totalRow, 'total row exists');
  assert.equal(Number(totalRow[1]), report.context.rulesChars);
  assert.equal(Number(totalRow[2]), report.context.rulesTokens);
});

test('the cost table counts the emitted bytes and flags the 60k budget', () => {
  const { files, report, warnings } = real();

  let sum = 0;
  for (const entry of report.agents) {
    const content = /** @type {string} */ (files.get(`.clinerules/${entry.id}.md`));
    assert.equal(entry.chars, content.length, `${entry.id}: chars is the emitted length`);
    assert.equal(entry.tokens, Math.round(content.length / CHARS_PER_TOKEN_ESTIMATE));
    sum += content.length;
  }
  assert.equal(report.context.rulesChars, sum);
  assert.equal(report.context.rulesTokens, Math.round(sum / CHARS_PER_TOKEN_ESTIMATE));

  if (report.context.rulesChars > CLINE_CONTEXT_WARN_CHARS) {
    assert.equal(report.context.overLimit, true);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /--agents/);
  } else {
    assert.equal(report.context.overLimit, false);
    assert.deepEqual(warnings, []);
  }
});

test('--agents trims the bundle and an unknown id fails loudly', () => {
  requireRealSource();
  const subset = buildCline(buildIr(sourceDir, { agents: ['zeus', 'apollo'] }));
  const rules = [...subset.files.keys()].filter((relPath) => /^\.clinerules\/[^/]+\.md$/.test(relPath));
  assert.deepEqual(rules.sort(), ['.clinerules/apollo.md', '.clinerules/zeus.md']);
  assert.ok(subset.report.context.rulesChars < real().report.context.rulesChars);

  assert.throws(() => buildIr(sourceDir, { agents: ['nope'] }), /unknown agent id/);
});

test('the emitter graph never imports the parser and never reads .sources', () => {
  const seen = inspectEmitterGraph(path.join(repoRoot, 'src', 'emit', 'cline.mjs'), repoRoot);
  assert.ok(seen > 1, 'the import walk actually ran');
});

test('the boundary guard is not vacuous: a parse import fails it', () => {
  const root = tempDir('pantheon-guard-');
  const emitDir = path.join(root, 'src', 'emit');
  fs.mkdirSync(path.join(root, 'src', 'parse'), { recursive: true });
  fs.mkdirSync(emitDir, { recursive: true });
  fs.writeFileSync(path.join(root, 'src', 'parse', 'frontmatter.mjs'), 'export {};\n');
  fs.writeFileSync(
    path.join(emitDir, 'bad.mjs'),
    "import { parseDocument } from '../parse/frontmatter.mjs';\nexport { parseDocument };\n",
  );

  assert.throws(() => inspectEmitterGraph(path.join(emitDir, 'bad.mjs'), root), /resolves inside src\/parse/);
});

test('the CLI writes the Cline tree, is idempotent and --check follows it', () => {
  requireRealSource();
  const out = tempDir();

  const first = run(['--source', sourceDir, '--out', out, '--target', 'cline']);
  assert.equal(first.exitCode, 0, first.stderr);
  assert.ok(fs.existsSync(path.join(out, '.clinerules/zeus.md')));
  assert.ok(fs.existsSync(path.join(out, '.clinerules/workflows/pantheon-audit.md')));
  assert.ok(!fs.existsSync(path.join(out, '.mcp.json')), 'no Claude Code artefact in a Cline bundle');
  if (real().report.context.overLimit) assert.match(first.stdout, /warning: \.clinerules\//);

  const checked = run(['--source', sourceDir, '--out', out, '--target', 'cline', '--check']);
  assert.equal(checked.exitCode, 0, checked.stderr);
  assert.match(checked.stdout, /no drift/);

  fs.appendFileSync(path.join(out, '.clinerules/hermes.md'), '\nhand edit\n');
  const drifted = run(['--source', sourceDir, '--out', out, '--target', 'cline', '--check']);
  assert.equal(drifted.exitCode, 1);
  assert.match(drifted.stderr, /differs: \.clinerules\/hermes\.md/);

  assert.equal(run(['--source', sourceDir, '--out', out, '--target', 'cline']).exitCode, 0);
  const after = run(['--source', sourceDir, '--out', out, '--target', 'cline', '--check']);
  assert.equal(after.exitCode, 0);
});

test('the Cline bundle ships no installer, because there is nothing to resolve', () => {
  const { files } = real();

  for (const relPath of ['install/setup.mjs', 'setup.sh', 'setup.cmd']) {
    assert.ok(!files.has(relPath), `${relPath}: must not exist in a Cline bundle`);
  }
  const installEntries = [...files.keys()].filter((relPath) => relPath.startsWith('install/'));
  assert.deepEqual(installEntries, [], 'no install/ tree at all');
  assert.match(real().reportText, /plain files with nothing to resolve/);
});

test('the CLI states that Cline ships no installer', () => {
  requireRealSource();
  const out = tempDir();

  const result = run(['--source', sourceDir, '--out', out, '--target', 'cline']);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /^cline ships no installer: its rules are plain files with nothing to resolve$/m);
  assert.ok(!fs.existsSync(path.join(out, 'install')), 'no installer directory was written');

  const checked = run(['--source', sourceDir, '--out', out, '--target', 'cline', '--check']);
  assert.equal(checked.exitCode, 0, checked.stderr);
  assert.match(checked.stdout, /cline ships no installer/, '--check says it too');
});

test('the no-installer notice follows the emitted tree, not the target name', () => {
  // No install/ entry: the notice is emitted.
  assert.match(installerNotice(real().files, 'cline'), /^cline ships no installer: its rules are plain files with nothing to resolve\n$/);

  // An installer re-introduced at the documented path: no notice.
  const withInstaller = new Map(real().files);
  withInstaller.set('install/setup.mjs', '#!/usr/bin/env node\n');
  assert.equal(installerNotice(withInstaller, 'cline'), '');

  // Any other install/ entry counts too: the notice names the absence of the tree.
  assert.equal(installerNotice(new Map([['install/wrapper.sh', '#!/bin/sh\n']]), 'cline'), '');
});

test('the Cline bundle carries no secret and no credential-shaped value', () => {
  const { files } = real();
  const secret = /(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|BEGIN [A-Z ]*PRIVATE KEY)/;
  for (const [relPath, content] of files) {
    assert.doesNotMatch(content, secret, `${relPath}: credential-shaped value`);
  }
});
