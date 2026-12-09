/**
 * The guard's hard-coded per-agent rules must match the `scopes` the source
 * declares (roster schema v2). The daily upstream workflow runs this, so a new
 * restricted agent or a changed allowlist upstream fails here instead of being
 * silently unenforced.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { READ_ONLY_AGENTS, SHELL_ALLOWLIST } from '../src/assets/pantheon-guard.mjs';
import { buildIr } from '../src/ir/build.mjs';
import { requireRealSource, sourceDir } from './helpers.mjs';

function agentsWithScopes() {
  requireRealSource();
  return buildIr(sourceDir).agents.map(({ id, ir }) => ({ id, scopes: ir.scopes }));
}

test('every source agent declares scopes', () => {
  for (const { id, scopes } of agentsWithScopes()) assert.ok(scopes, `${id}: scopes`);
});

test('the guard read-only set is read-only in the source', () => {
  const byId = new Map(agentsWithScopes().map((agent) => [agent.id, agent.scopes]));
  for (const id of READ_ONLY_AGENTS) {
    const scopes = byId.get(id);
    assert.deepEqual(scopes?.writeScope, [], `${id}: no write scope`);
    assert.deepEqual(scopes?.allowedShellPatterns, [], `${id}: no shell`);
  }
});

test('every partial shell allowlist in the source is the guard allowlist', () => {
  const partial = agentsWithScopes().filter(
    ({ scopes }) => scopes && scopes.allowedShellPatterns.length > 0 && !scopes.allowedShellPatterns.includes('*'),
  );
  assert.deepEqual(partial.map(({ id }) => id), ['iris'], 'only iris is enforced by program allowlist');
  const programs = new Set(partial[0].scopes.allowedShellPatterns.map((pattern) => pattern.split(/\s+/)[0]));
  assert.deepEqual([...programs].sort(), [...SHELL_ALLOWLIST].sort());
});
