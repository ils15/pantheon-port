/**
 * Antigravity emitter: IR bundle → `AGENTS.md`, `.agents/rules/agent-*.md`,
 * `.agents/agents/<id>.md`, `.agents/skills/`, `.agents/mcp_config.json`,
 * `.agents/hooks.json` + hooks, `install/setup.mjs` (+ its two wrappers),
 * `antigravity/README.md` and `PORTABILITY.md`.
 *
 * Architectural rule of this module: it consumes **only** the IR bundle it is
 * handed plus the two guard assets the caller passes in. It must not import from
 * `src/parse/`, must not import `node:fs` and must not read `.sources/` itself —
 * `tests/antigravity.test.mjs` fails the build if that changes, transitively
 * through anything this file imports.
 *
 * Antigravity shape, as documented by the host:
 *   - `AGENTS.md` (and `GEMINI.md`) at the workspace root and in parents up to
 *     the repository root carry **no** frontmatter; the whole file is
 *     `always_on` (`antigravity.google/docs/rules`).
 *   - `.agents/rules/*.md` require YAML frontmatter with a `trigger` of exactly
 *     `always_on`, `model_decision`, `glob` or `manual`; `description` is
 *     mandatory for `model_decision`. A missing frontmatter or an unrecognised
 *     trigger (camelCase `alwaysOn` included) is **silently discarded** — which
 *     is why the rule layer validates instead of trusting.
 *   - a custom agent is `.agents/agents/<name>.md` with YAML frontmatter and the
 *     body as system prompt (`antigravity.google/docs/subagents`). Its `tools[]`,
 *     `commandExecutionPolicy`, `mainAgent` and `subagent` are the per-specialist
 *     declaration this port emits. The contract is documented; its application in
 *     the app 2.32.2 is not observed until F2, so the layer is
 *     `declared-unverified`, never claimed as enforced.
 *   - skills are `.agents/skills/<name>/SKILL.md`; skills, rules and agents are
 *     scanned one level deep (`antigravity.google/docs/customization-discovery`).
 *   - MCP servers come from the workspace `.agents/mcp_config.json` — a documented
 *     source, “Available on: Antigravity App, Antigravity CLI”. The global file
 *     (`~/.gemini/config/mcp_config.json`) is the fallback scope that
 *     `--install-mcp` merges into. Hooks live in `.agents/hooks.json`; the hook
 *     contract is real: the docs define `decision: deny` on stdout.
 *   - two independent ceilings exist for the rules layer: 24,000 bytes per file
 *     (truncated by the host) and a 20,000-token aggregate for `always_on`
 *     content (largest files demoted to pointers).
 *
 * @module emit/antigravity
 */

import { orphanInstructions, scopedInstructions, sharedInstructions } from '../ir/instruction-scope.mjs';
import {
  ANTIGRAVITY_AGENTS_MD,
  ANTIGRAVITY_AGENT_DIR,
  ANTIGRAVITY_ALWAYS_ON_TOKEN_BUDGET,
  ANTIGRAVITY_CORE_PATH,
  ANTIGRAVITY_HOOK_MATCHER,
  ANTIGRAVITY_HOOK_PATH,
  ANTIGRAVITY_HOOKS_PATH,
  ANTIGRAVITY_MCP_CONFIG_PATH,
  ANTIGRAVITY_MODEL_DECISION,
  ANTIGRAVITY_README_PATH,
  ANTIGRAVITY_RULE_DIR,
  ANTIGRAVITY_RULE_MAX_BYTES,
  ANTIGRAVITY_RULE_PREFIX,
  ANTIGRAVITY_RULE_TRIGGERS,
  ANTIGRAVITY_SKILL_DIR,
  MCP_BUNDLE_DIR,
  MCP_HOME_DIR,
} from '../vocab/tables.mjs';
import { agentRolesFor, buildToolList, declaredMcpServers, executionPolicyFor, renderAntigravityAgent, skillPathsFor } from './antigravity-agents.mjs';
import {
  renderAntigravityHooks,
  renderAntigravityMcpConfig,
  renderAntigravityReadme,
} from './antigravity-config.mjs';
import { installerFiles } from './installer-wrap.mjs';
import { estimateTokens } from './context-cost.mjs';
import { serializeFrontmatter } from './frontmatter-writer.mjs';
import { instructionId } from './instruction-id.mjs';
import { renderMcpRequirements } from './mcp-render.mjs';
import { rewriteBody } from './rewrite.mjs';
import { renderAntigravityReport } from './antigravity-report.mjs';

