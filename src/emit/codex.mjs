/**
 * Codex emitter: IR bundle → `.codex/agents/*.toml`, `AGENTS.md`, `.agents/skills/`,
 * `.codex/config.toml`, `.codex/hooks.json`, `install/setup.mjs` (+ its two
 * wrappers), `codex/README.md` and `PORTABILITY.md`.
 *
 * Architectural rule of this module: it consumes **only** the IR bundle it is
 * handed plus the two guard assets the caller passes in. It must not import from
 * `src/parse/`, must not import `node:fs` and must not read `.sources/` itself —
 * `tests/codex.test.mjs` fails the build if that changes, transitively through
 * anything this file imports. That is why the guard sources arrive as strings
 * (the CLI reads them) and the Python servers arrive through `bundle.mcp`.
 *
 * Codex shape, as documented by the host:
 *   - one TOML per agent (`name`, `description`, `developer_instructions`, and
 *     `[features] shell_tool = false` when the source grants no shell) and
 *     **no** `sandbox_mode`, `approval_policy`, `model_provider` or `mcp_servers`
 *     in that file: a custom agent cannot set them;
 *   - one hierarchical `AGENTS.md`, plain markdown, no frontmatter; the host
 *     truncates it past `project_doc_max_bytes` (32768) without a documented
 *     warning, so the build fails above that size instead of emitting it;
 *   - MCP servers and hooks in `.codex/config.toml` / `.codex/hooks.json`, which
 *     are bundle-scoped, not agent-scoped.
 *
 * @module emit/codex
 */

import {
  AGENT_SCOPED_PREFIX,
  CODEX_AGENTS_MD,
  CODEX_AGENTS_MD_MAX_BYTES,
  CODEX_AGENT_DIR,
  CODEX_README_PATH,
  CODEX_SKILL_DIR,
  MCP_BUNDLE_DIR,
  MCP_HOME_DIR,
} from '../vocab/tables.mjs';
import {
  CODEX_CONFIG_PATH,
  CODEX_HOOK_PATH,
  CODEX_HOOKS_PATH,
  renderCodexConfig,
  renderCodexHooks,
  renderCodexReadme,
} from './codex-config.mjs';
import { renderCodexReport } from './codex-report.mjs';
import { renderMcpRequirements } from './mcp-render.mjs';
import { installerFiles } from './installer-wrap.mjs';
import { serializeFrontmatter } from './frontmatter-writer.mjs';
import { instructionId } from './instruction-id.mjs';
import { rewriteBody } from './rewrite.mjs';
import { toToml } from './toml.mjs';

// Re-exported for the tests and for any caller that already imported it from
// here; the rule itself lives in `./instruction-id.mjs` because the zcode
// emitter needs the identical heading and must not import this module.
export { instructionId };

/**
 * @typedef {Object} CodexReport
 * @property {string} sourceDir
 * @property {{bytes: number, maxBytes: number, overLimit: boolean, shared: {file: string, bytes: number}[], scoped: {file: string, bytes: number}[]}} agentsMd
 * @property {{id: string, bytes: number, zeusInstructions: number, shellToolDisabled: boolean}[]} agents
 * @property {{id: string, references: string[]}[]} skills
 * @property {{servers: string[]}} mcp
 * @property {import('../ir/types.mjs').VocabHit[]} rewrites
 * @property {import('../ir/types.mjs').VocabHit[]} mentions
 */

/**
 * @param {string} text
 * @returns {number}
 */
