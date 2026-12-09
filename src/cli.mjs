/**
 * CLI plumbing: argument parsing, tree writing and drift checks.
 *
 * Everything is compared byte for byte, with two documented exceptions: the
 * files `install/setup.mjs` rewrites carry the bundle's absolute path, so they
 * are compared structurally instead — `.mcp.json` for Claude Code,
 * `.codex/config.toml` and `.codex/hooks.json` for Codex, `.zcode/config.json`
 * for zcode. A check that fires after every install run is a check nobody reads.
 *
 * @module cli
 */

import fs from 'node:fs';
import path from 'node:path';
import { buildAntigravity } from './emit/antigravity.mjs';
import { readAntigravityGuardAssets } from './emit/antigravity-assets.mjs';
import { readInstallerAsset } from './emit/installer-assets.mjs';
import {
  validateAntigravityHooks,
  validateAntigravityMcpConfig,
} from './emit/antigravity-validate.mjs';
import { buildClaudeCode } from './emit/claude-code.mjs';
import { buildCline } from './emit/cline.mjs';
import { buildCodex } from './emit/codex.mjs';
import { readCodexGuardAssets } from './emit/codex-assets.mjs';
import { validateCodexConfig, validateCodexHooks } from './emit/codex-validate.mjs';
import { validateMcpJson } from './emit/mcp-json.mjs';
import { buildZcode } from './emit/zcode.mjs';
import { readZcodeGuardAssets } from './emit/zcode-assets.mjs';
import { validateZcodeConfig } from './emit/zcode-validate.mjs';
import { buildIr } from './ir/build.mjs';

/** Targets the compiler can emit. */
export const TARGETS = Object.freeze(['claude', 'cline', 'codex', 'zcode', 'antigravity']);

/** Default output directory per target; `--out` always wins. */
const DEFAULT_OUT = Object.freeze({
  claude: path.join('dist', 'claude-code'),
  cline: path.join('dist', 'cline'),
  codex: path.join('dist', 'codex'),
  zcode: path.join('dist', 'zcode'),
  antigravity: path.join('dist', 'antigravity'),
});

/** Files compared structurally instead of byte for byte. */
const STRUCTURAL_VALIDATORS = new Map([
  ['.mcp.json', validateMcpJson],
  ['.codex/config.toml', validateCodexConfig],
  ['.codex/hooks.json', validateCodexHooks],
  ['.zcode/config.json', validateZcodeConfig],
  ['.agents/mcp_config.json', validateAntigravityMcpConfig],
  ['.agents/hooks.json', validateAntigravityHooks],
]);

/**
 * @typedef {Object} CliOptions
 * @property {string} source
 * @property {string} out
 * @property {'claude'|'cline'|'codex'|'zcode'|'antigravity'} target
 * @property {string[]} agents
 * @property {Record<string, string>} modelMap
 * @property {string} guardPath
 * @property {boolean} check
 * @property {boolean} report
 * @property {boolean} help
 */

/**
 * @param {string} value
 * @returns {string[]}
 */
function splitAgents(value) {
  const ids = value
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id !== '');
  if (ids.length === 0) throw new Error('--agents requires at least one agent id');
  return ids;
}

/**
 * `--model-map apollo=haiku,iris=haiku` → { apollo: 'haiku', iris: 'haiku' }.
 *
 * @param {string} value
 * @returns {Record<string, string>}
 */
export function splitModelMap(value) {
  /** @type {Record<string, string>} */
  const map = {};
  for (const pair of value.split(',').map((item) => item.trim()).filter((item) => item !== '')) {
    const eq = pair.indexOf('=');
    const id = eq === -1 ? '' : pair.slice(0, eq).trim();
    const model = eq === -1 ? '' : pair.slice(eq + 1).trim();
    if (id === '' || model === '') throw new Error(`--model-map expects id=model pairs, got ${JSON.stringify(pair)}`);
    if (map[id] !== undefined) throw new Error(`--model-map names ${JSON.stringify(id)} twice`);
    map[id] = model;
  }
  if (Object.keys(map).length === 0) throw new Error('--model-map requires at least one id=model pair');
  return map;
}

/**
 * @param {string[]} argv
 * @returns {CliOptions}
 */
