/**
 * MCP bundle: the two Python servers that ship with the port, their support
 * modules, the catalogue mirror `pantheon-resources` reads and the generated
 * requirements file. The installer itself is one shared asset
 * (`install/setup.mjs`), not a file of this bundle.
 *
 * The Python files are copied byte for byte from the source checkout. Nothing
 * is transliterated, rewritten or generated: a copied server is a server whose
 * behaviour is already known, and a hand-edited copy would silently diverge.
 *
 * The `.mcp.json` template and the structural check live in `./mcp-json.mjs`.
 *
 * @module emit/mcp
 */

import fs from 'node:fs';
import path from 'node:path';
import { renderMcpRequirements } from './mcp-render.mjs';
import {
  MCP_BUNDLE_DIR,
  MCP_HOME_DIR,
  MCP_REQUIREMENTS_FILE,
  MCP_REQUIREMENTS_PACKAGES,
  MCP_REQUIREMENTS_REMOVED,
  MCP_SERVERS,
  MCP_SUPPORT_FILES,
} from '../vocab/tables.mjs';

// The two target-shared renderers live in a dependency-free module so an
// emitter that must stay filesystem-free can import them. Re-exported here
// because this module remains the MCP entry point.
export { renderMcpRequirements };


/**
 * Human-facing notes for the bundle. Kept deterministic: no timestamps, no
 * host paths.
 *
 * @returns {string}
 */
export function renderMcpReadme() {
  const lines = [];
  const push = (/** @type {string} */ line = '') => lines.push(line);

  push('# `mcp/` — the two MCP servers that ship with this bundle');
  push();
  push('| Server | Tools | Reads |');
  push('|---|---|---|');
  push('| `pantheon-memory` | 9 tools (memory search/write, checkpoints, code index) | `../mcp-home/memory/memory.db` (SQLite FTS5) |');
  push('| `pantheon-resources` | 0 tools — 10 `pantheon://` resources | `../mcp-home/{agents,skills,routing.yml}` |');
  push();
  push('Both are stdio servers, declared in `../.mcp.json` without a `type` key (the');
  push('target infers the transport) and without a `cwd` (they resolve every path');
  push('from the environment).');
  push();
  push('## Not shipped, and why');
  push();
  push('- `pantheon-code-mode` — self-service script execution: its approval model');
  push('  has no human gate.');
  push('- `pantheon-persistence` — its `goal_*` tools need the');
  push('  `ai.opencode/sessionID` field, supplied by a six-line patch that was never');
  push('  applied.');
  push('- `pantheon-vision` — a fixed Zen endpoint plus the OpenCode `opencode.db`.');
  push();
  push('`PORTABILITY.md` §e is the authoritative table.');
  push();
  push('## Requirement: Python 3.11+');
  push();
  push(`\`${MCP_REQUIREMENTS_FILE}\` pins the exact source versions of the packages this`);
  push('bundle installs. It is generated, not copied. Only one source pin is dropped:');
  push();
  push('| Package | Pin | Why it is not here |');
  push('|---|---|---|');
  for (const removed of MCP_REQUIREMENTS_REMOVED) {
    push(`| \`${removed.name}\` | ${removed.pin} | ${removed.reason} |`);
  }
  push();
  push('Kept because a shipped file imports it directly, in source-file order:');
  for (const pkg of MCP_REQUIREMENTS_PACKAGES) {
    if (pkg.explicit === true) continue;
    push(`- \`${pkg.name}==${pkg.pin}\` — imported by ${pkg.importedBy.map((file) => `\`${file}\``).join(', ')}`);
  }
  push();
  push('Kept as an explicit pin even though nothing in this bundle imports it:');
  push('`fastmcp` installs these transitively, but the pin is deliberate — it keeps a');
  push('fresh install reproducible instead of inheriting whatever the resolver picks:');
  for (const pkg of MCP_REQUIREMENTS_PACKAGES) {
    if (pkg.explicit !== true) continue;
    push(`- \`${pkg.name}==${pkg.pin}\``);
  }
  push();
  push('The full source list stays in the bundle for audit:');
  push('`servers/requirements-mcp.txt` is a verbatim copy and is never installed;');
  push('the shared installer installs `requirements.txt`.');
  push();
  push('## Run once');
  push();
  push('```sh');
  push('cd .. && ./setup.sh          # the wrappers live at the bundle root');
  push('```');
  push();
  push('```bat');
  push('cd .. && setup.cmd');
  push('```');
  push();
  push('Both wrappers call `install/setup.mjs`, so a Windows extraction installs the');
  push('same bundle as a POSIX one. Installing needs **Node 20+** (the runtime the');
  push('port already requires); the MCP servers themselves need Python 3.11+, and');
  push('the installer finds it as `python3`, `python` or `py -3`. It creates');
  push('`mcp/venv` (`Scripts/python.exe` on Windows), installs the pinned');
  push('dependencies and rewrites `../.mcp.json`, replacing');
  push('`${PANTHEON_BUNDLE_ROOT}` with the absolute path of this bundle. `--check`');
  push('compares `.mcp.json` **structurally** rather than byte for byte, so a');
  push('resolved file is not drift: the two expected servers, their entry points and');
  push('`PANTHEON_HOME`/`PANTHEON_PROJECT` must still match, while any absolute root');
  push('is accepted. No `type`, no `cwd`, no extra server.');
  push();
  push('## Validate without running anything');
  push();
  push('```sh');
  push('./setup.sh --print');
  push('```');
  push();
  push('Prints the resolved JSON and exits: no venv, no `pip`, no rewrite. Use it to');
  push('confirm the paths before starting Claude Code. `--platform win32 --print`');
  push('renders the Windows paths from any host.');
  push();
  push('## The catalogue mirror');
  push();
  push('`pantheon-resources` lists agents and skills from `PANTHEON_HOME/<name>`, so');
  push('`../mcp-home/` mirrors the **generated** catalogue (`.claude/agents/*.md`,');
  push('`.claude/skills/*/SKILL.md`) rather than the source checkout: the resources');
  push('must describe what is installed. `mcp_resources.py` reads only `name` and');
  push('`description` from the YAML frontmatter with `yaml.safe_load`, which the');
  push('generated frontmatter satisfies. Reference files are not mirrored — no');
  push('resource reads them.');
  push();
  return `${lines.join('\n')}\n`;
}

