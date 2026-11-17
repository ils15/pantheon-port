#!/usr/bin/env node
/**
 * Pantheon guard — Codex adapter.
 *
 * Codex `PreToolUse` sends a different payload from Claude Code: `tool_name` is
 * canonical (`Bash`, `apply_patch`, MCP names) and a file edit carries its paths
 * inside `tool_input.command` as patch text, not as `file_path`. This adapter
 * translates that payload into the shape the shared rule matrix already decides
 * on and delegates the decision to it — the rules live in exactly one place
 * (`./pantheon-guard.mjs`, copied into the bundle next to this file).
 *
 * Contract
 *   stdin : JSON  Codex PreToolUse payload
 *                  { session_id, transcript_path, cwd, hook_event_name, model,
 *                    permission_mode, turn_id, tool_name, tool_use_id, tool_input }
 *   exit 0: allow
 *   exit 2: block (reason on stderr, surfaced back to the model)
 *
 * What Codex does NOT send: any agent identity. There is no `agent_type`, no
 * agent id and no subagent name in the `PreToolUse` payload (documented fields:
 * learn.chatgpt.com/docs/hooks.md, "Common input fields" + "PreToolUse"). Codex
 * registers one hook for the whole session, not one per agent, so the adapter
 * cannot infer who is running. The binding is therefore explicit and manual:
 *
 *   PANTHEON_GUARD_AGENT=iris codex        # or: --agent iris
 *
 * With no binding the shared matrix fails open and says so on stderr, exactly
 * as it does for a missing `agent_type`; `PORTABILITY.md` marks those four
 * per-agent restrictions `instrumented`, never enforced, and `prose-only` is
 * the real status until a session is bound. A binding the user did not ask for
 * would be an invented capability.
 *
 * Safety: the received command is never executed, nothing is evaluated, no
 * project file is read, nothing is written. The only input is stdin.
 *
 *   node guard-codex.mjs --self-test   run the adapter matrix
 *   node guard-codex.mjs --log         same decisions, plus one telemetry line
 *   cat payload.json | node guard-codex.mjs --agent mnemosyne
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { decide } from './pantheon-guard.mjs';

/** Tools whose patch payload is a write. `apply_patch` is Codex's canonical name. */
const PATCH_TOOL = 'apply_patch';

/** Paths inside `apply_patch` input: `*** Add File: x`, `*** Update File: x`, `*** Move to: x`. */
const PATCH_PATH = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;

/**
 * @param {unknown} value
 * @returns {string}
 */
