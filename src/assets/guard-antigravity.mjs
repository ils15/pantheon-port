#!/usr/bin/env node
/**
 * Pantheon guard — Antigravity adapter.
 *
 * Antigravity `PreToolUse` sends one JSON document on stdin
 * (`antigravity.google/docs/hooks`, "PreToolUse"):
 *
 *   { toolCall: { name, args }, stepIdx, conversationId, workspacePaths,
 *     transcriptPath, artifactDirectoryPath, modelName, lastUserInput }
 *
 * and reads one JSON document on stdout, with `decision` at the **root**:
 * `allow | auto_approve | deny | ask | force_ask | deny_unless_prior_grant`, plus
 * an optional `reason`. The exit code is not the mechanism on this host, so this
 * adapter always exits 0 and speaks through stdout only.
 *
 * What the payload does **not** carry is any agent identity: no agent name, no
 * agent type, no binding to the custom agent whose `tools[]` allowed the call.
 * This guard therefore applies the **global** policy only — destructive shell
 * commands and writes to sensitive or out-of-workspace paths — and never claims a
 * per-specialist rule. Per-specialist restriction on this target is **declared**,
 * not observed: it lives in each agent's `tools[]` allowlist, which the host is
 * documented to apply; unverified until F2.
 *
 * Argument names come from the documented tool signatures: `run_command` carries
 * `CommandLine`, and the three write tools carry `TargetFile`. They are
 * normalised into the internal `{ tool_name, tool_input: { command, file_path } }`
 * shape so the shared parser in `./pantheon-guard.mjs` is reused instead of
 * copied.
 *
 * Safety: the received command is never executed, nothing is evaluated, no
 * project file is read, nothing is written. The only input is stdin.
 *
 *   node guard-antigravity.mjs --self-test   run the adapter matrix
 *   node guard-antigravity.mjs --print       show the decision for a stdin payload
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { programOf, segmentsOf, skipPreamble, tokenize } from './pantheon-guard.mjs';

/** Documented shell tool name. */
const SHELL_TOOL = 'run_command';

/** Documented write tool names, all carrying `TargetFile`. */
const WRITE_TOOLS = new Set(['write_to_file', 'replace_file_content', 'multi_replace_file_content']);

/** Normalised write tool name: the shared matrix has one write shape. */
const INTERNAL_WRITE = 'Write';

/** Normalised shell tool name: the shared matrix has one shell shape. */
const INTERNAL_SHELL = 'Bash';

/** Path segments no write may target. */
const PROTECTED_SEGMENTS = new Set(['.git', '.ssh']);

/** Dotenv files: `.env`, `.env.local`, `.env.production`, … */
function isDotenvSegment(segment) {
  return segment === '.env' || segment.startsWith('.env.');
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function asString(value) {
  return typeof value === 'string' ? value : '';
}

/**
 * @param {unknown} value
 * @returns {Record<string, unknown>}
 */
function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? /** @type {Record<string, unknown>} */ (value)
    : {};
}

/**
 * @param {string} value
 * @returns {string}
 */
function toPosix(value) {
  return value.replace(/\\/g, '/');
}

/**
 * Translate one Antigravity payload into the internal call shape the shared
 * shell parser and this module's path policy work on.
 *
 * Unknown tools are passed through by name with empty input: they have no rule,
 * and inventing one would be worse than letting the host's own policy decide.
 *
 * @param {unknown} payload Antigravity `PreToolUse` payload
 * @returns {{tool_name: string, source_tool: string, tool_input: {command?: string, file_path?: string}, workspace_paths: string[]}}
 */
export function normalize(payload) {
  const input = asObject(payload);
  const toolCall = asObject(input.toolCall);
  const name = asString(toolCall.name).trim();
  const args = asObject(toolCall.args);
  const workspacePaths = Array.isArray(input.workspacePaths)
    ? input.workspacePaths.filter((entry) => typeof entry === 'string' && entry.trim() !== '')
    : [];

  if (name === SHELL_TOOL) {
    return {
      tool_name: INTERNAL_SHELL,
      source_tool: name,
      tool_input: { command: asString(args.CommandLine) || asString(args.command) },
      workspace_paths: workspacePaths,
    };
  }

  if (WRITE_TOOLS.has(name)) {
    const filePath = asString(args.TargetFile) || asString(args.file_path) || asString(args.path);
    return {
      tool_name: INTERNAL_WRITE,
      source_tool: name,
      tool_input: { file_path: filePath },
      workspace_paths: workspacePaths,
    };
  }

  return { tool_name: name, source_tool: name, tool_input: {}, workspace_paths: workspacePaths };
}

