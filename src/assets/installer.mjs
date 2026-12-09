#!/usr/bin/env node
/**
 * Pantheon bundle installer — the one install entry point every emitted bundle
 * ships as `install/setup.mjs`.
 *
 * Why Node and not `sh`: a bundle extracted on Windows has no POSIX shell, no
 * `python3` on PATH, `py -3` instead of `python`, `Scripts/python.exe` instead of
 * `bin/python3`, and `%USERPROFILE%` instead of `$HOME`. One installer that runs
 * on the Node the port already requires covers both, and `--platform win32`
 * produces Windows paths even on Linux, which is what makes the Windows half
 * testable without a Windows runner.
 *
 * Deliberately dependency-free and shell-free: child processes are spawned with
 * an argument array (`execFileSync`), never a concatenated command string, and
 * nothing is passed to `eval`.
 *
 * @module install/setup.mjs
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Placeholder the emitters leave in every relocatable file. */
const PLACEHOLDER = '$' + '{PANTHEON_BUNDLE_ROOT}';

/** Interpreter the emitted configs name, relative to the bundle root. */
const POSIX_VENV_PYTHON = 'mcp/venv/bin/python3';
/** Same interpreter on Windows. */
const WIN32_VENV_PYTHON = 'mcp/venv/Scripts/python.exe';

/** Every generated file that may carry the placeholder. */
const CONFIG_TARGETS = Object.freeze([
  '.mcp.json',
  '.agents/mcp_config.json',
  '.agents/hooks.json',
  '.codex/config.toml',
  '.codex/hooks.json',
  '.zcode/config.json',
]);

const MIN_PYTHON = [3, 11];
const MIN_PYTHON_TEXT = MIN_PYTHON.join('.');

const USAGE = [
  'usage: node install/setup.mjs [--platform auto|posix|win32] [--print] [--dry-run] [--install-mcp] [--install-agents] [--install-claude-user]',
  '',
  '  (no flag)         resolve ${PANTHEON_BUNDLE_ROOT} in every generated config, then',
  '                    create mcp/venv with Python 3.11+ and install mcp/requirements.txt',
  '  --print           print the resolved configs to stdout, then exit; runs nothing',
  '  --dry-run         print the plan, then exit; nothing is created or written',
  '  --install-mcp     also merge the bundle MCP servers into the user-scope config,',
  '                    keeping unrelated entries and writing a .bak first',
  '  --install-agents  also copy agent definitions the host reads from user scope,',
  '                    keeping a <name>.bak copy of every file it overwrites',
  '  --install-claude-user  Claude Code bundle: copy agents (guard hooks re-pointed),',
  '                    the guard, skills and commands into ~/.claude, import the',
  '                    shared instructions from ~/.claude/CLAUDE.md, and register the',
  '                    MCP servers at user scope with `claude mcp add-json`',
  '  --platform <p>    override platform detection: auto (default), posix or win32',
  '',
  'On Windows run setup.cmd; on POSIX run ./setup.sh. Both call this file with node.',
].join('\n');

/**
 * @typedef {Object} Options
 * @property {'auto'|'posix'|'win32'} platform
 * @property {boolean} print
 * @property {boolean} dryRun
 * @property {boolean} installMcp
 * @property {boolean} installAgents
 * @property {boolean} installClaudeUser
 * @property {boolean} help
 */

/**
 * @param {string} message
 * @param {number} [code]
 * @returns {never}
 */
