/**
 * S6 — deterministic TOML writer: tables, nested tables, arrays of tables and
 * multi-line string bodies.
 *
 * `smol-toml` is a **devDependency only**: it parses the writer's output here so
 * the test proves validity with a third-party parser instead of trusting the
 * writer's own idea of TOML. It is never imported by `src/`, so it cannot reach
 * a generated bundle.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { parse } from 'smol-toml';
import { toToml } from '../src/emit/toml.mjs';

/**
 * `smol-toml` returns null-prototype objects, so a direct `deepEqual` compares
 * prototypes too. Normalise through JSON: the values are what matters here.
 *
 * @param {unknown} value
 * @returns {unknown}
 */
function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

/** A body shaped like the real agent prompts: markdown, code fences, quotes. */
const TRICKY_BODY = [
  '# Agent — backend',
  '',
  'Use `pantheon_jev_decide` and `bash -c "echo \\"hi\\""` sparingly.',
  "It's a single quote, and here is a backslash: \\ plus a JSON blob {\"a\": 1}.",
  '',
  '```js',
  'const value = "`" + \\`;\nconst other = 1;',
  '```',
  '',
  '- item with a tab:\there',
  '- item with a Windows path: C:\\Users\\dev\\pantheon',
  '',
].join('\n');

test('scalars keep insertion order and parse back unchanged', () => {
  const text = toToml({ name: 'zeus', description: 'orchestrator', count: 14, enabled: true });
  assert.equal(text, 'name = "zeus"\ndescription = "orchestrator"\ncount = 14\nenabled = true\n');
  assert.deepEqual(plain(parse(text)), { name: 'zeus', description: 'orchestrator', count: 14, enabled: true });
});

test('nested tables are declared after the scalars of their parent', () => {
  const text = toToml({
    root: 'yes',
    mcp_servers: {
      'pantheon-memory': {
        command: '/bundle/mcp/venv/bin/python3',
        args: ['/bundle/mcp/servers/memory_mcp.py'],
        env: { PANTHEON_HOME: '/bundle/mcp-home', PANTHEON_PROJECT: '/bundle' },
      },
    },
  });

  const expected = {
    root: 'yes',
    mcp_servers: {
      'pantheon-memory': {
        command: '/bundle/mcp/venv/bin/python3',
        args: ['/bundle/mcp/servers/memory_mcp.py'],
        env: { PANTHEON_HOME: '/bundle/mcp-home', PANTHEON_PROJECT: '/bundle' },
      },
    },
  };
  assert.deepEqual(plain(parse(text)), expected);
  assert.match(text, /^\[mcp_servers\]$/m);
  assert.match(text, /^\[mcp_servers\.pantheon-memory\.env\]$/m);
});

test('arrays of tables, including a nested array of tables', () => {
  const text = toToml({
    hooks: {
      PreToolUse: [
        {
          matcher: 'Bash|apply_patch',
          hooks: [{ type: 'command', command: 'node guard.mjs', timeout: 30 }],
        },
      ],
    },
  });

  assert.match(text, /^\[\[hooks\.PreToolUse\]\]$/m);
  assert.match(text, /^\[\[hooks\.PreToolUse\.hooks\]\]$/m);

  const parsed = /** @type {any} */ (plain(parse(text)));
  assert.equal(parsed.hooks.PreToolUse.length, 1);
  assert.equal(parsed.hooks.PreToolUse[0].matcher, 'Bash|apply_patch');
  assert.deepEqual(parsed.hooks.PreToolUse[0].hooks, [
    { type: 'command', command: 'node guard.mjs', timeout: 30 },
  ]);
});

test('a markdown body with quotes, backslashes and backticks round-trips byte for byte', () => {
  const text = toToml({ developer_instructions: TRICKY_BODY });
  assert.ok(text.includes("developer_instructions = '''\n"), 'multi-line literal opens with a newline');
  assert.equal(parse(text).developer_instructions, TRICKY_BODY);
});

test('a body containing the literal-string delimiter falls back to a basic multi-line string', () => {
  const body = "Before\n\nthe fence ''' opens and closes.\n\nAfter \\ and \" and `";
  const text = toToml({ developer_instructions: body });
  assert.ok(
    text.includes('developer_instructions = """\n'),
    'the block must open as a basic multi-line string',
  );
  assert.equal(parse(text).developer_instructions, body);
});

test('a body ending in a quote is still valid TOML', () => {
  for (const body of ["ends with one quote '", "ends with two quotes ''", 'ends with a double quote "']) {
    const text = toToml({ developer_instructions: body });
    assert.equal(parse(text).developer_instructions, body, body);
  }
});

test('leading and trailing newlines survive the multi-line delimiter rule', () => {
  const body = '\n\nleading blank lines\n\ntrailing newline\n';
  assert.equal(parse(toToml({ developer_instructions: body })).developer_instructions, body);
});

test('control characters and CRLF are escaped, never emitted raw', () => {
  const body = 'line one\r\nline two\twith tab\u0007and bell';
  const text = toToml({ developer_instructions: body });
  assert.equal(parse(text).developer_instructions, body);
  assert.doesNotMatch(text, /\u0007/, 'the bell must be escaped');
});

test('a CRLF-only body takes the escaped form: a literal block would normalise CR away', () => {
  const body = 'first line\r\nsecond line\r\n';
  const text = toToml({ developer_instructions: body });
  assert.ok(!text.startsWith("developer_instructions = '''"), 'no literal block for a CR-bearing body');
  assert.equal(parse(text).developer_instructions, body);
});

test('keys outside the bare-key set are quoted and still parse', () => {
  const text = toToml({ 'a key': 1, 'dotted.key': 'x', normal_key: true });
  assert.deepEqual(plain(parse(text)), { 'a key': 1, 'dotted.key': 'x', normal_key: true });
});

test('output is idempotent and a 15 KiB body stays one literal block', () => {
  const body = `${TRICKY_BODY}${'filler line with `code` and "quotes"\n'.repeat(400)}`;
  assert.ok(body.length > 15000, `body is ${body.length} bytes`);

  const once = toToml({ name: 'zeus', developer_instructions: body });
  assert.equal(once, toToml({ name: 'zeus', developer_instructions: body }), 'idempotent');
  assert.equal(parse(once).developer_instructions, body);
  assert.equal((once.match(/'''/g) ?? []).length, 2, 'exactly one literal block');
});

test('unsupported values fail loudly instead of writing invalid TOML', () => {
  assert.throws(() => toToml({ value: undefined }), /undefined/);
  assert.throws(() => toToml({ value: Number.NaN }), /finite/);
  assert.throws(() => toToml({ value: new Date() }), /unsupported/i);
  assert.throws(() => toToml([1, 2]), /object/);
});