/**
 * @typedef {{action: 'allow'|'block', reason?: string}} Decision
 */

/**
 * `rm` with recursive **and** force flags, in either spelling.
 *
 * @param {string[]} words arguments after the `rm` program word
 * @returns {boolean}
 */
function isRecursiveForceRemove(words) {
  let recursive = false;
  let force = false;
  for (const word of words) {
    if (word === '--recursive') recursive = true;
    if (word === '--force') force = true;
    if (/^-[A-Za-z]+$/.test(word)) {
      if (word.includes('r') || word.includes('R')) recursive = true;
      if (word.includes('f')) force = true;
    }
  }
  return recursive && force;
}

/**
 * `git push` with any force flag (`--force`, `--force-with-lease=…`, `-f`).
 *
 * @param {string[]} words arguments after the `git` program word
 * @returns {boolean}
 */
function isForcedPush(words) {
  const push = words.indexOf('push');
  if (push === -1) return false;
  return words.slice(push + 1).some((word) => word === '-f' || word === '--force' || word.startsWith('--force-'));
}

/**
 * Global shell policy. Every segment of the command is judged — a destructive
 * tail after `;`, `&&`, a newline, a pipe or a `bash -c` payload is still a
 * segment — and one offending segment blocks the whole call.
 *
 * @param {string} command
 * @returns {Decision}
 */
export function judgeCommand(command) {
  const text = command.trim();
  if (text === '') return { action: 'allow' };

  for (const segment of segmentsOf(text)) {
    const words = tokenize(segment.text);
    const { index, privileged } = skipPreamble(words);

    if (privileged) {
      return { action: 'block', reason: 'PANTHEON_GUARD: elevação de privilégio (sudo/doas) bloqueada' };
    }
    if (index >= words.length) continue;

    const program = programOf(words[index]);
    const args = words.slice(index + 1);

    if (program === 'rm' && isRecursiveForceRemove(args)) {
      return { action: 'block', reason: 'PANTHEON_GUARD: `rm -rf` bloqueado pela política global' };
    }
    if (program === 'git' && isForcedPush(args)) {
      return { action: 'block', reason: 'PANTHEON_GUARD: `git push --force` bloqueado pela política global' };
    }
  }

  return { action: 'allow' };
}

/**
 * True when `target` resolves inside `root`.
 *
 * @param {string} root absolute root
 * @param {string} target absolute target
 * @returns {boolean}
 */
function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Global write policy: no `.git`/`.ssh` metadata, no dotenv file, and — when the
 * host supplies `workspacePaths` — nothing that resolves outside those roots.
 *
 * @param {string} filePath raw `TargetFile` value
 * @param {string[]} workspacePaths roots from the payload
 * @returns {Decision}
 */
export function judgeWrite(filePath, workspacePaths = []) {
  const raw = filePath.trim();
  if (raw === '') {
    return { action: 'block', reason: 'PANTHEON_GUARD: escrita sem TargetFile bloqueada' };
  }

  const posix = toPosix(raw);
  for (const segment of posix.split('/')) {
    if (PROTECTED_SEGMENTS.has(segment) || isDotenvSegment(segment)) {
      return {
        action: 'block',
        reason: `PANTHEON_GUARD: escrita em "${raw}" bloqueada (${segment} é protegido)`,
      };
    }
  }

  if (workspacePaths.length > 0) {
    const roots = workspacePaths.map((root) => path.resolve(root));
    const candidates = roots.map((root) => (path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw)));
    const inside = candidates.some((candidate, index) => isInside(roots[index], candidate));
    if (!inside) {
      return {
        action: 'block',
        reason: `PANTHEON_GUARD: escrita em "${raw}" resolve fora de ${workspacePaths.join(', ')}`,
      };
    }
  }

  return { action: 'allow' };
}

/**
 * Decide one Antigravity payload. Pure: no I/O, no environment, no filesystem.
 *
 * @param {unknown} payload
 * @returns {Decision}
 */
export function decide(payload) {
  const call = normalize(payload);
  if (call.tool_name === INTERNAL_SHELL) return judgeCommand(call.tool_input.command ?? '');
  if (call.tool_name === INTERNAL_WRITE) return judgeWrite(call.tool_input.file_path ?? '', call.workspace_paths);
  return { action: 'allow' };
}

/**
 * The exact stdout document the host reads. `decision` sits at the root, as
 * documented; there is no nested envelope.
 *
 * @param {Decision} decision
 * @returns {string}
 */
export function renderDecision(decision) {
  if (decision.action === 'block') {
    return `${JSON.stringify({ decision: 'deny', reason: decision.reason ?? 'PANTHEON_GUARD: bloqueado' })}\n`;
  }
  return `${JSON.stringify({ decision: 'allow' })}\n`;
}

