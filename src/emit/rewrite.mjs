/**
 * Conservative body rewriting over the closed table in `vocab/tables.mjs`.
 *
 * Rules fire only on syntax that unambiguously names a tool (an inline code
 * span or a delegation call). Prose is never reworded and semantics are never
 * changed. Dropped-tool mentions in prose are recorded, never rewritten.
 *
 * @module emit/rewrite
 */

import { DROPPED_TOOL_TOKENS, VOCAB_REWRITES } from '../vocab/tables.mjs';

/**
 * Count 1-based line numbers for a position in a string, given the line number
 * the string starts on.
 *
 * @param {string} text
 * @param {number} index
 * @param {number} startLine
 * @returns {number}
 */
export function lineAt(text, index, startLine) {
  let line = startLine;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/**
 * Apply the rewrite table and collect occurrences.
 *
 * @param {string} body
 * @param {number} bodyStartLine
 * @param {string} relPath path used in report entries
 * @returns {{text: string, rewrites: import('../ir/types.mjs').VocabHit[], mentions: import('../ir/types.mjs').VocabHit[]}}
 */
export function rewriteBody(body, bodyStartLine, relPath) {
  let text = body;
  /** @type {import('../ir/types.mjs').VocabHit[]} */
  const rewrites = [];

  for (const rule of VOCAB_REWRITES) {
    const re = new RegExp(rule.pattern.source, rule.pattern.flags);
    /** @type {RegExpExecArray | null} */
    let match;
    while ((match = re.exec(text)) !== null) {
      rewrites.push({
        relPath,
        line: lineAt(text, match.index, bodyStartLine),
        token: match[0],
        action: rule.note,
      });
      text = `${text.slice(0, match.index)}${rule.replacement}${text.slice(match.index + match[0].length)}`;
      re.lastIndex = match.index + rule.replacement.length;
    }
  }

  /** @type {import('../ir/types.mjs').VocabHit[]} */
  const mentions = [];
  const seen = new Set();
  /** @type {RegExp[]} */
  const patterns = [
    /pantheon_[A-Za-z0-9_]+/g,
    ...DROPPED_TOOL_TOKENS.filter((token) => !token.startsWith('pantheon_')).map(
      (token) => new RegExp(`\\b${token}\\b`, 'g'),
    ),
  ];

  for (const pattern of patterns) {
    /** @type {RegExpExecArray | null} */
    let match;
    while ((match = pattern.exec(text)) !== null) {
      const line = lineAt(text, match.index, bodyStartLine);
      const key = `${line}:${match[0]}`;
      if (seen.has(key)) continue;
      seen.add(key);
      mentions.push({
        relPath,
        line,
        token: match[0],
        action: 'plugin-only tool mentioned in prose — kept verbatim, no target equivalent',
      });
    }
  }

  return { text, rewrites, mentions };
}