function fail(message, code = 1) {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

// `--print | head` closes stdout early; that is not an install failure.
process.stdout.on('error', (error) => {
  if (/** @type {{code?: string}} */ (error).code === 'EPIPE') process.exit(0);
  throw error;
});

/**
 * Diagnostics never go to stdout in `--print` mode: that stream carries the
 * document.
 *
 * @param {string} message
 */
function log(message) {
  process.stderr.write(`${message}\n`);
}

/**
 * @param {string[]} argv
 * @returns {Options}
 */
function parseArgs(argv) {
  /** @type {Options} */
  const options = {
    platform: 'auto',
    print: false,
    dryRun: false,
    installMcp: false,
    installAgents: false,
    installClaudeUser: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--print') options.print = true;
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--install-mcp') options.installMcp = true;
    else if (arg === '--install-agents') options.installAgents = true;
    else if (arg === '--install-claude-user') options.installClaudeUser = true;
    else if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--platform') {
      const value = argv[index + 1];
      if (value === undefined) fail('setup: --platform requires a value (auto, posix or win32)', 2);
      if (value !== 'auto' && value !== 'posix' && value !== 'win32') {
        fail(`setup: unknown platform ${JSON.stringify(value)} — expected auto, posix or win32`, 2);
      }
      options.platform = value;
      index += 1;
    } else {
      fail(`setup: unknown argument: ${arg}\n${USAGE}`, 2);
    }
  }
  return options;
}

/**
 * `auto` is the host, `win32` is a Windows target — producible from any host so
 * the Windows path table can be tested on Linux.
 *
 * @param {'auto'|'posix'|'win32'} requested
 * @returns {'posix'|'win32'}
 */
function resolvePlatform(requested) {
  if (requested === 'auto') return process.platform === 'win32' ? 'win32' : 'posix';
  return requested;
}

/**
 * Paths are emitted with `/` on both platforms: Windows accepts them, and JSON
 * and TOML then need no backslash escaping.
 *
 * @param {string} value
 * @returns {string}
 */
function normalize(value) {
  return value.split('\\').join('/').replace(/\/+$/, '');
}

/**
 * The bundle root comes from this file's own location, never the cwd: the
 * installer must work from any directory the user happens to be in.
 *
 * @returns {string}
 */
function bundleRootFromModule() {
  return normalize(path.dirname(path.dirname(fileURLToPath(import.meta.url))));
}

/**
 * @param {'posix'|'win32'} platform
 * @returns {string}
 */
function homeDir(platform) {
  if (platform === 'posix') return normalize(os.homedir());
  const userProfile = process.env.USERPROFILE;
  if (userProfile !== undefined && userProfile !== '') return normalize(userProfile);
  const drive = process.env.HOMEDRIVE;
  const rest = process.env.HOMEPATH;
  if (drive !== undefined && drive !== '' && rest !== undefined && rest !== '') {
    return normalize(`${drive}${rest}`);
  }
  log('setup: USERPROFILE and HOMEDRIVE/HOMEPATH are both empty; falling back to the host home directory');
  return normalize(os.homedir());
}

/**
 * Global install roots. Only the ones a flag actually writes to are used;
 * listing them keeps the plan honest about where this bundle would land.
 *
 * @param {'posix'|'win32'} platform
 * @returns {{home: string, antigravityMcp: string, codexHome: string, claudeHome: string, zcodeHome: string}}
 */
function globalTargets(platform) {
  const home = homeDir(platform);
  const join = (/** @type {string} */ base, /** @type {string} */ rest) => normalize(path.join(base, rest));
  return {
    home,
    antigravityMcp: join(home, '.gemini/config/mcp_config.json'),
    codexHome: normalize(process.env.CODEX_HOME || join(home, '.codex')),
    claudeHome: normalize(process.env.CLAUDE_CONFIG_DIR || join(home, '.claude')),
    zcodeHome: normalize(process.env.ZCODE_HOME || join(home, '.zcode')),
  };
}

/**
 * Escape a value for the file syntax it is substituted into. Normalized paths
 * carry no backslash, so only the quote matters — and JSON and TOML agree on it.
 *
 * @param {string} value
 * @returns {string}
 */