/**
 * Every file the MCP bundle contributes.
 *
 * @param {string} sourceDir absolute path to the pantheon-opencode checkout
 * @param {Map<string, string>} emitted the tree already built by the emitter
 * @returns {Map<string, string>} relative path → content
 */
export function mcpBundleFiles(sourceDir, emitted) {
  /** @type {Map<string, string>} */
  const files = new Map();
  const sourceMcpDir = path.join(sourceDir, 'src', 'mcp');
  const mirrorNote = path.join('src', 'mcp');

  const copies = [...MCP_SERVERS.map((server) => server.file), ...MCP_SUPPORT_FILES];
  for (const file of copies) {
    const full = path.join(sourceMcpDir, file);
    if (!fs.existsSync(full)) {
      throw new Error(`source is missing ${path.join(mirrorNote, file)} — MCP bundle cannot be built`);
    }
    files.set(`${MCP_BUNDLE_DIR}/servers/${file}`, fs.readFileSync(full, 'utf8'));
  }

  const routing = path.join(sourceDir, 'src', 'routing.yml');
  if (!fs.existsSync(routing)) {
    throw new Error('source is missing src/routing.yml — MCP catalogue mirror cannot be built');
  }
  files.set(`${MCP_HOME_DIR}/routing.yml`, fs.readFileSync(routing, 'utf8'));

  const agentsPrefix = '.claude/agents/';
  const skillsPrefix = '.claude/skills/';
  for (const [relPath, content] of emitted) {
    if (relPath.startsWith(agentsPrefix)) {
      files.set(`${MCP_HOME_DIR}/agents/${relPath.slice(agentsPrefix.length)}`, content);
    } else if (relPath.startsWith(skillsPrefix) && relPath.endsWith('/SKILL.md')) {
      const id = relPath.slice(skillsPrefix.length, -'/SKILL.md'.length);
      files.set(`${MCP_HOME_DIR}/skills/${id}/SKILL.md`, content);
    }
  }

  files.set(`${MCP_BUNDLE_DIR}/${MCP_REQUIREMENTS_FILE}`, renderMcpRequirements());
  files.set(`${MCP_BUNDLE_DIR}/README.md`, renderMcpReadme());
  return files;
}
