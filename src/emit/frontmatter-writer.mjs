/**
 * Deterministic YAML frontmatter writer.
 *
 * Deliberately hand written: `yaml.dump` produced invalid output in an earlier
 * attempt (duplicated keys, mixed indentation). Key order is fixed by the
 * caller and never inferred.
 *
 * @module emit/frontmatter-writer
 */

/** Characters that are safe in a plain YAML scalar (no flow/block indicators). */
const PLAIN_SAFE = /^[A-Za-z0-9][A-Za-z0-9 _,.\/@()*+\-]*$/;
const KEY = /^[A-Za-z0-9_-]+$/;

/**
 * Quote a scalar only when required. Double quoted output uses JSON escaping,
 * which is a subset of YAML double-quoted escaping.
 *
 * @param {string} value
 * @returns {string}
 */
export function yamlScalar(value) {
  if (
    value !== '' &&
    PLAIN_SAFE.test(value) &&
    !value.includes(': ') &&
    !value.includes(' #') &&
    !value.endsWith(':') &&
    value === value.trim()
  ) {
    return value;
  }
  return JSON.stringify(value);
}

/**
 * Serialise an ordered list of frontmatter entries into a fenced block.
 *
 * @param {{key: string, value: string}[]} entries
 * @returns {string} block including both `---` fences and a trailing newline
 */
export function serializeFrontmatter(entries) {
  const lines = ['---'];
  const seen = new Set();
  for (const { key, value } of entries) {
    if (!KEY.test(key)) {
      throw new Error(`invalid frontmatter key ${JSON.stringify(key)}`);
    }
    if (seen.has(key)) {
      throw new Error(`duplicate frontmatter key ${JSON.stringify(key)}`);
    }
    seen.add(key);
    lines.push(`${key}: ${yamlScalar(value)}`);
  }
  lines.push('---');
  return `${lines.join('\n')}\n`;
}