function escapeValue(value) {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Resolve the placeholder and switch the interpreter for the target platform.
 *
 * @param {string} text
 * @param {{root: string, platform: 'posix'|'win32'}} options
 * @returns {string}
 */
function substitute(text, { root, platform }) {
  let resolved = text.split(PLACEHOLDER).join(escapeValue(root));
  if (platform === 'win32') resolved = resolved.split(POSIX_VENV_PYTHON).join(WIN32_VENV_PYTHON);
  return resolved;
}

/**
 * @param {string} relPath
 * @returns {boolean}
 */
function isJson(relPath) {
  return relPath.endsWith('.json');
}

/**
 * A JSON rewrite that stops parsing must fail before it replaces the template.
 *
 * @param {string} relPath
 * @param {string} content
 */
function assertParses(relPath, content) {
  if (!isJson(relPath)) return;
  try {
    JSON.parse(content);
  } catch (error) {
    fail(`setup: ${relPath} is not valid JSON after substitution (${error.message}) — regenerate the bundle and re-run`);
  }
}

/**
 * @param {string} root
 * @returns {string[]} candidate files that exist, in a stable order
 */
function existingTargets(root) {
  return CONFIG_TARGETS.filter((relPath) => fs.existsSync(path.join(root, relPath)));
}

/**
 * @param {string} root
 * @returns {string[]} files still carrying the placeholder
 */
function unresolvedTargets(root) {
  return existingTargets(root).filter((relPath) => fs.readFileSync(path.join(root, relPath), 'utf8').includes(PLACEHOLDER));
}

/**
 * Probe candidates in order and stop at the first usable one. PANTHEON_PYTHON is
 * explicit: when set, only it is probed, so a typo fails instead of silently
 * falling through to a different interpreter.
 *
 * @param {'posix'|'win32'} platform
 * @returns {{command: string, prefix: string[], label: string, version: string}}
 */
function discoverPython(platform) {
  /** @type {{label: string, missing: boolean}[]} */
  const seen = [];
  const probe = [
    '-c',
    `import sys; print("%d.%d.%d" % sys.version_info[:3]); raise SystemExit(0 if sys.version_info >= (${MIN_PYTHON[0]}, ${MIN_PYTHON[1]}) else 1)`,
  ];
  const explicit = process.env.PANTHEON_PYTHON;
  /** @type {{command: string, prefix: string[], label: string}[]} */
  const candidates = [];
  if (explicit !== undefined && explicit !== '') {
    candidates.push({ command: explicit, prefix: [], label: `PANTHEON_PYTHON=${explicit}` });
  } else {
    candidates.push({ command: 'python3', prefix: [], label: 'python3' });
    candidates.push({ command: 'python', prefix: [], label: 'python' });
    if (platform === 'win32') candidates.push({ command: 'py', prefix: ['-3'], label: 'py -3' });
  }

  for (const candidate of candidates) {
    try {
      const out = execFileSync(candidate.command, [...candidate.prefix, ...probe], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      return { ...candidate, version: out.trim() };
    } catch (error) {
      // A missing interpreter and a too-old one are different failures; the
      // message below has to distinguish them.
      const code = /** @type {{code?: string}} */ (error).code;
      seen.push({ label: candidate.label, missing: code === 'ENOENT' });
    }
  }

  const detail = seen.map((candidate) => `${candidate.label} (${candidate.missing ? 'not found' : `not Python ${MIN_PYTHON_TEXT}+`})`);
  if (explicit !== undefined && explicit !== '') {
    fail(
      `setup: PANTHEON_PYTHON=${explicit} is not a usable Python ${MIN_PYTHON_TEXT}+ interpreter — point it at a working interpreter or unset it`,
    );
  }
  fail(
    `setup: no usable Python found (tried ${detail.length > 0 ? detail.join(', ') : 'python3, python'}).\n` +
      `setup: the MCP servers need Python ${MIN_PYTHON_TEXT}+. Install it, or set PANTHEON_PYTHON to the interpreter path.`,
  );
}

/**
 * @param {string} root
 * @param {'posix'|'win32'} platform
 * @returns {string}
 */
function venvPythonPath(root, platform) {
  return normalize(path.join(root, platform === 'win32' ? WIN32_VENV_PYTHON : POSIX_VENV_PYTHON));
}

/**
 * Create the venv with the discovered interpreter and install the pins.
 *
 * @param {{root: string, platform: 'posix'|'win32', dryRun: boolean}} options
 * @returns {{python: string, venvPython: string}|null} null when the bundle ships no servers
 */
function prepareRuntime({ root, platform, dryRun }) {
  const requirements = path.join(root, 'mcp', 'requirements.txt');
  if (!fs.existsSync(requirements)) {
    log('setup: no Python servers in this bundle; no venv step');
    return null;
  }
  if (dryRun) {
    log(`setup: python would be discovered from PANTHEON_PYTHON, python3, python${platform === 'win32' ? ' or py -3' : ''} (--dry-run runs no interpreter)`);
    log(`setup: would create ${normalize(path.join(root, 'mcp', 'venv'))}`);
    log(`setup: would install ${normalize(requirements)} into that venv`);
    return { python: '(not probed)', venvPython: venvPythonPath(root, platform) };
  }

  const python = discoverPython(platform);
  log(`setup: python interpreter: ${python.label} (Python ${python.version})`);

  const venvDir = path.join(root, 'mcp', 'venv');
  const venvPython = venvPythonPath(root, platform);
  if (!fs.existsSync(venvPython)) {
    log(`setup: creating ${normalize(venvDir)}`);
    try {
      execFileSync(python.command, [...python.prefix, '-m', 'venv', venvDir], { stdio: 'inherit', windowsHide: true });
    } catch (error) {
      fail(`setup: could not create ${normalize(venvDir)} (${/** @type {Error} */ (error).message}) — install the venv module for Python ${MIN_PYTHON_TEXT}+`);
    }
    if (!fs.existsSync(venvPython)) {
      fail(`setup: ${venvPython} was not created — the interpreter at ${python.label} cannot build a venv`);
    }
  }

  log('setup: installing pinned MCP dependencies');
  try {
    execFileSync(
      venvPython,
      ['-m', 'pip', 'install', '--no-input', '--disable-pip-version-check', '--quiet', '-r', normalize(requirements)],
      { stdio: 'inherit', windowsHide: true },
    );
  } catch (error) {
    fail(`setup: pip install failed (${/** @type {Error} */ (error).message}) — check the network and mcp/requirements.txt`);
  }
  return { python: python.label, venvPython };
}

/**
 * Write only when the bytes change, so a second run is a no-op.
 *
 * @param {string} full
 * @param {string} content
 * @returns {boolean} true when the file changed
 */
function writeIfChanged(full, content) {
  const existing = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
  if (existing === content) return false;
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const temporary = `${full}.tmp`;
  fs.writeFileSync(temporary, content, 'utf8');
  fs.renameSync(temporary, full);
  return true;
}

/**
 * Merge the bundle's servers into the user-scope Antigravity file by key:
 * unrelated top-level keys and unrelated servers survive, and the previous file
 * is copied to `.bak` before it is replaced.
 *
 * @param {{root: string, platform: 'posix'|'win32', home: string, dryRun: boolean}} options
 */
function installMcp({ root, platform, home, dryRun }) {
  const templatePath = path.join(root, '.agents', 'mcp_config.json');
  if (!fs.existsSync(templatePath)) {
    fail('setup: --install-mcp needs .agents/mcp_config.json; this bundle has no user-scope MCP file to merge into', 2);
  }
  const bundle = JSON.parse(substitute(fs.readFileSync(templatePath, 'utf8'), { root, platform }));
  const incoming = bundle.mcpServers;
  if (incoming === undefined || typeof incoming !== 'object' || incoming === null || Object.keys(incoming).length === 0) {
    log('setup: no MCP servers in this bundle — nothing to merge');
    return;
  }

  const destination = normalize(path.join(home, '.gemini/config/mcp_config.json'));
  let current = {};
  let currentText = null;
  if (fs.existsSync(destination)) {
    currentText = fs.readFileSync(destination, 'utf8');
    try {
      current = currentText.trim() === '' ? {} : JSON.parse(currentText);
    } catch (error) {
      fail(`setup: ${destination} is not valid JSON (${/** @type {Error} */ (error).message}); left untouched`);
    }
    if (current === null || typeof current !== 'object' || Array.isArray(current)) {
      fail(`setup: ${destination} top level is not a JSON object; left untouched`);
    }
  }
  const servers = current.mcpServers === undefined ? {} : current.mcpServers;
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) {
    fail(`setup: mcpServers in ${destination} is not an object; left untouched`);
  }

  const added = Object.keys(incoming).filter((name) => !(name in servers));
  const replaced = Object.keys(incoming).filter((name) => name in servers && JSON.stringify(servers[name]) !== JSON.stringify(incoming[name]));
  const unchanged = Object.keys(incoming).filter((name) => name in servers && JSON.stringify(servers[name]) === JSON.stringify(incoming[name]));

  const merged = { ...current, mcpServers: { ...servers, ...incoming } };
  const mergedText = `${JSON.stringify(merged, null, 2)}\n`;

  if (currentText === mergedText) {
    log(`setup: ${destination} already up to date`);
    return;
  }
  if (dryRun) {
    log(`setup: would write ${destination}`);
    for (const name of added) log(`  + mcpServers.${name}`);
    for (const name of replaced) log(`  ~ mcpServers.${name} (replaced)`);
    for (const name of unchanged) log(`  = mcpServers.${name} (already identical)`);
    log(`setup: dry run — ${destination} untouched`);
    return;
  }
  if (currentText !== null) {
    fs.copyFileSync(destination, `${destination}.bak`);
    log(`setup: backed up ${destination} -> ${destination}.bak`);
  }
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.tmp`;
  fs.writeFileSync(temporary, mergedText, 'utf8');
  // Parse what will be installed: a merge that produced invalid JSON must fail
  // with the original file still in place.
  JSON.parse(fs.readFileSync(temporary, 'utf8'));
  fs.renameSync(temporary, destination);
  log(`setup: merged ${Object.keys(incoming).length} server(s) into ${destination}`);
  for (const name of added) log(`  + mcpServers.${name}`);
  for (const name of replaced) log(`  ~ mcpServers.${name} (replaced)`);
  for (const name of unchanged) log(`  = mcpServers.${name} (already identical)`);
}

/**
 * Copy agent definitions a host reads from user scope. zcode is the only bundle
 * whose personas live outside the workspace: Antigravity reads
 * `.agents/agents/` in place, and no user-scope agent directory is documented
 * for it, so nothing is invented and nothing is written.
 *
 * @param {{root: string, platform: 'posix'|'win32', zcodeHome: string, dryRun: boolean}} options
 */
function installAgents({ root, platform, zcodeHome, dryRun }) {
  const antigravityAgents = path.join(root, '.agents', 'agents');
  const zcodeAgents = path.join(root, 'agents');
  if (!fs.existsSync(zcodeAgents)) {
    if (fs.existsSync(antigravityAgents)) {
      log('setup: Antigravity reads agents from the workspace .agents/agents/ and no user-scope agent directory is documented; --install-agents leaves them in place');
      return;
    }
    fail('setup: --install-agents given, but this bundle ships no agent definitions', 2);
  }
  const sources = fs.readdirSync(zcodeAgents).filter((name) => name.endsWith('.md')).sort();
  if (sources.length === 0) {
    fail(`setup: ${normalize(zcodeAgents)} carries no *.md — nothing to install`);
  }
  const destination = normalize(path.join(zcodeHome, 'agents'));
  if (dryRun) {
    log(`setup: would install agent definitions into ${destination}`);
    for (const name of sources) {
      log(`setup:   would write ${destination}/${name}`);
      if (fs.existsSync(path.join(destination, name))) log(`setup:   would back up ${destination}/${name} first`);
    }
    return;
  }
  fs.mkdirSync(destination, { recursive: true });
  let installed = 0;
  for (const name of sources) {
    const source = fs.readFileSync(path.join(zcodeAgents, name), 'utf8');
    const target = path.join(destination, name);
    if (fs.existsSync(target)) {
      if (fs.readFileSync(target, 'utf8') === source) {
        log(`setup: ${destination}/${name} already up to date`);
        continue;
      }
      fs.copyFileSync(target, `${target}.bak`);
      log(`setup: backed up ${destination}/${name} -> ${destination}/${name}.bak`);
    }
    fs.writeFileSync(target, source, 'utf8');
    log(`setup: installed ${destination}/${name}`);
    installed += 1;
  }
  log(`setup: ${installed} agent definition(s) installed in ${destination}`);
  if (platform === 'win32') log('setup: restart the host after installing definitions into its user directory');
}

/** Command the bundle's agent hooks run inside a project; a user install re-points it. */
const PROJECT_GUARD_COMMAND = 'node "$CLAUDE_PROJECT_DIR/.claude/hooks/pantheon-guard.mjs"';
/** Markers around the import this installer owns inside the user CLAUDE.md. */
const IMPORT_BEGIN = '<!-- pantheon-port:begin -->';
const IMPORT_END = '<!-- pantheon-port:end -->';

/**
 * Every file under `dir`, as forward-slash paths relative to it.
 *
 * @param {string} dir
 * @returns {string[]}
 */
function listFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  /** @type {string[]} */
  const out = [];
  const walk = (/** @type {string} */ rel) => {
    for (const entry of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      const next = rel === '' ? entry.name : `${rel}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (entry.isFile()) out.push(next);
    }
  };
  walk('');
  return out.sort();
}

