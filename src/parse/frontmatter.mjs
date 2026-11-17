/**
 * Tolerant YAML frontmatter reader.
 *
 * The source dialect (pantheon-opencode) allows absent optional keys, `null`
 * values, nested maps and lists. Nothing is coerced or dropped here: the raw
 * parsed object is returned and normalisation happens in the IR layer.
 *
 * @module parse/frontmatter
 */

import fs from 'node:fs';
import yaml from 'js-yaml';

/**
 * @typedef {Object} FrontmatterDocument
 * @property {Record<string, unknown>} data   parsed frontmatter ({} when absent)
 * @property {string} body                    everything after the closing fence
 * @property {number} bodyStartLine           1-based line of the first body line
 * @property {boolean} hasFrontmatter
 */

/**
 * Split a markdown document into frontmatter data and body.
 *
 * @param {string} text raw file contents
 * @param {string} [filePath] used only to build readable error messages
 * @returns {FrontmatterDocument}
 */
export function parseDocument(text, filePath = '<inline>') {
  const normalised = text.replace(/^\uFEFF/, '');
  const lines = normalised.split('\n');

  if (lines[0].trim() !== '---') {
    return { data: {}, body: normalised, bodyStartLine: 1, hasFrontmatter: false };
  }

  let end = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === '---') {
      end = i;
      break;
    }
  }
  if (end === -1) {
    throw new Error(`${filePath}: frontmatter opened but never closed`);
  }

  const raw = lines.slice(1, end).join('\n');
  /** @type {unknown} */
  let parsed;
  try {
    parsed = raw.trim() === '' ? {} : yaml.load(raw, { json: false });
  } catch (error) {
    throw new Error(`${filePath}: invalid YAML frontmatter — ${error.message}`);
  }

  if (parsed === null || parsed === undefined) {
    parsed = {};
  }
  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${filePath}: frontmatter must be a mapping, got ${Array.isArray(parsed) ? 'array' : typeof parsed}`);
  }

  return {
    data: /** @type {Record<string, unknown>} */ (parsed),
    body: lines.slice(end + 1).join('\n'),
    bodyStartLine: end + 2,
    hasFrontmatter: true,
  };
}

/**
 * Read and parse a frontmatter document from disk.
 *
 * @param {import('node:fs').PathLike} filePath
 * @returns {FrontmatterDocument}
 */
export function parseDocumentFile(filePath) {
  return parseDocument(fs.readFileSync(filePath, 'utf8'), String(filePath));
}