/**
 * @typedef {Object} AntigravityRuleReport
 * @property {string} label        agent id, or `zeus-<slug>` for a scoped instruction
 * @property {string} relPath
 * @property {number} bytes
 * @property {number} headroomBytes
 * @property {string} description
 * @property {boolean} scoped
 */

/**
 * @typedef {Object} AntigravityAgentReport
 * @property {string} id
 * @property {string} relPath
 * @property {number} bytes
 * @property {string} policy
 * @property {string[]} tools
 * @property {string[]} skills
 * @property {string[]} droppedSkills
 * @property {boolean} mainAgent
 * @property {boolean} subagent
 */

/**
 * @typedef {Object} AntigravityReport
 * @property {string} sourceDir
 * @property {{relPath: string, chars: number, bytes: number, tokens: number, maxBytes: number, headroomBytes: number, shared: {file: string, chars: number}[]}} agentsMd
 * @property {AntigravityRuleReport[]} rules
 * @property {AntigravityAgentReport[]} agents
 * @property {{id: string, references: string[]}[]} skills
 * @property {{servers: string[], configPath: string, hooksPath: string, hookPath: string, corePath: string, matcher: string}} mcp
 * @property {{relPath: string, bytes: number, maxBytes: number, headroomBytes: number, alwaysOnTokens: number, tokenBudget: number, tokenHeadroom: number, largestBytes: number}} layer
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
 * Validate a rule's frontmatter against the host contract before anything is
 * written.
 *
 * This is the single point where the four legal trigger values are decided. A
 * value the host does not recognise is not a degraded rule — it is a rule the
 * host drops without a message, so it is a build failure here.
 *
 * @param {{trigger: string, description?: string, globs?: string}} rule
 * @param {string} label used in the error message
 * @returns {true}
 */
export function validateRuleFrontmatter(rule, label) {
  if (!ANTIGRAVITY_RULE_TRIGGERS.includes(rule.trigger)) {
    throw new Error(
      `${label}: trigger ${JSON.stringify(rule.trigger)} is not one of ${ANTIGRAVITY_RULE_TRIGGERS.join(', ')}; Antigravity discards a rule with an unrecognised trigger without a warning, so the build fails instead`,
    );
  }
  if (rule.description !== undefined && typeof rule.description !== 'string') {
    throw new Error(`${label}: description must be a string, got ${typeof rule.description}`);
  }
  if (rule.trigger === ANTIGRAVITY_MODEL_DECISION && (rule.description === undefined || rule.description.trim() === '')) {
    throw new Error(
      `${label}: \`description\` is required for \`trigger: ${ANTIGRAVITY_MODEL_DECISION}\`; Antigravity discards the rule without one, so the build fails instead of emitting a dead file`,
    );
  }
  if (rule.trigger === 'glob' && (rule.globs === undefined || rule.globs.trim() === '')) {
    throw new Error(`${label}: \`globs\` is required for \`trigger: glob\``);
  }
  return true;
}

/**
 * Refuse to emit a rules-layer file the host would truncate.
 *
 * Truncating an agent prompt silently is worse than failing: the bundle would
 * look complete while the last part of the role never reaches the model. The
 * limit applies to rule files and `AGENTS.md`, not to `.agents/agents/` files —
 * the docs state the ceiling for rules, so it is not claimed here.
 *
 * @param {string} relPath emitted path, used as the message's "file" field
 * @param {string} content
 * @param {string} [label] what the file is (agent id / `AGENTS.md`)
 * @returns {number} byte length
 */