/**
 * Write `content` to `target` unless it already holds it; a different existing
 * file is kept as `<target>.bak` first.
 *
 * @param {string} target
 * @param {string|Buffer} content
 * @param {boolean} dryRun
 * @returns {'same'|'new'|'updated'}
 */
function installFile(target, content, dryRun) {
  const exists = fs.existsSync(target);
  if (exists && Buffer.compare(fs.readFileSync(target), Buffer.from(content)) === 0) return 'same';
  if (dryRun) return exists ? 'updated' : 'new';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (exists) fs.copyFileSync(target, `${target}.bak`);
  fs.writeFileSync(target, content);
  return exists ? 'updated' : 'new';
}

/**
 * Put (or refresh) the marked import block in the user CLAUDE.md, leaving every
 * other line of the file as it was.
 *
 * @param {string} file
 * @param {string} importLine
 * @param {boolean} dryRun
 * @returns {'same'|'new'|'updated'}
 */
function upsertImport(file, importLine, dryRun) {
  const block = `${IMPORT_BEGIN}\n${importLine}\n${IMPORT_END}`;
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const begin = current.indexOf(IMPORT_BEGIN);
  const end = current.indexOf(IMPORT_END);
  let next;
  if (begin !== -1 && end > begin) {
    next = current.slice(0, begin) + block + current.slice(end + IMPORT_END.length);
  } else {
    next = current === '' ? `${block}\n` : `${current.replace(/\n*$/, '\n\n')}${block}\n`;
  }
  return installFile(file, next, dryRun);
}

