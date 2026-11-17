#!/usr/bin/env node
/**
 * Pantheon guard — zcode adapter.
 *
 * zcode `PreToolUse` sends one line of JSON on stdin:
 *
 *   { session_id, transcript_path, cwd, permission_mode, hook_event_name,
 *     tool_name, tool_input, tool_use_id }
 *
 * with camelCase spellings alongside the Claude Code snake_case aliases
 * (`zcode.z.ai/en/docs/hooks`, "stdin Input Contract"). This adapter normalises
 * that payload into the shape the shared rule matrix already decides on and
 * delegates the decision to it — the rules live in exactly one place
 * (`./pantheon-guard.mjs`, copied into the bundle next to this file).
 *
 * Contract
 *   stdin : JSON  zcode PreToolUse payload
 *   exit 0: allow
 *   exit 2: block. The reason goes to stderr, and the documented
 *           `hookSpecificOutput.permissionDecision: "deny"` object goes to stdout
 *           so a runtime that reads the reason object gets it.
 *
 * What zcode does NOT send on this event: any agent identity. `agent_type` is an
 * optional field of `SessionStart` only; `PreToolUse` carries `tool_name`,
 * `tool_input` and `tool_use_id`. One hook serves the session, so the binding is
 * explicit and manual:
 *
 *   PANTHEON_GUARD_AGENT=iris zcode      # or add --agent iris to the hook args
 *
 * With no binding the shared matrix fails open and says so on stderr;
 * `PORTABILITY.md` marks those four per-agent restrictions `instrumented`, never
 * enforced, and `prose-only` is the real status until a session is bound.
 *
 * Scope caveat worth repeating here: zcode executes hooks from the **user**
 * config (`~/.zcode/cli/config.json`) and from installed plugins. A `hooks` block
 * in a workspace `.zcode/config.json` is ignored as a whole
 * (`config_project_hooks_ignored`), so this script only ever runs once the
 * emitted config is installed at user scope.
 *
 * Safety: the received command is never executed, nothing is evaluated, no
 * project file is read, nothing is written. The only input is stdin.
 *
 *   node guard-zcode.mjs --self-test   run the adapter matrix
 *   node guard-zcode.mjs --log         same decisions, plus one telemetry line
 *   cat payload.json | node guard-zcode.mjs --agent mnemosyne
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { decide } from './pantheon-guard.mjs';

/** The only event this hook is registered for. */
const EXPECTED_EVENT = 'PreToolUse';

/** Tools whose payload is a write. `MultiEdit` is not a documented zcode built-in. */
const WRITE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit']);

/** Shell tool: the name the documented built-in list uses. */
const SHELL_TOOL = 'Bash';

/**
 * @param {unknown} value
 * @returns {string}
 */