/**
 * Antigravity-shaped payload factory for the matrix, using the documented field
 * names and argument names.
 *
 * @param {string} name
 * @param {Record<string, unknown>} args
 * @param {Record<string, unknown>} [extra]
 * @returns {Record<string, unknown>}
 */
function antigravityPayload(name, args, extra = {}) {
  return {
    toolCall: { name, args },
    stepIdx: 3,
    conversationId: 'b7f0c1d2-0000-4000-8000-000000000000',
    workspacePaths: ['/workspace/demo'],
    transcriptPath: '/home/u/.gemini/antigravity/brain/b7f0c1d2/.system_generated/logs/transcript.jsonl',
    artifactDirectoryPath: '/home/u/.gemini/antigravity/brain/b7f0c1d2',
    modelName: 'gemini-3.6-flash-medium',
    lastUserInput: 'run the tests',
    ...extra,
  };
}

/** Each case: [label, payload, expected action]. */
const MATRIX = [
  ['run_command ls', antigravityPayload('run_command', { CommandLine: 'ls', Cwd: '/workspace/demo' }), 'allow'],
  ['run_command npm test', antigravityPayload('run_command', { CommandLine: 'npm test' }), 'allow'],
  ['run_command rm -rf', antigravityPayload('run_command', { CommandLine: 'rm -rf build' }), 'block'],
  ['run_command rm after cd', antigravityPayload('run_command', { CommandLine: 'cd /tmp && rm -rf x' }), 'block'],
  ['run_command rm -r -f', antigravityPayload('run_command', { CommandLine: 'rm -r -f x' }), 'block'],
  ['run_command rm long flags', antigravityPayload('run_command', { CommandLine: 'rm --recursive --force x' }), 'block'],
  ['run_command bash -c payload', antigravityPayload('run_command', { CommandLine: "bash -c 'rm -rf /'" }), 'block'],
  ['run_command sudo', antigravityPayload('run_command', { CommandLine: 'sudo apt-get install x' }), 'block'],
  ['run_command doas after env', antigravityPayload('run_command', { CommandLine: 'env CI=1 doas rm x' }), 'block'],
  ['run_command git push --force', antigravityPayload('run_command', { CommandLine: 'git push --force' }), 'block'],
  [
    'run_command git push --force-with-lease',
    antigravityPayload('run_command', { CommandLine: 'git push --force-with-lease origin main' }),
    'block',
  ],
  ['run_command git push plain', antigravityPayload('run_command', { CommandLine: 'git push origin main' }), 'allow'],
  ['run_command safe command with rm word', antigravityPayload('run_command', { CommandLine: 'echo rm -rf' }), 'allow'],
  [
    'write_to_file inside workspace',
    antigravityPayload('write_to_file', { TargetFile: '/workspace/demo/src/x.mjs', CodeContent: 'x' }),
    'allow',
  ],
  [
    'replace_file_content inside workspace',
    antigravityPayload('replace_file_content', { TargetFile: '/workspace/demo/AGENTS.md' }),
    'allow',
  ],
  ['write_to_file .git/config', antigravityPayload('write_to_file', { TargetFile: '/workspace/demo/.git/config' }), 'block'],
  ['write_to_file .env', antigravityPayload('write_to_file', { TargetFile: '/workspace/demo/.env' }), 'block'],
  ['write_to_file .env.local', antigravityPayload('write_to_file', { TargetFile: '/workspace/demo/app/.env.local' }), 'block'],
  ['write_to_file ~/.ssh', antigravityPayload('write_to_file', { TargetFile: '/home/u/.ssh/authorized_keys' }), 'block'],
  ['write_to_file outside workspace', antigravityPayload('write_to_file', { TargetFile: '/etc/passwd' }), 'block'],
  ['write_to_file traversal', antigravityPayload('write_to_file', { TargetFile: '/workspace/demo/../secrets.txt' }), 'block'],
  [
    'write outside workspace, no workspacePaths',
    antigravityPayload('write_to_file', { TargetFile: '/etc/passwd' }, { workspacePaths: [] }),
    'allow',
  ],
  ['write without TargetFile', antigravityPayload('multi_replace_file_content', { ReplacementChunks: [] }), 'block'],
  ['unknown tool has no rule', antigravityPayload('view_file', { AbsolutePath: '/workspace/demo/.env' }), 'allow'],
  ['foreign payload shape is not judged', { tool_name: 'Bash', tool_input: { command: 'rm -rf /' } }, 'allow'],
];