/**
 * Register the bundle's MCP servers at Claude Code user scope through the
 * `claude` CLI (`PANTHEON_CLAUDE` overrides the binary). The CLI owns its
 * config file, so this installer never edits it directly; without the CLI the
 * exact commands are printed instead.
 *
 * @param {{root: string, dryRun: boolean}} options
 */
function registerClaudeMcp({ root, dryRun }) {
  const configPath = path.join(root, '.mcp.json');
  if (!fs.existsSync(configPath)) {
    log('setup: this bundle ships no .mcp.json — no MCP server to register');
    return;
  }
  const text = fs.readFileSync(configPath, 'utf8');
  if (text.includes(PLACEHOLDER) && !dryRun) {
    fail(`setup: .mcp.json still carries ${PLACEHOLDER}; it must be resolved before registering`);
  }
  const servers = JSON.parse(text).mcpServers ?? {};
  const bin = process.env.PANTHEON_CLAUDE || 'claude';
  for (const [name, config] of Object.entries(servers)) {
    const args = ['mcp', 'add-json', '--scope', 'user', name, JSON.stringify(config)];
    if (dryRun) {
      log(`setup: would run ${bin} ${args.slice(0, 5).join(' ')} '<config>'`);
      continue;
    }
    try {
      execFileSync(bin, ['mcp', 'remove', '--scope', 'user', name], { stdio: 'ignore' });
    } catch {
      // Not registered yet: nothing to remove.
    }
    try {
      execFileSync(bin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      log(`setup: registered MCP server ${name} at user scope`);
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error).code;
      if (code === 'ENOENT') {
        log(`setup: ${bin} not found; register ${name} yourself with:`);
        log(`  claude mcp add-json --scope user ${name} '${JSON.stringify(config)}'`);
        continue;
      }
      fail(`setup: ${bin} mcp add-json ${name} failed: ${/** @type {Error} */ (error).message}`);
    }
  }
}