function bytes(text) {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * The shared half of the instruction set: everything that is not agent-scoped.
 *
 * @param {{file: string, title: string, body: string}[]} instructions
 * @returns {{file: string, title: string, body: string}[]}
 */
export function sharedInstructions(instructions) {
  return instructions.filter((instruction) => !instruction.file.startsWith(AGENT_SCOPED_PREFIX));
}

/**
 * @param {{file: string, title: string, body: string}[]} instructions
 * @returns {{file: string, title: string, body: string}[]}
 */
export function scopedInstructions(instructions) {
  return instructions.filter((instruction) => instruction.file.startsWith(AGENT_SCOPED_PREFIX));
}

/**
 * `AGENTS.md`: only the shared instruction bodies, one `##` block per file, in
 * the alphabetical order the reader already produced. No intro text, no
 * frontmatter — the host reads it as plain markdown.
 *
 * @param {{file: string, title: string, body: string}[]} instructions already filtered to shared
 * @returns {string}
 */
export function renderAgentsMd(instructions) {
  return instructions
    .map((instruction) => `## ${instructionId(instruction.file)}\n\n${instruction.body.trimEnd()}\n`)
    .join('\n');
}

/**
 * The Zeus-only instruction files, appended to Zeus's `developer_instructions`
 * with a heading each. No other agent receives them.
 *
 * @param {{file: string, title: string, body: string}[]} instructions already filtered to the scoped set
 * @returns {string}
 */
export function renderZeusInstructions(instructions) {
  if (instructions.length === 0) return '';
  const blocks = instructions.map(
    (instruction) => `## ${instructionId(instruction.file)}\n\n${instruction.body.trimEnd()}\n`,
  );
  return [
    '---',
    '',
    '# Zeus-only instructions',
    '',
    'The files below are scoped to Zeus in the source pack (`zeus-*`). They are',
    'deliberately absent from `AGENTS.md`, which is shared by every agent.',
    '',
    ...blocks,
  ].join('\n');
}

/**
 * Body as it lands in `developer_instructions`: the source body without the
 * blank line the frontmatter fence left behind, trailing newline normalised.
 *
 * @param {string} body
 * @returns {string}
 */
function trimLeadingBlank(body) {
  return body.startsWith('\n') ? body.slice(1) : body;
}

/**
 * Build the whole Codex tree in memory.
 *
 * @param {import('../ir/build.mjs').IrBundle} bundle
 * @param {{guard: {core: string, adapter: string}}} options guard asset contents
 * @returns {{files: Map<string, string>, report: CodexReport, reportText: string, warnings: string[]}}
 */
export function buildCodex(bundle, options) {
  const guard = options && options.guard;
  if (!guard || typeof guard.core !== 'string' || typeof guard.adapter !== 'string') {
    throw new Error('buildCodex requires { guard: { core, adapter } }: the hook assets are passed in, never read here');
  }

  /** @type {Map<string, string>} */
  const files = new Map();
  const zeus = scopedInstructions(bundle.instructions);
  const shared = sharedInstructions(bundle.instructions);

  /** @type {CodexReport} */
  const report = {
    sourceDir: bundle.sourceDir,
    agentsMd: {
      bytes: 0,
      maxBytes: CODEX_AGENTS_MD_MAX_BYTES,
      overLimit: false,
      shared: shared.map((instruction) => ({ file: instruction.file, bytes: bytes(instruction.body) })),
      scoped: zeus.map((instruction) => ({ file: instruction.file, bytes: bytes(instruction.body) })),
    },
    agents: [],
    skills: [],
    mcp: { servers: [] },
    rewrites: [],
    mentions: [],
  };

  for (const { id, ir } of bundle.agents) {
    const relPath = `${CODEX_AGENT_DIR}/${id}.toml`;
    const { text, rewrites, mentions } = rewriteBody(ir.body, ir.bodyStartLine, relPath);

    let body = trimLeadingBlank(text);
    if (!body.endsWith('\n')) body = `${body}\n`;
    const appended = id === 'zeus' ? renderZeusInstructions(zeus) : '';
    if (appended !== '') body = `${body}\n${appended}`;

    const content = toToml({
      name: ir.name,
      description: ir.description,
      developer_instructions: body,
      // C-3: a capability restriction, declared only when the source granted no
      // shell. It never encodes a per-agent rule matrix — that has no host field
      // here — and its per-agent application is not observed, so `PORTABILITY.md`
      // reports it as `allowlist-only`.
      ...(ir.capabilities.execShell === false ? { features: { shell_tool: false } } : {}),
    });
    files.set(relPath, content);

    report.agents.push({
      id,
      bytes: bytes(content),
      zeusInstructions: appended === '' ? 0 : zeus.length,
      shellToolDisabled: ir.capabilities.execShell === false,
    });
    report.rewrites.push(...rewrites);
    report.mentions.push(...mentions);
  }

  const agentsMd = renderAgentsMd(shared);
  report.agentsMd.bytes = bytes(agentsMd);
  report.agentsMd.overLimit = report.agentsMd.bytes > CODEX_AGENTS_MD_MAX_BYTES;

  // C-2: the host truncates the `AGENTS.md` chain at `project_doc_max_bytes` and
  // does not document that it warns about it. A truncated instruction chain is a
  // silent loss of rules, so the build fails with the real size instead of
  // emitting a file the host will cut.
  if (report.agentsMd.overLimit) {
    throw new Error(
      `${CODEX_AGENTS_MD} is ${report.agentsMd.bytes} bytes, over the ${CODEX_AGENTS_MD_MAX_BYTES}-byte ` +
        'project_doc_max_bytes ceiling; Codex truncates the excess and does not document a warning, ' +
        'so the build fails instead of emitting a truncated instruction chain',
    );
  }

  files.set(CODEX_AGENTS_MD, agentsMd);

  for (const { ir: skill, raw, files: refFiles } of bundle.skills) {
    files.set(`${CODEX_SKILL_DIR}/${skill.id}/SKILL.md`, raw);
    for (const ref of refFiles) {
      files.set(`${CODEX_SKILL_DIR}/${skill.id}/${ref.relPath}`, ref.content);
    }
    report.skills.push({ id: skill.id, references: skill.references });
  }

  files.set(CODEX_HOOKS_PATH, renderCodexHooks());
  files.set(CODEX_HOOK_PATH, guard.adapter.endsWith('\n') ? guard.adapter : `${guard.adapter}\n`);
  files.set('.codex/hooks/pantheon-guard.mjs', guard.core.endsWith('\n') ? guard.core : `${guard.core}\n`);

  // A config file pointing at a venv this bundle cannot create would be a stub
  // pretending to work: without the servers, the MCP half is simply absent.
  if (bundle.mcp.servers.length > 0) {
    files.set(CODEX_CONFIG_PATH, renderCodexConfig());
    for (const server of bundle.mcp.servers) {
      files.set(`${MCP_BUNDLE_DIR}/servers/${server.file}`, server.content);
      report.mcp.servers.push(server.name);
    }
    for (const support of bundle.mcp.support) {
      files.set(`${MCP_BUNDLE_DIR}/servers/${support.file}`, support.content);
    }
    files.set(`${MCP_BUNDLE_DIR}/requirements.txt`, renderMcpRequirements());
    if (bundle.mcp.routing !== null) {
      files.set(`${MCP_HOME_DIR}/routing.yml`, bundle.mcp.routing);
    }
    // `pantheon-resources` lists agents and skills from YAML frontmatter, so the
    // mirror keeps that shape even though the agent definitions themselves are
    // TOML: the resources describe the catalogue, they do not load an agent.
    for (const { id, ir } of bundle.agents) {
      files.set(
        `${MCP_HOME_DIR}/agents/${id}.md`,
        serializeFrontmatter([
          { key: 'name', value: ir.name },
          { key: 'description', value: ir.description },
        ]),
      );
    }
    for (const { ir: skill, raw } of bundle.skills) {
      files.set(`${MCP_HOME_DIR}/skills/${skill.id}/SKILL.md`, raw);
    }
  }

  // The installer is not part of the MCP half: it also resolves
  // `.codex/hooks.json`, which every bundle ships.
  files.set(CODEX_README_PATH, renderCodexReadme());
  for (const [relPath, content] of installerFiles(options.installer)) {
    files.set(relPath, content);
  }

  const reportText = renderCodexReport(report);
  files.set('PORTABILITY.md', reportText);

  /** @type {string[]} */
  const warnings = [];
  if (bundle.mcp.servers.length === 0) {
    warnings.push('warning: source has no src/mcp/ — no config.toml and no Python servers were emitted');
  }

  return { files, report, reportText, warnings };
}