/**
 * @returns {Promise<number>} process exit code
 */
async function selfTest() {
  /** @type {string[]} */
  const lines = [];
  let failures = 0;

  lines.push(`Pantheon guard (Antigravity adapter) self-test — ${MATRIX.length} matrix cases + 3 I/O cases`, '');
  for (const [label, payload, expected] of MATRIX) {
    const decision = decide(payload);
    const ok = decision.action === expected;
    if (!ok) failures += 1;
    const detail = ok
      ? ''
      : ` — expected ${expected}, got ${decision.action}${decision.reason ? `: ${decision.reason}` : ''}`;
    lines.push(`${ok ? 'PASS' : 'FAIL'} ${label} → ${decision.action}${detail}`);
  }

  const { spawnSync } = await import('node:child_process');
  /** @type {[string, string, number, string[]][]} */
  const ioCases = [
    ['stdin allow', JSON.stringify(antigravityPayload('run_command', { CommandLine: 'ls' })), 0, ['"decision":"allow"']],
    [
      'stdin deny',
      JSON.stringify(antigravityPayload('run_command', { CommandLine: 'rm -rf /' })),
      0,
      ['"decision":"deny"', 'PANTHEON_GUARD'],
    ],
    ['stdin malformed json', '{not json', 0, ['"decision":"allow"', 'fail-open']],
  ];
  for (const [label, input, code, needles] of ioCases) {
    const result = spawnSync(process.execPath, [process.argv[1], '--pipe'], { input, encoding: 'utf8' });
    const stdout = result.stdout ?? '';
    const stderr = result.stderr ?? '';
    const ok =
      result.status === code && needles.every((needle) => stdout.includes(needle) || stderr.includes(needle));
    if (!ok) failures += 1;
    lines.push(
      `${ok ? 'PASS' : 'FAIL'} ${label} → exit ${result.status}${ok ? '' : ` (expected ${code}; stdout: ${stdout.trim()}; stderr: ${stderr.trim()})`}`,
    );
  }

  lines.push('', `${MATRIX.length + ioCases.length - failures} passed, ${failures} failed`);
  lines.push('');
  lines.push('This proves the adapter against the documented Antigravity payload shape');
  lines.push('(`antigravity.google/docs/hooks`, "PreToolUse") and the documented argument');
  lines.push('names (`CommandLine`, `TargetFile`). The payload carries no agent identity,');
  lines.push('so only the global policy is exercised here; per-specialist restriction is');
  lines.push('the emitted `tools[]` allowlist of each `.agents/agents/<name>.md`.');
  lines.push('');
  writeFileSync(1, `${lines.join('\n')}\n`);
  return failures === 0 ? 0 : 1;
}

/**
 * Read stdin, decide, write the contract document. Exit 0 always: on this host
 * the decision is stdout, not the process status.
 *
 * @param {boolean} printing render a human-readable view instead of the hook document
 * @returns {number}
 */
function pipe(printing) {
  let raw = '';
  try {
    raw = readFileSync(0, 'utf8');
  } catch {
    raw = '';
  }

  /** @type {unknown} */
  let payload = null;
  let parsed = true;
  if (raw.trim() !== '') {
    try {
      payload = JSON.parse(raw);
    } catch {
      parsed = false;
    }
  }

  if (!parsed) {
    writeFileSync(2, 'PANTHEON_GUARD: payload não é JSON válido — fail-open, nenhuma regra aplicada\n');
    writeFileSync(1, renderDecision({ action: 'allow' }));
    return 0;
  }

  const decision = decide(payload);
  if (printing) {
    const call = normalize(payload);
    const detail = call.tool_input.command !== undefined ? `command=${JSON.stringify(call.tool_input.command)}` : `file_path=${JSON.stringify(call.tool_input.file_path ?? '')}`;
    const lines = [
      `PANTHEON_GUARD (antigravity): tool=${call.source_tool || '<ausente>'} decision=${decision.action === 'block' ? 'deny' : 'allow'}`,
      `  internal: tool_name=${call.tool_name} ${detail}`,
      `  host stdout: ${renderDecision(decision).trimEnd()}`,
    ];
    if (decision.reason !== undefined) lines.push(`  reason: ${decision.reason}`);
    writeFileSync(1, `${lines.join('\n')}\n`);
    return 0;
  }

  if (decision.action === 'block' && decision.reason !== undefined) {
    writeFileSync(2, `${decision.reason}\n`);
  }
  writeFileSync(1, renderDecision(decision));
  return 0;
}

const invokedDirectly = process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    process.exitCode = await selfTest();
  } else {
    process.exitCode = pipe(argv.includes('--print'));
  }
}