/**
 * Install a Claude Code bundle at user scope. Agents keep their frontmatter
 * guard hooks, re-pointed from the project copy to `<claudeHome>/hooks/`, so the
 * per-agent rule runs in every project. Only the shared instructions are
 * imported: the `zeus-*` rules would turn the main session into an orchestrator.
 *
 * @param {{root: string, platform: 'posix'|'win32', claudeHome: string, dryRun: boolean}} options
 */
function installClaudeUser({ root, platform, claudeHome, dryRun }) {
  const bundleClaude = path.join(root, '.claude');
  if (!fs.existsSync(path.join(bundleClaude, 'agents'))) {
    fail('setup: --install-claude-user needs a Claude Code bundle (.claude/agents/ is missing)', 2);
  }
  const counts = { same: 0, new: 0, updated: 0 };
  const note = (/** @type {'same'|'new'|'updated'} */ result) => {
    counts[result] += 1;
  };
  const guardTarget = normalize(path.join(claudeHome, 'hooks', 'pantheon-guard.mjs'));
  const userGuardCommand = `node "${guardTarget}"`;

  for (const rel of listFiles(path.join(bundleClaude, 'agents')).filter((name) => name.endsWith('.md'))) {
    const text = fs
      .readFileSync(path.join(bundleClaude, 'agents', rel), 'utf8')
      .split(JSON.stringify(PROJECT_GUARD_COMMAND))
      .join(JSON.stringify(userGuardCommand));
    note(installFile(path.join(claudeHome, 'agents', rel), text, dryRun));
  }
  const guardSource = path.join(bundleClaude, 'hooks', 'pantheon-guard.mjs');
  if (fs.existsSync(guardSource)) note(installFile(guardTarget, fs.readFileSync(guardSource), dryRun));
  for (const dir of ['skills', 'commands']) {
    for (const rel of listFiles(path.join(bundleClaude, dir))) {
      note(installFile(path.join(claudeHome, dir, rel), fs.readFileSync(path.join(bundleClaude, dir, rel)), dryRun));
    }
  }
  const shared = path.join(root, 'PANTHEON-SHARED.md');
  if (fs.existsSync(shared)) {
    const sharedTarget = normalize(path.join(claudeHome, 'pantheon', 'PANTHEON-SHARED.md'));
    note(installFile(sharedTarget, fs.readFileSync(shared), dryRun));
    note(upsertImport(path.join(claudeHome, 'CLAUDE.md'), `@${sharedTarget}`, dryRun));
  }
  const verb = dryRun ? 'would install' : 'installed';
  log(
    `setup: ${verb} into ${normalize(claudeHome)} — ${counts.new} new, ${counts.updated} updated (previous kept as .bak), ${counts.same} unchanged`,
  );
  registerClaudeMcp({ root, dryRun });
  if (platform === 'win32') log('setup: restart Claude Code after a user-scope install');
}