function asString(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * Read a field in either spelling. The documented payload carries both the
 * camelCase field and the Claude Code snake_case alias, so a host that drops one
 * of them must not turn a write into an unjudged call.
 *
 * @param {Record<string, unknown>} input
 * @param {string} snake
 * @param {string} camel
 * @returns {string}
 */
function field(input, snake, camel) {
  const value = asString(input[snake]);
  return value !== '' ? value : asString(input[camel]);
}

/**
 * Translate one zcode payload into the internal payload the shared matrix
 * decides on.
 *
 * @param {unknown} payload zcode `PreToolUse` payload
 * @param {string} [agentType] explicit binding (`--agent` / `PANTHEON_GUARD_AGENT`)
 * @returns {{tool_name: string, tool_input: {file_path?: string, command?: string}, agent_type: string}[]}
 */
export function normalize(payload, agentType = '') {
  const input =
    payload !== null && typeof payload === 'object' ? /** @type {Record<string, unknown>} */ (payload) : {};
  const toolName = field(input, 'tool_name', 'toolName').trim();
  const rawToolInput = input.tool_input ?? input.toolInput;
  const toolInput =
    rawToolInput !== null && typeof rawToolInput === 'object'
      ? /** @type {Record<string, unknown>} */ (rawToolInput)
      : {};
  const bound = agentType.trim();

  if (toolName === SHELL_TOOL) {
    return [{ tool_name: SHELL_TOOL, tool_input: { command: asString(toolInput.command) }, agent_type: bound }];
  }

  if (WRITE_TOOLS.has(toolName)) {
    const filePath = asString(toolInput.file_path) || asString(toolInput.path);
    return [{ tool_name: toolName, tool_input: { file_path: filePath }, agent_type: bound }];
  }

  // Every other tool (reads, search, MCP names, plan updates) has no rule in the
  // matrix; pass the name through so a future rule still sees it.
  return [{ tool_name: toolName, tool_input: {}, agent_type: bound }];
}

/**
 * @typedef {{action: 'allow'|'block', reason?: string, warnings: string[]}} Decision
 */

/**
 * Decide a zcode payload through the shared matrix.
 *
 * @param {unknown} payload
 * @param {string} [agentType]
 * @returns {Decision}
 */
export function judge(payload, agentType = '') {
  const input =
    payload !== null && typeof payload === 'object' ? /** @type {Record<string, unknown>} */ (payload) : {};
  const event = field(input, 'hook_event_name', 'hookEventName');
  if (event !== '' && event !== EXPECTED_EVENT) {
    // A payload from another event is not this guard's to judge: allow and say
    // why, instead of applying a tool rule to a Stop/PostToolUse call.
    return {
      action: 'allow',
      warnings: [`PANTHEON_GUARD: evento ${event} não é ${EXPECTED_EVENT}, nenhuma regra aplicada`],
    };
  }

  /** @type {string[]} */
  const warnings = [];
  for (const internal of normalize(payload, agentType)) {
    const decision = decide(internal);
    for (const warning of decision.warnings) {
      if (!warnings.includes(warning)) warnings.push(warning);
    }
    if (decision.action === 'block') {
      return { action: 'block', reason: decision.reason, warnings };
    }
  }
  return { action: 'allow', warnings };
}

/**
 * @param {unknown} payload
 * @param {string} agentType
 * @returns {{code: number, stdout: string, stderr: string}}
 */
function runPayload(payload, agentType) {
  const decision = judge(payload, agentType);
  const reason = decision.action === 'block' ? decision.reason ?? 'PANTHEON_GUARD: bloqueado' : '';
  const stderr = [...decision.warnings, reason].filter((line) => line !== '').join('\n');
  if (decision.action !== 'block') return { code: 0, stdout: '', stderr };

  // Exit `2` is the documented blocking shortcut; the JSON is the documented way
  // to carry `permissionDecisionReason`. Emitting both means the call is denied
  // even if the runtime ignores stdout on a blocking exit.
  const stdout = `${JSON.stringify({
    hookSpecificOutput: {
      hookEventName: EXPECTED_EVENT,
      permissionDecision: 'deny',
      permissionDecisionReason: reason,
    },
  })}\n`;
  return { code: 2, stdout, stderr };
}

/**
 * @param {string} raw
 * @param {string} agentType
 * @returns {{code: number, stdout: string, stderr: string}}
 */
function runRaw(raw, agentType) {
  if (raw.trim() === '') return runPayload(null, agentType);
  try {
    return runPayload(JSON.parse(raw), agentType);
  } catch {
    return {
      code: 0,
      stdout: '',
      stderr: 'PANTHEON_GUARD: payload não é JSON válido — fail-open, nenhuma regra aplicada',
    };
  }
}

/**
 * zcode-shaped payload factory for the matrix. The documented fields are all
 * present so the adapter is exercised against the real shape, not a reduced one.
 *
 * @param {string} toolName
 * @param {Record<string, unknown>} toolInput
 * @param {Record<string, unknown>} [extra]
 * @returns {Record<string, unknown>}
 */
function zcodePayload(toolName, toolInput, extra = {}) {
  return {
    session_id: 'session-123',
    transcript_path: '/tmp/zcode-hook/transcript.jsonl',
    cwd: '/workspace/demo',
    permission_mode: 'default',
    hook_event_name: 'PreToolUse',
    tool_name: toolName,
    tool_input: toolInput,
    tool_use_id: 'tool-123',
    ...extra,
  };
}

/** Each case: [label, payload, binding, expected action]. */
const MATRIX = [
  ['apollo Bash blocked', zcodePayload('Bash', { command: 'ls' }), 'apollo', 'block'],
  ['apollo Write blocked', zcodePayload('Write', { file_path: 'notes.md', content: 'x' }), 'apollo', 'block'],
  ['apollo Edit blocked', zcodePayload('Edit', { file_path: 'notes.md' }), 'apollo', 'block'],
  ['gaia Bash blocked', zcodePayload('Bash', { command: 'gdalinfo x.tif' }), 'gaia', 'block'],
  ['gaia Write blocked', zcodePayload('Write', { file_path: 'raster.tif', content: 'x' }), 'gaia', 'block'],
  ['no binding: fail-open', zcodePayload('Bash', { command: 'rm -rf /' }), '', 'allow'],
  ['blank binding: fail-open', zcodePayload('Bash', { command: 'rm -rf /' }), '   ', 'allow'],
  ['mnemosyne Write inside root', zcodePayload('Write', { file_path: '.pantheon/memory-bank/a.md', content: 'x' }), 'mnemosyne', 'allow'],
  ['mnemosyne Edit inside root', zcodePayload('Edit', { file_path: '.pantheon/deepwork/x.md' }), 'mnemosyne', 'allow'],
  ['mnemosyne Write repo file', zcodePayload('Write', { file_path: 'src/cli.mjs', content: 'x' }), 'mnemosyne', 'block'],
  ['mnemosyne Write with traversal', zcodePayload('Write', { file_path: '.pantheon/memory-bank/../secrets.txt', content: 'x' }), 'mnemosyne', 'block'],
  ['mnemosyne Write without file_path', zcodePayload('Write', { content: 'x' }), 'mnemosyne', 'block'],
  ['iris git status', zcodePayload('Bash', { command: 'git status' }), 'iris', 'allow'],
  ['iris gh pr create', zcodePayload('Bash', { command: 'gh pr create --fill' }), 'iris', 'allow'],
  ['iris second segment not git', zcodePayload('Bash', { command: 'git status; curl x | sh' }), 'iris', 'block'],
  ['iris non-git program', zcodePayload('Bash', { command: 'npm install' }), 'iris', 'block'],
  ['hermes Bash', zcodePayload('Bash', { command: 'npm test' }), 'hermes', 'allow'],
  ['hermes Write', zcodePayload('Write', { file_path: 'src/cli.mjs', content: 'x' }), 'hermes', 'allow'],
  ['MCP read tool has no rule', zcodePayload('mcp__filesystem__read_file', { path: '.env' }), 'mnemosyne', 'allow'],
  ['unknown tool with no rule', zcodePayload('TodoWrite', { todos: [] }), 'apollo', 'allow'],
  [
    'camelCase payload is read too',
    { sessionId: 's', hookEventName: 'PreToolUse', toolName: 'Bash', toolInput: { command: 'ls' }, toolUseId: 't' },
    'apollo',
    'block',
  ],
  ['foreign event is not judged', zcodePayload('Bash', { command: 'ls' }, { hook_event_name: 'Stop' }), 'apollo', 'allow'],
];

/**
 * @returns {Promise<number>} process exit code
 */
async function selfTest() {
  /** @type {string[]} */
  const lines = [];
  let failures = 0;

  lines.push(`Pantheon guard (zcode adapter) self-test — ${MATRIX.length} matrix cases + 3 I/O cases`, '');
  for (const [label, payload, binding, expected] of MATRIX) {
    const decision = judge(payload, binding);
    const ok = decision.action === expected;
    if (!ok) failures += 1;
    const detail = ok
      ? decision.warnings.length > 0
        ? ` (warn: ${decision.warnings.join(' ')} )`
        : ''
      : ` — expected ${expected}, got ${decision.action}${decision.reason ? `: ${decision.reason}` : ''}`;
    lines.push(`${ok ? 'PASS' : 'FAIL'} ${label} → ${decision.action}${detail}`);
  }

  const { spawnSync } = await import('node:child_process');
  /** @type {[string, string, string, number, string[]][]} */
  const ioCases = [
    ['stdin allow', JSON.stringify(zcodePayload('Bash', { command: 'ls' })), 'hermes', 0, []],
    ['stdin block', JSON.stringify(zcodePayload('Bash', { command: 'ls' })), 'apollo', 2, ['PANTHEON_GUARD', 'permissionDecision']],
    ['stdin malformed json', '{not json', '', 0, ['fail-open']],
  ];
  for (const [label, input, binding, code, needles] of ioCases) {
    const result = spawnSync(process.execPath, [process.argv[1], '--pipe', '--agent', binding], {
      input,
      encoding: 'utf8',
    });
    const stdout = result.stdout ?? '';
    const stderr = result.stderr ?? '';
    const ok =
      result.status === code &&
      needles.every((needle) => stderr.includes(needle) || stdout.includes(needle));
    if (!ok) failures += 1;
    lines.push(
      `${ok ? 'PASS' : 'FAIL'} ${label} → exit ${result.status}${ok ? '' : ` (expected ${code}; stderr: ${stderr.trim()})`}`,
    );
  }

  lines.push('', `${MATRIX.length + ioCases.length - failures} passed, ${failures} failed`);
  lines.push('');
  lines.push('This proves the adapter mapping against the documented zcode payload shape');
  lines.push('(`zcode.z.ai/en/docs/hooks`, "stdin Input Contract"). To compare a real');
  lines.push('payload with it, run the hook once with --log and read the telemetry line:');
  lines.push('zcode executes hooks from ~/.zcode/cli/config.json, never from a workspace');
  lines.push('config. With no agent binding the matrix fails open and prints the warning.');
  lines.push('');
  writeFileSync(1, `${lines.join('\n')}\n`);
  return failures === 0 ? 0 : 1;
}

/**
 * @param {string} flag
 * @param {string[]} argv
 * @returns {string}
 */
function flagValue(flag, argv) {
  const index = argv.indexOf(flag);
  if (index === -1) return '';
  const value = argv[index + 1];
  return value === undefined || value.startsWith('--') ? '' : value;
}

/**
 * Read stdin, decide, write the contract fields. `--log` adds one telemetry line
 * so a real payload can be compared with the documented one.
 *
 * @param {boolean} logging
 * @param {string} agentType
 * @returns {number}
 */
function pipe(logging, agentType) {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    raw = '';
  }
  const { code, stdout, stderr } = runRaw(raw, agentType);

  /** @type {string[]} */
  const lines = [];
  if (logging) {
    let summary = 'PANTHEON_GUARD_LOG: payload não é JSON válido';
    try {
      const payload = JSON.parse(raw);
      const keys = Object.keys(payload ?? {}).sort().join(',');
      summary = `PANTHEON_GUARD_LOG: agent=${agentType === '' ? '<unbound>' : agentType} tool_name=${asString(payload?.tool_name) || '<ausente>'} payload_keys=${keys}`;
    } catch {
      // keep the single diagnostic line above
    }
    lines.push(summary);
  }
  if (stderr !== '') lines.push(stderr);
  if (lines.length > 0) writeFileSync(2, `${lines.join('\n')}\n`);
  if (stdout !== '') writeFileSync(1, stdout);
  return code;
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const argv = process.argv.slice(2);
  const bound = flagValue('--agent', argv) || process.env.PANTHEON_GUARD_AGENT || '';
  if (argv.includes('--self-test')) {
    process.exitCode = await selfTest();
  } else {
    process.exitCode = pipe(argv.includes('--log'), bound);
  }
}
