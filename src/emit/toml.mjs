/**
 * Deterministic TOML writer.
 *
 * Hand written on purpose: no runtime dependency is allowed in this project, and
 * a general serializer (`smol-toml` in devDependencies) sorts and re-shapes
 * whatever it is given. Here the caller fixes key order by insertion order, the
 * writer never sorts, never invents a key and never emits a value it cannot
 * represent — an unsupported value throws instead of producing invalid TOML.
 *
 * Shape rules:
 *   - plain object        → `[table]` (nested paths are dotted);
 *   - array of objects    → `[[table]]` blocks;
 *   - array of scalars    → inline array;
 *   - string with `\n`    → multi-line block: `'''` when the body can hold it
 *                           literally, `"""` with escapes otherwise. The opening
 *                           delimiter is followed by exactly one newline, which
 *                           TOML trims — so the body's own leading newlines are
 *                           preserved rather than eaten by that rule.
 *
 * Inside a table the scalar keys are emitted first, then sub-tables, then arrays
 * of tables. TOML requires that order: a table header applies to every key that
 * follows it.
 *
 * @module emit/toml
 */

/** A key that may be written without quotes. */
const BARE_KEY = /^[A-Za-z0-9_-]+$/;

/**
 * Control characters a literal string may not carry. CR is included on purpose:
 * TOML normalises CRLF to LF inside a multi-line literal, which would silently
 * change the body, so a body with CR must take the escaped basic form instead.
 */
const LITERAL_UNSAFE = /[\u0000-\u0008\u000b-\u001f\u007f]/;

/** Control characters that must be escaped in a basic string. */
const BASIC_UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isTableArray(value) {
  return Array.isArray(value) && value.length > 0 && value.every(isPlainObject);
}

/**
 * Write one key segment, quoting it only when TOML requires it.
 *
 * @param {string} key
 * @returns {string}
 */
function formatKey(key) {
  return BARE_KEY.test(key) ? key : JSON.stringify(key);
}

/**
 * A single-line basic string. `JSON.stringify` escaping is a subset of TOML
 * basic-string escaping (`\"`, `\\`, `\n`, `\t`, `\uXXXX`), so it is reused
 * rather than reimplemented.
 *
 * @param {string} value
 * @returns {string}
 */
export function tomlString(value) {
  return JSON.stringify(value);
}

/**
 * A string as a multi-line TOML block.
 *
 * @param {string} value
 * @returns {string}
 */
export function tomlMultilineString(value) {
  const literalSafe =
    !value.includes("'''") && !LITERAL_UNSAFE.test(value) && !value.endsWith("'");

  // The newline after the opening delimiter is trimmed by the parser, so the
  // body follows it untouched. Closing on its own line would add a newline that
  // the caller did not supply, hence the delimiter sits right after the body.
  if (literalSafe) return `'''\n${value}'''`;

  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(BASIC_UNSAFE, (char) => `\\u${char.codePointAt(0).toString(16).padStart(4, '0')}`);
  return `"""\n${escaped}"""`;
}

/**
 * A scalar or inline array. Multi-line blocks are never used inside an inline
 * array: TOML has no such construct, and a caller that needs one gets an error.
 *
 * @param {unknown} value
 * @returns {string}
 */
function formatValue(value) {
  if (typeof value === 'string') {
    return value.includes('\n') ? tomlMultilineString(value) : tomlString(value);
  }
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`TOML numbers must be finite, got ${String(value)}`);
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => formatInline(item)).join(', ')}]`;
  }
  if (value === undefined) throw new Error('TOML has no undefined value');
  throw new Error(`unsupported TOML value: ${Object.prototype.toString.call(value)}`);
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function formatInline(value) {
  const text = formatValue(value);
  if (text.startsWith("'''") || text.startsWith('"""')) {
    throw new Error('multi-line strings are not representable inside an inline TOML array');
  }
  if (isPlainObject(value) || isTableArray(value)) {
    throw new Error('a nested table is not representable inside an inline TOML array');
  }
  return text;
}

/**
 * @param {string[]} lines
 */
function blankLine(lines) {
  if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
}

/**
 * @param {string[]} path
 * @returns {string}
 */
function header(path) {
  return path.map(formatKey).join('.');
}

/**
 * Emit one table body (scalars, then sub-tables, then arrays of tables).
 *
 * @param {string[]} path path of the table being emitted; empty for the root
 * @param {Record<string, unknown>} table
 * @param {string[]} lines
 */
function emitTable(path, table, lines) {
  const keys = Object.keys(table);

  for (const key of keys) {
    const value = table[key];
    if (isPlainObject(value) || isTableArray(value)) continue;
    lines.push(`${formatKey(key)} = ${formatValue(value)}`);
  }

  for (const key of keys) {
    const value = table[key];
    if (!isPlainObject(value)) continue;
    blankLine(lines);
    const child = [...path, key];
    lines.push(`[${header(child)}]`);
    emitTable(child, value, lines);
  }

  for (const key of keys) {
    const value = table[key];
    if (!isTableArray(value)) continue;
    const child = [...path, key];
    for (const entry of /** @type {Record<string, unknown>[]} */ (value)) {
      blankLine(lines);
      lines.push(`[[${header(child)}]]`);
      emitTable(child, entry, lines);
    }
  }
}

/**
 * Serialise a plain object as a TOML document.
 *
 * @param {Record<string, unknown>} root
 * @returns {string} document with a trailing newline
 */
export function toToml(root) {
  if (!isPlainObject(root)) {
    throw new Error('the TOML document must be a plain object');
  }
  /** @type {string[]} */
  const lines = [];
  emitTable([], root, lines);
  if (lines.length === 0) return '';
  // No whitespace post-processing: a multi-line body may legitimately contain
  // three newlines in a row, and collapsing them would change the value. Blank
  // lines are decided at emission time only.
  return `${lines.join('\n').replace(/\n+$/, '')}\n`;
}