export function assertFileFits(relPath, content, label = relPath) {
  const size = bytes(content);
  if (size > ANTIGRAVITY_RULE_MAX_BYTES) {
    const prefix = label === relPath ? '' : `${label}: `;
    throw new Error(
      `${prefix}${relPath} is ${size} bytes, over the ${ANTIGRAVITY_RULE_MAX_BYTES}-byte Antigravity per-file limit; the host truncates such a file silently, so the build fails instead of emitting a cut prompt`,
    );
  }
  return size;
}

/**
 * One rule file: frontmatter (`trigger`, `description`) then the body.
 *
 * The description is serialised through the shared writer, which quotes and
 * escapes with JSON string syntax — a description containing a line break can
 * therefore never break the YAML block, and it stays a single logical line in
 * the prompt index.
 *
 * @param {{label: string, description: string, body: string, trigger?: string}} rule
 * @returns {string}
 */
export function renderRuleFile(rule) {
  const trigger = rule.trigger === undefined ? ANTIGRAVITY_MODEL_DECISION : rule.trigger;
  validateRuleFrontmatter({ trigger, description: rule.description }, rule.label);

  const frontmatter = serializeFrontmatter([
    { key: 'trigger', value: trigger },
    { key: 'description', value: rule.description },
  ]);
  // Defense in depth: a raw newline inside the fenced block would produce YAML
  // the host may reject, and the writer is the only place that escapes.
  const fenced = frontmatter.slice(0, -1).split('\n');
  if (fenced.length !== 4) {
    throw new Error(`${rule.label}: description must serialise to a single line (got ${fenced.length - 2} lines)`);
  }

  const body = rule.body.replace(/^\n+/, '').trimEnd();
  return `${frontmatter}\n${body}\n`;
}

/**
 * `AGENTS.md`: only the shared instruction bodies, one `##` block per file, in
 * the order the reader produced. No frontmatter — the host reads the whole file
 * as plain markdown and keeps it `always_on`.
 *
 * @param {{file: string, body: string}[]} shared
 * @returns {string}
 */
