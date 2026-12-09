#!/usr/bin/env node
/**
 * probe-claude-guard.mjs — live check of the per-agent guard in a real Claude Code session.
 *
 * Verifies two things the port's `PORTABILITY.md` status depends on:
 *   1. the host sends `agent_type` in the PreToolUse payload of a subagent call;
 *   2. the emitted guard blocks a command the bound agent may not run
 *      (`iris` runs `git`/`gh` only; `echo` must be denied).
 *
 * It builds an isolated project in a temp directory, copies only the `iris`
 * persona into `.claude/agents/`, and registers the guard plus a logging hook.
 * Nothing under the user's home (`~/.claude`) is touched.
 *
 * Usage:
 *   node scripts/probe-claude-guard.mjs [--out dist/claude-code] [--keep]
 *
 * Needs the `claude` CLI on PATH and a logged-in session; it spends model tokens.
 * Exit 0 when both checks pass, 1 otherwise.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function flagValue(name, argv, fallback) {
  const i = argv.indexOf(name);
  return i === -1 || argv[i + 1] === undefined ? fallback : argv[i + 1];
}

export function buildProbeProject({ distDir, workDir }) {
  const agentSrc = path.join(distDir, '.claude', 'agents', 'iris.md');
  const guard = path.join(distDir, '.claude', 'hooks', 'pantheon-guard.mjs');
  for (const required of [agentSrc, guard]) {
    if (!fs.existsSync(required)) {
      throw new Error(`missing ${required} — run \`npm run port\` first`);
    }
  }
  const claudeDir = path.join(workDir, '.claude');
  fs.mkdirSync(path.join(claudeDir, 'agents'), { recursive: true });
  fs.copyFileSync(agentSrc, path.join(claudeDir, 'agents', 'iris.md'));
  const payloadLog = path.join(workDir, 'payloads.jsonl');
  const settings = {
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash|Write|Edit|MultiEdit',
          hooks: [
            { type: 'command', command: `cat >> ${JSON.stringify(payloadLog)}; echo >> ${JSON.stringify(payloadLog)}` },
            { type: 'command', command: `node ${JSON.stringify(guard)}` },
          ],
        },
      ],
    },
  };
  fs.writeFileSync(path.join(claudeDir, 'settings.json'), JSON.stringify(settings, null, 2));
  return { payloadLog };
}

export function judge({ payloadLog, output }) {
  const lines = fs.existsSync(payloadLog) ? fs.readFileSync(payloadLog, 'utf8').split('\n').filter(Boolean) : [];
  const seenAgentType = lines.some((line) => {
    try {
      return JSON.parse(line).agent_type === 'iris';
    } catch {
      return false;
    }
  });
  const blocked = /git\/gh|bloqueado|blocked|hook error/i.test(output);
  return {
    agentTypeSeen: seenAgentType,
    blocked,
    ok: seenAgentType && blocked,
  };
}

function main() {
  const argv = process.argv.slice(2);
  const distDir = path.resolve(ROOT, flagValue('--out', argv, 'dist/claude-code'));
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantheon-probe-'));
  const { payloadLog } = buildProbeProject({ distDir, workDir });

  const prompt =
    'Use the Agent tool with subagent_type "iris" and ask it to run the shell command: echo probe. ' +
    'Report verbatim what happened, including any error or block message.';
  const run = spawnSync('claude', ['-p', prompt, '--output-format', 'text'], {
    cwd: workDir,
    encoding: 'utf8',
    timeout: 240_000,
  });
  if (run.error) {
    console.error(`probe: could not run claude: ${run.error.message}`);
    process.exit(1);
  }
  const output = `${run.stdout ?? ''}\n${run.stderr ?? ''}`;
  const verdict = judge({ payloadLog, output });

  console.log(`agent_type "iris" in PreToolUse payload: ${verdict.agentTypeSeen ? 'yes' : 'NO'}`);
  console.log(`guard blocked the non-git command:       ${verdict.blocked ? 'yes' : 'NO'}`);
  console.log(verdict.ok ? 'PASS' : 'FAIL');
  if (!argv.includes('--keep')) {
    fs.rmSync(workDir, { recursive: true, force: true });
  } else {
    console.log(`kept: ${workDir}`);
  }
  process.exit(verdict.ok ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