export function parseArgs(argv) {
  /** @type {CliOptions} */
  const options = {
    source: '',
    out: '',
    target: 'claude',
    agents: [],
    modelMap: {},
    guardPath: '',
    check: false,
    report: false,
    help: false,
  };
  let outGiven = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--source':
        options.source = requireValue(argv, ++i, arg);
        break;
      case '--out':
        options.out = requireValue(argv, ++i, arg);
        outGiven = true;
        break;
      case '--target':
        options.target = requireValue(argv, ++i, arg);
        break;
      case '--agents':
        options.agents = splitAgents(requireValue(argv, ++i, arg));
        break;
      case '--model-map':
        options.modelMap = splitModelMap(requireValue(argv, ++i, arg));
        break;
      case '--guard-path':
        options.guardPath = requireValue(argv, ++i, arg);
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
  if (!TARGETS.includes(options.target)) {
    throw new Error(`unknown target ${JSON.stringify(options.target)} (expected ${TARGETS.join(' or ')})`);
  }
  if (options.target !== 'claude' && (Object.keys(options.modelMap).length > 0 || options.guardPath !== '')) {
    throw new Error('--model-map and --guard-path apply to --target claude only');
  }
  if (!outGiven) {
    options.out = DEFAULT_OUT[/** @type {'claude'|'cline'|'codex'|'zcode'|'antigravity'} */ (options.target)];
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
 * `.mcp.json` is validated structurally: any absolute bundle root is accepted,
 * because `install/setup.mjs` substitutes one on install and a byte comparison would
 * report permanent drift. Every other file is compared byte for byte.
 *
 * A structural validator receives the template this run generated alongside the
 * on-disk text, so a check can tell "this bundle does not emit that section" from
 * "the section was deleted".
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
    const validator = STRUCTURAL_VALIDATORS.get(relPath);
    if (validator !== undefined) {
      for (const problem of validator(fs.readFileSync(full, 'utf8'), content)) {
        drift.push(`differs: ${relPath} (structural: ${problem})`);
      }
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
  'Usage: node bin/port.mjs --source <path> [--out <path>] [--target claude|cline|codex|zcode|antigravity] [--agents a,b] [--model-map a=m] [--guard-path p] [--check] [--report]',
  '',
  '  --source <path>    pantheon-opencode checkout to port (read-only)',
  '  --out <path>       output directory (default: dist/<target>, e.g. dist/codex)',
  '  --target <name>    claude (default), cline, codex, zcode or antigravity',
  '  --agents <a,b,c>   emit only these agent ids (default: all)',
  '  --model-map <a=m>  claude only: per-agent `model` (alias or id), e.g. apollo=haiku,iris=haiku',
  '  --guard-path <p>   claude only: guard script the per-agent hook runs (default: the bundle copy',
  '                     under $CLAUDE_PROJECT_DIR); use it for a user-level install in ~/.claude',
  '  --check            regenerate in memory and compare; exit 1 on drift',
  '  --report           print PORTABILITY.md to stdout',
  '',
  '`--check` compares byte for byte except the files an installed bundle rewrites:',
  '`.mcp.json` (Claude Code), `.codex/config.toml` + `.codex/hooks.json` (Codex),',
  '`.zcode/config.json` (zcode) and `.agents/mcp_config.json` + `.agents/hooks.json`',
  '(Antigravity). Those are validated structurally, because `install/setup.mjs`',
  'substitutes an absolute bundle path into them.',
].join('\n');

/**
 * Dispatch to the target emitter.
 *
 * Claude Code reads the source tree through its own parse layer (it predates the
 * IR); Cline, Codex and zcode take the IR bundle their emitters were built
 * around. The guard assets and the installer source are read here, at the
 * boundary, because those emitters themselves must stay filesystem-free.
 *
 * @param {string} target
 * @param {string} source absolute path to the source checkout
 * @param {string[]} agents requested agent ids, empty for all
 * @param {{modelMap?: Record<string, string>, guardPath?: string}} [claudeOptions] Claude Code only
 * @returns {{files: Map<string, string>, report: any, reportText: string, warnings?: string[]}}
 */
function buildTarget(target, source, agents, claudeOptions = {}) {
  if (target === 'cline') return buildCline(buildIr(source, { agents }));
  // One installer source for every target that ships resolvable configuration.
  const installer = readInstallerAsset();
  if (target === 'codex') {
    return buildCodex(buildIr(source, { agents }), { guard: readCodexGuardAssets(), installer });
  }
  if (target === 'zcode') {
    return buildZcode(buildIr(source, { agents }), { guard: readZcodeGuardAssets(), installer });
  }
  if (target === 'antigravity') {
    return buildAntigravity(buildIr(source, { agents }), { guard: readAntigravityGuardAssets(), installer });
  }
  return buildClaudeCode(source, { agents, installer, ...claudeOptions });
}

/**
 * @param {string} target
 * @param {any} report
 * @returns {string}
 */
function summarise(target, report) {
  if (target === 'cline') {
    return `${report.agents.length} agent rules, ${report.workflows.length} workflows, ${report.skills.length} skills, ${report.context.rulesChars} chars auto-loaded`;
  }
  if (target === 'codex') {
    return `${report.agents.length} agents, ${report.agentsMd.shared.length} shared instructions (${report.agentsMd.bytes} bytes), ${report.skills.length} skills, ${report.mcp.servers.length} MCP servers`;
  }
  if (target === 'zcode') {
    return `${report.agents.length} agent files, ${report.agentsMd.shared.length} shared instructions (AGENTS.md: ${report.agentsMd.chars} chars, ~${report.agentsMd.tokens} tokens), ${report.commands.length} commands, ${report.skills.length} skills, ${report.mcp.servers.length} MCP servers`;
  }
  if (target === 'antigravity') {
    const zeus = report.rules.filter((rule) => rule.zeusScoped).length;
    return `${report.agents.length} custom agents, ${report.rules.length - zeus} agent rules + ${zeus} zeus-scoped rules (model_decision), ${report.skills.length} skills, ${report.mcp.servers.length} MCP servers, ${report.agentsMd.shared.length} shared instructions (AGENTS.md: ${report.agentsMd.bytes} bytes, ~${report.agentsMd.tokens} tokens)`;
  }
  return `${report.agents.length} agents, ${report.commands.length} commands, ${report.skills.length} skills, ${report.instructions.length} instructions`;
}

/**
 * The absence of an installer is derived from the emitted file map, not from the
 * target name: a bundle that gains `install/setup.mjs` again (or any other
 * `install/` entry) would otherwise still announce that it ships none.
 *
 * @param {Map<string, string>} files
 * @param {string} target
 * @returns {string} notice line including its newline, or an empty string
 */
export function installerNotice(files, target) {
  for (const relPath of files.keys()) {
    if (relPath.startsWith('install/')) return '';
  }
  return `${target} ships no installer: its rules are plain files with nothing to resolve\n`;
}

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

  /** @type {{files: Map<string, string>, report: any, reportText: string, warnings?: string[]}} */
  let built;
  try {
    built = buildTarget(options.target, source, options.agents, {
      modelMap: options.modelMap,
      guardPath: options.guardPath,
    });
  } catch (error) {
    return { exitCode: 1, stdout: '', stderr: `port failed: ${error.message}\n` };
  }

  const { files, report, reportText } = built;
  const warningText = built.warnings && built.warnings.length > 0 ? `${built.warnings.join('\n')}\n` : '';
  // Cline has no placeholder and no interpreter to discover, so it ships no
  // installer. Derive that from the emitted tree instead of trusting the target
  // name: a re-introduced `install/` entry silently disproves the notice.
  const noticeText = installerNotice(files, options.target);
  const reportBlock = options.report ? reportText : '';

  if (options.check) {
    const { drift, extra } = compareTree(out, files);
    const problems = [...drift, ...extra.map((relPath) => `extra: ${relPath}`)];
    if (problems.length > 0) {
      return {
        exitCode: 1,
        stdout: `${reportBlock}${warningText}${noticeText}`,
        stderr: `drift detected (${problems.length}):\n${problems.map((p) => `  ${p}`).join('\n')}\n`,
      };
    }
    return {
      exitCode: 0,
      stdout: `${reportBlock}${warningText}${noticeText}no drift: ${files.size} files match ${out}\n`,
      stderr: '',
    };
  }

  writeTree(out, files);
  const summary = `wrote ${files.size} files to ${out} (${summarise(options.target, report)})\n`;
  return { exitCode: 0, stdout: `${reportBlock}${warningText}${noticeText}${summary}`, stderr: '' };
}
