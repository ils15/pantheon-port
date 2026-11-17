/**
 * Context-cost estimate shared by the reports that measure an auto-loaded file.
 *
 * It is an estimate, not a tokenizer count: no host publishes the exact ratio,
 * so the divisor is a named constant and every table says so. Kept in one place
 * so two reports cannot quote two different formulas.
 *
 * @module emit/context-cost
 */

import { CHARS_PER_TOKEN_ESTIMATE } from '../vocab/tables.mjs';

/**
 * @param {number} chars
 * @returns {number} estimated tokens, `round(chars / CHARS_PER_TOKEN_ESTIMATE)`
 */
export function estimateTokens(chars) {
  return Math.round(chars / CHARS_PER_TOKEN_ESTIMATE);
}

export { CHARS_PER_TOKEN_ESTIMATE };