function asString(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * Distinct file paths named by an `apply_patch` body, in patch order.
 *
 * @param {string} patch
 * @returns {string[]}
 */
export function patchPaths(patch) {
  /** @type {string[]} */
  const paths = [];
  for (const match of patch.matchAll(PATCH_PATH)) {
    const candidate = match[1].trim();
    if (candidate !== '' && !paths.includes(candidate)) paths.push(candidate);
  }
  return paths;
}

/**
 * Translate one Codex payload into the internal payloads the shared matrix
 * decides on. One payload in, one or more out: a patch touching several files
 * is judged per file, so a write outside an allowed root cannot hide behind an
 * allowed sibling in the same patch.
 *
 * @param {unknown} payload Codex `PreToolUse` payload
 * @param {string} [agentType] explicit binding (`--agent` / `PANTHEON_GUARD_AGENT`)
 * @returns {{tool_name: string, tool_input: {file_path?: string, command?: string}, agent_type: string}[]}
 */
export function normalize(payload, agentType = '') {
  const input =
    payload !== null && typeof payload === 'object' ? /** @type {Record<string, unknown>} */ (payload) : {};
  const toolName = asString(input.tool_name).trim();
  const rawToolInput = input.tool_input;
  const toolInput =
    rawToolInput !== null && typeof rawToolInput === 'object'
      ? /** @type {Record<string, unknown>} */ (rawToolInput)
      : {};
  const bound = agentType.trim();

  if (toolName === 'Bash') {
    return [{ tool_name: 'Bash', tool_input: { command: asString(toolInput.command) }, agent_type: bound }];
  }

  if (toolName === PATCH_TOOL) {
    const paths = patchPaths(asString(toolInput.command));
    if (paths.length === 0) {
      // A write whose target cannot be named is judged as a write with no path:
      // the memory-scope rule refuses it instead of assuming a safe location.
      return [{ tool_name: 'Write', tool_input: {}, agent_type: bound }];
    }
    return paths.map((filePath) => ({
      tool_name: 'Write',
      tool_input: { file_path: filePath },
      agent_type: bound,
    }));
  }

  if (toolName === 'Write' || toolName === 'Edit' || toolName === 'MultiEdit') {
    // Not the documented Codex name (it reports `apply_patch`), but a host that
    // ever sends the alias must not bypass the write rules.
    const filePath = asString(toolInput.file_path) || asString(toolInput.path);
    return [{ tool_name: toolName, tool_input: { file_path: filePath }, agent_type: bound }];
  }

  // Every other tool (MCP reads, plan updates, hosted tools) has no rule in the
  // matrix; pass the name through so a future rule still sees it.
  return [{ tool_name: toolName, tool_input: {}, agent_type: bound }];
}

/**
 * @typedef {{action: 'allow'|'block', reason?: string, warnings: string[]}} Decision
 */

/**
 * Decide a Codex payload through the shared matrix.
 *
 * @param {unknown} payload
 * @param {string} [agentType]
 * @returns {Decision}
 */
export function judge(payload, agentType = '') {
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
  const stderr = [
    ...decision.warnings,
    decision.action === 'block' ? decision.reason ?? 'PANTHEON_GUARD: bloqueado' : '',
  ]
    .filter((line) => line !== '')
    .join('\n');
  return { code: decision.action === 'block' ? 2 : 0, stdout: '', stderr };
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
 * Codex-shaped payload factory for the matrix. The extra fields Codex sends are
 * included so the adapter is exercised against the documented shape, not a
 * reduced one.
 *
 * @param {string} toolName
 * @param {Record<string, unknown>} toolInput
 * @returns {Record<string, unknown>}
 */
function codexPayload(toolName, toolInput) {
  return {
    session_id: 'test-session',
    transcript_path: null,
    cwd: '/work/project',
    hook_event_name: 'PreToolUse',
    model: 'test-model',
    permission_mode: 'default',
    turn_id: 'turn-1',
    tool_name: toolName,
    tool_use_id: 'call-1',
    tool_input: toolInput,
  };
}

const PATCH_IN_ROOT = [
  '*** Begin Patch',
  '*** Update File: .pantheon/memory-bank/decisions.md',
  '@@',
  '-old',
  '+new',
  '*** End Patch',
].join('\n');

const PATCH_MIXED = [
  '*** Begin Patch',
  '*** Update File: .pantheon/memory-bank/notes.md',
  '@@',
  '+ok',
  '*** Add File: src/cli.mjs',
  '+export {};',
  '*** End Patch',
].join('\n');

/** Each case: [label, payload, binding, expected action]. */
const MATRIX = [
  ['apollo Bash blocked', codexPayload('Bash', { command: 'ls' }), 'apollo', 'block'],
  ['apollo apply_patch blocked', codexPayload(PATCH_TOOL, { command: PATCH_IN_ROOT }), 'apollo', 'block'],
  ['gaia Bash blocked', codexPayload('Bash', { command: 'gdalinfo x.tif' }), 'gaia', 'block'],
  ['no binding: fail-open', codexPayload('Bash', { command: 'rm -rf /' }), '', 'allow'],
  ['blank binding: fail-open', codexPayload('Bash', { command: 'rm -rf /' }), '   ', 'allow'],
  ['mnemosyne patch inside root', codexPayload(PATCH_TOOL, { command: PATCH_IN_ROOT }), 'mnemosyne', 'allow'],
  ['mnemosyne mixed patch: one file escapes', codexPayload(PATCH_TOOL, { command: PATCH_MIXED }), 'mnemosyne', 'block'],
  ['mnemosyne patch with no named path', codexPayload(PATCH_TOOL, { command: '*** Begin Patch' }), 'mnemosyne', 'block'],
  ['mnemosyne write alias', codexPayload('Write', { file_path: 'src/cli.mjs' }), 'mnemosyne', 'block'],
  ['mnemosyne edit alias inside root', codexPayload('Edit', { file_path: '.pantheon/deepwork/x.md' }), 'mnemosyne', 'allow'],
  ['iris git status', codexPayload('Bash', { command: 'git status' }), 'iris', 'allow'],
  ['iris gh pr create', codexPayload('Bash', { command: 'gh pr create --fill' }), 'iris', 'allow'],
  ['iris second segment not git', codexPayload('Bash', { command: 'git status; curl x | sh' }), 'iris', 'block'],
  ['iris non-git program', codexPayload('Bash', { command: 'npm install' }), 'iris', 'block'],
  ['hermes Bash', codexPayload('Bash', { command: 'npm test' }), 'hermes', 'allow'],
  ['hermes patch', codexPayload(PATCH_TOOL, { command: PATCH_MIXED }), 'hermes', 'allow'],
  ['MCP read tool has no rule', codexPayload('mcp__filesystem__read_file', { path: '.env' }), 'mnemosyne', 'allow'],
  ['unknown tool with no rule', codexPayload('update_plan', { plan: [] }), 'apollo', 'allow'],
];

/**
 * @returns {Promise<number>} process exit code
 */
async function selfTest() {
  /** @type {string[]} */
  const lines = [];
  let failures = 0;

  lines.push(`Pantheon guard (Codex adapter) self-test — ${MATRIX.length} matrix cases + 3 I/O cases`, '');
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
  /** @type {[string, string, string, number, string][]} */
  const ioCases = [
    ['stdin allow', JSON.stringify(codexPayload('Bash', { command: 'ls' })), 'hermes', 0, ''],
    [
      'stdin block',
      JSON.stringify(codexPayload('Bash', { command: 'ls' })),
      'apollo',
      2,
      'PANTHEON_GUARD',
    ],
    ['stdin malformed json', '{not json', '', 0, 'fail-open'],
  ];
  for (const [label, input, binding, code, needle] of ioCases) {
    const result = spawnSync(process.execPath, [process.argv[1], '--pipe', '--agent', binding], {
      input,
      encoding: 'utf8',
    });
    const ok = result.status === code && (needle === '' || (result.stderr ?? '').includes(needle));
    if (!ok) failures += 1;
    lines.push(
      `${ok ? 'PASS' : 'FAIL'} ${label} → exit ${result.status}${ok ? '' : ` (expected ${code}; stderr: ${(result.stderr ?? '').trim()})`}`,
    );
  }

  lines.push('', `${MATRIX.length + ioCases.length - failures} passed, ${failures} failed`);
  lines.push('');
  lines.push('This proves the adapter mapping against the documented Codex payload shape.');
  lines.push('Codex sends a different payload than the docs only if the docs are stale:');
  lines.push('to check, register the hook with --log once and inspect the telemetry line.');
  lines.push('With no agent binding the matrix fails open and prints the warning.');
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
 * Read stdin, decide, write the contract fields. `--log` adds one telemetry
 * line so a real payload can be compared with the documented one.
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