export function renderAgentsMd(shared) {
  /** @type {string[]} */
  const lines = [];
  for (const instruction of shared) {
    const body = instruction.body.trimEnd();
    lines.push(`## ${instructionId(instruction.file)}`, '');
    if (body !== '') lines.push(body);
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Build the whole Antigravity tree in memory.
 *
 * The five `zeus-*` instruction files are **not** folded into Zeus's custom
 * agent: the two together are past the 24,000-byte limit of a rule file, and the
 * agent body stays the source role. Each one is its own flat `model_decision`
 * rule instead, carrying the description its source frontmatter already
 * declares.
 *
 * @param {import('../ir/build.mjs').IrBundle} bundle
 * @param {{guard: {core: string, adapter: string}, toolTokens?: Readonly<Record<string, readonly string[]>>}} options
 *   guard asset contents; `toolTokens` is a test seam that proves the build path
 *   rejects a name outside the documented vocabulary. The CLI never passes it.
 * @returns {{files: Map<string, string>, report: AntigravityReport, reportText: string, warnings: string[]}}
 */
export function buildAntigravity(bundle, options) {
  const guard = options && options.guard;
  if (!guard || typeof guard.core !== 'string' || typeof guard.adapter !== 'string') {
    throw new Error(
      'buildAntigravity requires { guard: { core, adapter } }: the hook assets are passed in, never read here',
    );
  }
  const toolTokens = options.toolTokens;

  /** @type {Map<string, string>} */
  const files = new Map();

  const shared = sharedInstructions(bundle.instructions);
  const agentIds = bundle.agents.map(({ id }) => id);
  const orphans = orphanInstructions(bundle.instructions, agentIds);
  const scoped = scopedInstructions(bundle.instructions).filter((instruction) => !orphans.includes(instruction));
  const availableSkills = new Set(bundle.skills.map(({ ir }) => ir.id));
  const includeMcp = bundle.mcp.servers.length > 0;

  const agentsMd = renderAgentsMd(shared);
  const agentsMdBytes = assertFileFits(ANTIGRAVITY_AGENTS_MD, agentsMd);

  /** @type {AntigravityReport} */
  const report = {
    sourceDir: bundle.sourceDir,
    agentsMd: {
      relPath: ANTIGRAVITY_AGENTS_MD,
      chars: agentsMd.length,
      bytes: agentsMdBytes,
      tokens: estimateTokens(agentsMd.length),
      maxBytes: ANTIGRAVITY_RULE_MAX_BYTES,
      headroomBytes: ANTIGRAVITY_RULE_MAX_BYTES - agentsMdBytes,
      shared: shared.map((instruction) => ({
        file: instruction.file,
        chars: `## ${instructionId(instruction.file)}\n\n${instruction.body.trimEnd()}\n`.length,
      })),
    },
    rules: [],
    agents: [],
    skills: [],
    mcp: {
      servers: [],
      configPath: ANTIGRAVITY_MCP_CONFIG_PATH,
      hooksPath: ANTIGRAVITY_HOOKS_PATH,
      hookPath: ANTIGRAVITY_HOOK_PATH,
      corePath: ANTIGRAVITY_CORE_PATH,
      matcher: ANTIGRAVITY_HOOK_MATCHER,
    },
    layer: {
      relPath: `${ANTIGRAVITY_RULE_DIR}/`,
      bytes: agentsMdBytes,
      maxBytes: ANTIGRAVITY_RULE_MAX_BYTES,
      headroomBytes: ANTIGRAVITY_RULE_MAX_BYTES - agentsMdBytes,
      alwaysOnTokens: estimateTokens(agentsMd.length),
      tokenBudget: ANTIGRAVITY_ALWAYS_ON_TOKEN_BUDGET,
      tokenHeadroom: ANTIGRAVITY_ALWAYS_ON_TOKEN_BUDGET - estimateTokens(agentsMd.length),
      largestBytes: agentsMdBytes,
    },
    rewrites: [],
    mentions: [],
  };

  files.set(ANTIGRAVITY_AGENTS_MD, agentsMd);

  // 1. Rules layer: one model_decision rule per agent, plus one per agent-scoped instruction.
  for (const { id, ir } of bundle.agents) {
    const relPath = `${ANTIGRAVITY_RULE_DIR}/${ANTIGRAVITY_RULE_PREFIX}${id}.md`;
    const { text, rewrites, mentions } = rewriteBody(ir.body, ir.bodyStartLine, relPath);
    const content = renderRuleFile({ label: `${id} (${relPath})`, description: ir.description, body: text });
    const size = assertFileFits(relPath, content, `agent ${id}`);

    files.set(relPath, content);
    report.rules.push({
      label: id,
      relPath,
      bytes: size,
      headroomBytes: ANTIGRAVITY_RULE_MAX_BYTES - size,
      description: ir.description,
      scoped: false,
    });
    report.rewrites.push(...rewrites);
    report.mentions.push(...mentions);
  }

  // Agent-scoped instructions travel as their own rules, and only when the bundle
  // carries one of their agents: an orphan scoped rule would apply to every session.
  {
    for (const instruction of scoped) {
      const slug = instructionId(instruction.file);
      const relPath = `${ANTIGRAVITY_RULE_DIR}/${ANTIGRAVITY_RULE_PREFIX}${slug}.md`;
      const base = instruction.description !== '' ? instruction.description : instruction.title;
      const receivers = instruction.agents.filter((agent) => agentIds.includes(agent));
      const description = `${base} (for ${receivers.join(', ')})`;
      const content = renderRuleFile({
        label: `${slug} (${relPath})`,
        description,
        body: instruction.body,
      });
      const size = assertFileFits(relPath, content, `agent ${slug}`);

      files.set(relPath, content);
      report.rules.push({
        label: slug,
        relPath,
        bytes: size,
        headroomBytes: ANTIGRAVITY_RULE_MAX_BYTES - size,
        description,
        scoped: true,
        agents: receivers,
      });
    }
  }

  // 2. Custom agents: the declared per-specialist layer. Whether the host
  //    applies `tools[]` is unverified — see `declared-unverified` in the report.
  for (const { id, ir, sourceMode } of bundle.agents) {
    const relPath = `${ANTIGRAVITY_AGENT_DIR}/${id}.md`;
    const { text, rewrites, mentions } = rewriteBody(ir.body, ir.bodyStartLine, relPath);
    const tools = buildToolList(ir.capabilities, id, toolTokens);
    const { paths: skills, dropped } = skillPathsFor(ir.skills, availableSkills);
    // The role flags read the raw source `mode`, not the IR's normalised one:
    // `all` survives here (see `agentRolesFor`), while the IR folds it to
    // `subagent` for the delegation-based targets.
    const roles = agentRolesFor(sourceMode);
    const content = renderAntigravityAgent(ir, text, { tools, skills, roles });

    files.set(relPath, content);
    report.agents.push({
      id,
      relPath,
      bytes: bytes(content),
      policy: executionPolicyFor(ir.capabilities),
      tools,
      skills,
      droppedSkills: dropped,
      mainAgent: roles.mainAgent,
      subagent: roles.subagent,
    });
    report.rewrites.push(...rewrites);
    report.mentions.push(...mentions);
  }

  // 3. Skills: the same layout the host reads, one level deep.
  for (const { ir: skill, raw, files: refFiles } of bundle.skills) {
    files.set(`${ANTIGRAVITY_SKILL_DIR}/${skill.id}/SKILL.md`, raw);
    for (const ref of refFiles) {
      files.set(`${ANTIGRAVITY_SKILL_DIR}/${skill.id}/${ref.relPath}`, ref.content);
    }
    report.skills.push({ id: skill.id, references: skill.references });
  }

  // 4. Hooks and MCP configuration, both rewritten by `install/setup.mjs`.
  files.set(ANTIGRAVITY_HOOKS_PATH, renderAntigravityHooks());
  files.set(ANTIGRAVITY_HOOK_PATH, guard.adapter.endsWith('\n') ? guard.adapter : `${guard.adapter}\n`);
  files.set(ANTIGRAVITY_CORE_PATH, guard.core.endsWith('\n') ? guard.core : `${guard.core}\n`);

  const shippedServers = new Set(bundle.mcp.servers.map((server) => server.name));
  const declaredServers = new Set();
  for (const { ir } of bundle.agents) {
    for (const name of declaredMcpServers(ir.mcp)) {
      if (shippedServers.has(name)) declaredServers.add(name);
    }
  }
  files.set(
    ANTIGRAVITY_MCP_CONFIG_PATH,
    renderAntigravityMcpConfig({ serverNames: [...declaredServers] }),
  );
  files.set(
    ANTIGRAVITY_README_PATH,
    renderAntigravityReadme({
      agentCount: bundle.agents.length,
      ruleCount: [...files.keys()].filter((key) => key.startsWith(`${ANTIGRAVITY_RULE_DIR}/${ANTIGRAVITY_RULE_PREFIX}`)).length,
    }),
  );
  for (const [relPath, content] of installerFiles(options.installer)) {
    files.set(relPath, content);
  }

  // 5. The Python servers the config points at, plus the resources mirror the
  //    `pantheon-resources` server reads (it lists agents and skills from YAML
  //    frontmatter, so the mirror keeps that shape).
  if (includeMcp) {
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

  for (const rule of report.rules) {
    report.layer.bytes += rule.bytes;
    report.layer.largestBytes = Math.max(report.layer.largestBytes, rule.bytes);
  }
  report.layer.headroomBytes = ANTIGRAVITY_RULE_MAX_BYTES - report.layer.largestBytes;

  const reportText = renderAntigravityReport(report);
  files.set('PORTABILITY.md', reportText);

  /** @type {string[]} */
  const warnings = [];
  if (orphans.length > 0) {
    warnings.push(
      `warning: no agent of this bundle receives ${orphans.map((instruction) => instruction.file).join(', ')}, so those instruction files were not emitted anywhere`,
    );
  }
  if (!includeMcp) {
    warnings.push(
      'warning: source has no src/mcp/ — .agents/mcp_config.json carries an empty mcpServers map and no Python servers or venv were emitted',
    );
  }

  return { files, report, reportText, warnings };
}
