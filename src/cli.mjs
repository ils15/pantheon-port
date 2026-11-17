/**
 * CLI plumbing: argument parsing, tree writing and byte-for-byte drift checks.
 *
 * @module cli
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildClaudeCode } from './emit/claude-code.mjs';

/**
 * @typedef {Object} CliOptions
 * @property {string} source
 * @property {string} out
 * @property {boolean} check
 * @property {boolean} report
 * @property {boolean} help
 */

/**
 * @param {string[]} argv
 * @returns {CliOptions}
 */
export function parseArgs(argv) {
  /** @type {CliOptions} */
  const options = { source: '', out: path.join('dist', 'claude-code'), check: false, report: false, help: false };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--source':
        options.source = requireValue(argv, ++i, arg);
        break;
      case '--out':
        options.out = requireValue(argv, ++i, arg);
        break;
      case '--check':
        options.check = true;
        break;
      case '--report':
        options.report = true;
        break;
      case '--help':
      case '-h':
        options.help = true;
        break;
      default:
        throw new Error(`unknown argument ${arg}`);
    }
  }

  if (!options.help && options.source === '') {
    throw new Error('--source <path> is required');
  }
  return options;
}

/**
 * @param {string[]} argv
 * @param {number} index
 * @param {string} flag
 * @returns {string}
 */
function requireValue(argv, index, flag) {
  const value = argv[index];
  if (value === undefined || value.startsWith('--')) {
    throw new Error(`${flag} requires a value`);
  }
  return value;
}

/**
 * Write a file map to disk. Contents are written as UTF-8 bytes.
 *
 * @param {string} outDir
 * @param {Map<string, string>} files
 */
export function writeTree(outDir, files) {
  for (const [relPath, content] of files) {
    const full = path.join(outDir, relPath);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, Buffer.from(content, 'utf8'));
  }
}

/**
 * Walk a directory and return every file path relative to it.
 *
 * @param {string} root
 * @returns {string[]}
 */
export function listFiles(root) {
  /** @type {string[]} */
  const out = [];
  if (!fs.existsSync(root)) return out;
  const walk = (/** @type {string} */ dir, /** @type {string} */ prefix) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), rel);
      } else if (entry.isFile()) {
        out.push(rel);
      }
    }
  };
  walk(root, '');
  return out;
}

/**
 * Compare an expected file map with the tree on disk.
 *
 * @param {string} outDir
 * @param {Map<string, string>} files
 * @returns {{drift: string[], extra: string[]}}
 */
export function compareTree(outDir, files) {
  /** @type {string[]} */
  const drift = [];
  for (const [relPath, content] of files) {
    const full = path.join(outDir, relPath);
    if (!fs.existsSync(full)) {
      drift.push(`missing: ${relPath}`);
      continue;
    }
    if (Buffer.compare(fs.readFileSync(full), Buffer.from(content, 'utf8')) !== 0) {
      drift.push(`differs: ${relPath}`);
    }
  }
  const expected = new Set(files.keys());
  const extra = listFiles(outDir).filter((relPath) => !expected.has(relPath));
  return { drift, extra };
}

const USAGE = [
  'Usage: node bin/port.mjs --source <path> [--out <path>] [--check] [--report]',
  '',
  '  --source <path>  pantheon-opencode checkout to port (read-only)',
  '  --out <path>     output directory (default: dist/claude-code)',
  '  --check          regenerate in memory and compare byte for byte; exit 1 on drift',
  '  --report         print PORTABILITY.md to stdout',
].join('\n');

/**
 * @param {string[]} argv
 * @returns {{exitCode: number, stdout: string, stderr: string}}
 */
export function run(argv) {
  /** @type {CliOptions} */
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    return { exitCode: 2, stdout: '', stderr: `${error.message}\n${USAGE}\n` };
  }

  if (options.help) {
    return { exitCode: 0, stdout: `${USAGE}\n`, stderr: '' };
  }

  const source = path.resolve(options.source);
  const out = path.resolve(options.out);

  /** @type {ReturnType<typeof buildClaudeCode>} */
  let built;
  try {
    built = buildClaudeCode(source);
  } catch (error) {
    return { exitCode: 1, stdout: '', stderr: `port failed: ${error.message}\n` };
  }

  const { files, report, reportText } = built;

  if (options.check) {
    const { drift, extra } = compareTree(out, files);
    const problems = [...drift, ...extra.map((relPath) => `extra: ${relPath}`)];
    if (problems.length > 0) {
      return {
        exitCode: 1,
        stdout: options.report ? reportText : '',
        stderr: `drift detected (${problems.length}):\n${problems.map((p) => `  ${p}`).join('\n')}\n`,
      };
    }
    return {
      exitCode: 0,
      stdout: `${options.report ? reportText : ''}no drift: ${files.size} files match ${out}\n`,
      stderr: '',
    };
  }

  writeTree(out, files);
  const summary = `wrote ${files.size} files to ${out} (${report.agents.length} agents, ${report.commands.length} commands, ${report.skills.length} skills, ${report.instructions.length} instructions)\n`;
  return { exitCode: 0, stdout: `${options.report ? reportText : ''}${summary}`, stderr: '' };
}
