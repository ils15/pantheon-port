/**
 * Cline emitter: IR bundle → `.clinerules/`, workflows, skills, PORTABILITY.md.
 *
 * Architectural rule of this module: it consumes **only** the IR bundle it is
 * handed. It must not import from `src/parse/` and must not read `.sources/`
 * itself — `tests/cline.test.mjs` fails the build if that changes, transitively
 * through anything this file imports.
 *
 * Cline is a single agent: rules are injected into every request, there are no
 * subagent definitions, no tool allowlist and no per-agent model routing. Those
 * three absences are what `PORTABILITY.md` grades.
 *
 * @module emit/cline
 */

import {
  CHARS_PER_TOKEN_ESTIMATE,
  CLINE_CONTEXT_WARN_CHARS,
  CLINE_RULE_DIR,
  CLINE_RULE_PREPEND,
  CLINE_SKILL_DIR,
  CLINE_WORKFLOW_DIR,
} from '../vocab/tables.mjs';
import { rewriteBody } from './rewrite.mjs';
import { estimateTokens, renderClineReport } from './cline-report.mjs';

/**
 * @typedef {Object} ClineAgentEntry
 * @property {string} id
 * @property {string} name
 * @property {string} sourceMode
 * @property {number} chars
 * @property {number} tokens
 * @property {import('../ir/types.mjs').VocabHit[]} rewrites
 * @property {import('../ir/types.mjs').VocabHit[]} mentions
 */

/**
 * @typedef {Object} ClineReport
 * @property {string} sourceDir
 * @property {ClineAgentEntry[]} agents
 * @property {{id: string, agent: string, chars: number, tokens: number, rewrites: import('../ir/types.mjs').VocabHit[], mentions: import('../ir/types.mjs').VocabHit[]}[]} workflows
 * @property {{id: string, references: string[]}[]} skills
 * @property {{rulesChars: number, rulesTokens: number, workflowsChars: number, workflowsTokens: number, overLimit: boolean, heaviest: {id: string, chars: number}[]}} context
 */

/**
 * Body as it lands in a rule file: the source body minus the leading blank line
 * the frontmatter fence left behind.
 *
 * @param {string} body
 * @returns {string}
 */
function trimLeadingBlank(body) {
  return body.startsWith('\n') ? body.slice(1) : body;
}

/**
 * @param {string} text
 * @returns {string}
 */
function ensureTrailingNewline(text) {
  return text.endsWith('\n') ? text : `${text}\n`;
}

/**
 * A rule file: the prepend line, the agent identity the target has no slot for,
 * then the body byte-preserved apart from the shared rewrite table.
 *
 * @param {import('../ir/types.mjs').AgentIR} agent
 * @param {string} body rewritten body
 * @returns {string}
 */
function renderRule(agent, body) {
  const head = [CLINE_RULE_PREPEND, '', `# ${agent.name}`];
  if (agent.description !== '') head.push('', agent.description);
  return ensureTrailingNewline(`${head.join('\n')}\n\n${trimLeadingBlank(body)}`);
}

/**
 * A workflow file: no frontmatter, invocation name from the file name, the
 * command description as a lead quote, then the body.
 *
 * @param {import('../ir/types.mjs').CommandIR} command
 * @param {string} body rewritten body
 * @returns {string}
 */
function renderWorkflow(command, body) {
  const lead = command.description === '' ? '' : `> ${command.description}\n\n`;
  return ensureTrailingNewline(`${lead}${trimLeadingBlank(body)}`);
}

/**
 * Build the whole Cline tree in memory.
 *
 * @param {import('../ir/build.mjs').IrBundle} bundle
 * @returns {{files: Map<string, string>, report: ClineReport, reportText: string, warnings: string[]}}
 */
export function buildCline(bundle) {
  /** @type {Map<string, string>} */
  const files = new Map();

  /** @type {ClineReport} */
  const report = {
    sourceDir: bundle.sourceDir,
    agents: [],
    workflows: [],
    skills: [],
    context: {
      rulesChars: 0,
      rulesTokens: 0,
      workflowsChars: 0,
      workflowsTokens: 0,
      overLimit: false,
      heaviest: [],
    },
  };

  for (const { id, ir, sourceMode } of bundle.agents) {
    const relPath = `${CLINE_RULE_DIR}/${id}.md`;
    const { text, rewrites, mentions } = rewriteBody(ir.body, ir.bodyStartLine, relPath);
    const content = renderRule(ir, text);
    files.set(relPath, content);

    const chars = content.length;
    report.agents.push({
      id,
      name: ir.name,
      sourceMode,
      chars,
      tokens: estimateTokens(chars),
      rewrites,
      mentions,
    });
    report.context.rulesChars += chars;
  }

  for (const { ir: command } of bundle.commands) {
    const relPath = `${CLINE_WORKFLOW_DIR}/${command.id}.md`;
    const { text, rewrites, mentions } = rewriteBody(command.body, command.bodyStartLine, relPath);
    const content = renderWorkflow(command, text);
    files.set(relPath, content);

    const chars = content.length;
    report.workflows.push({
      id: command.id,
      agent: command.agent,
      chars,
      tokens: estimateTokens(chars),
      rewrites,
      mentions,
    });
    report.context.workflowsChars += chars;
  }

  for (const { ir: skill, raw, files: refFiles } of bundle.skills) {
    files.set(`${CLINE_SKILL_DIR}/${skill.id}/SKILL.md`, raw);
    for (const ref of refFiles) {
      files.set(`${CLINE_SKILL_DIR}/${skill.id}/${ref.relPath}`, ref.content);
    }
    report.skills.push({ id: skill.id, references: skill.references });
  }

  report.context.rulesTokens = estimateTokens(report.context.rulesChars);
  report.context.workflowsTokens = estimateTokens(report.context.workflowsChars);
  report.context.overLimit = report.context.rulesChars > CLINE_CONTEXT_WARN_CHARS;
  report.context.heaviest = [...report.agents]
    .sort((left, right) => right.chars - left.chars || left.id.localeCompare(right.id))
    .slice(0, 3)
    .map((agent) => ({ id: agent.id, chars: agent.chars }));

  const reportText = renderClineReport(report);
  files.set('PORTABILITY.md', reportText);

  /** @type {string[]} */
  const warnings = [];
  if (report.context.overLimit) {
    warnings.push(
      `warning: ${CLINE_RULE_DIR}/ is ${report.context.rulesChars} chars (~${report.context.rulesTokens} tokens at ${CHARS_PER_TOKEN_ESTIMATE} chars/token), over the ${CLINE_CONTEXT_WARN_CHARS}-char budget; Cline injects every rule into every request — use --agents a,b,c to emit a subset`,
    );
  }

  return { files, report, reportText, warnings };
}
