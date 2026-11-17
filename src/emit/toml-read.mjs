/**
 * Narrow TOML reader for the emitted `config.toml`.
 *
 * A general TOML parser is a devDependency (`smol-toml`) and must not become a
 * runtime dependency of `--check`. This reader understands exactly the
 * constructs this project emits — `[table]` headers, basic strings, single-line
 * arrays of basic strings, integers — and throws on anything else, so a file
 * with a construct it does not understand fails the check loudly instead of
 * passing because it was skipped.
 *
 * @module emit/toml-read
 */

/**
 * @param {string} message
 * @returns {Error}
 */
function tomlError(message) {
  return new Error(message);
}

/**
 * Read one basic string literal starting at `index` (which points at the opening
 * quote). Returns the decoded value and the index just past the closing quote.
 *
 * `JSON.parse` is reused for decoding: the escapes this project writes are the
 * JSON/TOML intersection, so decoding with either gives the same value.
 *
 * @param {string} text
 * @param {number} index
 * @returns {{value: string, end: number}}
 */
function readBasicString(text, index) {
  let escaped = false;
  for (let cursor = index + 1; cursor < text.length; cursor += 1) {
    const char = text[cursor];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      const raw = text.slice(index, cursor + 1);
      try {
        return { value: JSON.parse(raw), end: cursor + 1 };
      } catch {
        throw tomlError(`unreadable string literal ${raw}`);
      }
    }
  }
  throw tomlError('unterminated string literal');
}

/**
 * Split an inline array into its element strings. Only basic strings and
 * integers are accepted.
 *
 * @param {string} text
 * @returns {unknown[]}
 */
function readInlineArray(text) {
  const body = text.slice(1, -1).trim();
  if (body === '') return [];
  /** @type {unknown[]} */
  const items = [];
  let cursor = 0;
  while (cursor < body.length) {
    while (body[cursor] === ' ') cursor += 1;
    if (body[cursor] === '"') {
      const { value, end } = readBasicString(body, cursor);
      items.push(value);
      cursor = end;
    } else {
      const match = /^-?\d+/.exec(body.slice(cursor));
      if (match === null) throw tomlError(`unsupported array element at ${JSON.stringify(body.slice(cursor))}`);
      items.push(Number(match[0]));
      cursor += match[0].length;
    }
    while (body[cursor] === ' ') cursor += 1;
    if (cursor >= body.length) break;
    if (body[cursor] !== ',') throw tomlError(`expected "," in array, got ${JSON.stringify(body[cursor])}`);
    cursor += 1;
  }
  return items;
}

/**
 * @param {string} text
 * @returns {Record<string, any>}
 */
export function readTomlSubset(text) {
  /** @type {Record<string, any>} */
  const root = {};
  /** @type {Record<string, any>} */
  let table = root;
  const lines = text.split('\n');

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (line === '' || line.startsWith('#')) continue;
    if (line.startsWith('[[')) throw tomlError(`arrays of tables are not expected here (line ${index + 1})`);

    const header = /^\[([A-Za-z0-9_."-]+)\]$/.exec(line);
    if (header !== null) {
      table = root;
      for (const segment of header[1].split('.')) {
        const key = segment.startsWith('"') ? readBasicString(segment, 0).value : segment;
        if (table[key] === undefined) table[key] = {};
        if (typeof table[key] !== 'object' || table[key] === null || Array.isArray(table[key])) {
          throw tomlError(`table ${header[1]} collides with a scalar`);
        }
        table = table[key];
      }
      continue;
    }

    const assignment = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    if (assignment === null) throw tomlError(`unsupported TOML construct on line ${index + 1}: ${line}`);
    const [, key, rawValue] = assignment;
    if (rawValue.startsWith('"""') || rawValue.startsWith("'''")) {
      throw tomlError(`multi-line strings are not expected in this file (line ${index + 1})`);
    }
    if (rawValue.startsWith('"')) {
      const { value, end } = readBasicString(rawValue, 0);
      if (rawValue.slice(end).trim() !== '') throw tomlError(`trailing text after string on line ${index + 1}`);
      table[key] = value;
    } else if (rawValue.startsWith('[')) {
      if (!rawValue.endsWith(']')) throw tomlError(`multi-line arrays are not supported (line ${index + 1})`);
      table[key] = readInlineArray(rawValue);
    } else if (/^-?\d+$/.test(rawValue)) {
      table[key] = Number(rawValue);
    } else {
      throw tomlError(`unsupported value on line ${index + 1}: ${rawValue}`);
    }
  }
  return root;
}