/**
 * Per-host closing notes: both Codex and zcode run hooks from a place this
 * installer cannot write safely, so the exact step is printed, never taken.
 *
 * @param {string} root
 */
function closingNotes(root) {
  if (fs.existsSync(path.join(root, '.codex', 'hooks.json'))) {
    log('setup: hook trust pending — open /hooks in Codex and approve the pantheon-guard hook.');
    log('setup: approval is bound to the script hash; regenerating the bundle asks again.');
    log('setup: without trust the hook does not run and per-specialist rules fall back to prose-only.');
  }
  if (fs.existsSync(path.join(root, '.zcode', 'config.json'))) {
    log('setup: zcode runs hooks only from the user config (~/.zcode/cli/config.json);');
    log('setup: a hooks block in a project config is ignored (config_project_hooks_ignored).');
    log('setup: copy .zcode/config.json there, or merge only its hooks block, to use the guard.');
  }
  if (fs.existsSync(path.join(root, '.agents', 'mcp_config.json'))) {
    log('setup: MCP servers load from the workspace .agents/mcp_config.json; --install-mcp is the fallback that merges them into the user-scope config.');
  }
}

/**
 * @param {Options} options
 * @returns {number} exit code
 */
function main(options) {
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const platform = resolvePlatform(options.platform);
  const root = bundleRootFromModule();
  const targets = existingTargets(root);
  if (targets.length === 0) {
    fail(
      `setup: no bundle configuration found under ${root} — run this file from an extracted bundle, or regenerate the bundle`,
    );
  }
  const { home, zcodeHome, claudeHome } = globalTargets(platform);

  if (options.print) {
    log(`setup: platform ${platform}`);
    log(`setup: user home ${home}`);
    const unresolved = unresolvedTargets(root);
    if (unresolved.length === 0) {
      log('setup: no ' + PLACEHOLDER + ' left to resolve; printing the files unchanged');
      for (const relPath of targets) process.stdout.write(fs.readFileSync(path.join(root, relPath), 'utf8'));
      return 0;
    }
    for (const relPath of unresolved) {
      if (unresolved.length > 1) process.stdout.write(`=== ${relPath} ===\n`);
      const text = fs.readFileSync(path.join(root, relPath), 'utf8');
      const resolved = substitute(text, { root, platform });
      assertParses(relPath, resolved);
      process.stdout.write(resolved);
    }
    return 0;
  }

  if (options.dryRun) {
    log(`setup: bundle root ${root}`);
    log(`setup: platform ${platform}`);
    log(`setup: user home ${home}`);
    log(`setup: codex home ${globalTargets(platform).codexHome}`);
    log(`setup: claude home ${globalTargets(platform).claudeHome}`);
    log(`setup: zcode home ${zcodeHome}`);
    prepareRuntime({ root, platform, dryRun: true });
    for (const relPath of unresolvedTargets(root)) log(`setup: would rewrite ${relPath} with the absolute bundle root`);
    if (options.installMcp) installMcp({ root, platform, home, dryRun: true });
    else log(`setup: --install-mcp not given; ${home} stays untouched`);
    if (options.installAgents) installAgents({ root, platform, zcodeHome, dryRun: true });
    else log(`setup: --install-agents not given; ${zcodeHome} stays untouched`);
    if (options.installClaudeUser) installClaudeUser({ root, platform, claudeHome, dryRun: true });
    log('setup: dry run — nothing was written');
    return 0;
  }

  prepareRuntime({ root, platform, dryRun: false });

  for (const relPath of unresolvedTargets(root)) {
    const full = path.join(root, relPath);
    const resolved = substitute(fs.readFileSync(full, 'utf8'), { root, platform });
    assertParses(relPath, resolved);
    if (writeIfChanged(full, resolved)) log(`setup: resolved ${relPath}`);
    else log(`setup: ${relPath} already resolved`);
  }

  if (options.installMcp) installMcp({ root, platform, home, dryRun: false });
  if (options.installAgents) installAgents({ root, platform, zcodeHome, dryRun: false });
  else if (fs.existsSync(path.join(root, 'agents'))) {
    log(`setup: agent definitions were not installed; run this installer with --install-agents to copy them into ${zcodeHome}/agents`);
  }
  if (options.installClaudeUser) installClaudeUser({ root, platform, claudeHome, dryRun: false });

  closingNotes(root);
  log(`setup: ready (platform ${platform}, bundle root ${root})`);
  return 0;
}

try {
  process.exitCode = main(parseArgs(process.argv.slice(2)));
} catch (error) {
  fail(`setup: ${/** @type {Error} */ (error).message}`, 1);
}
