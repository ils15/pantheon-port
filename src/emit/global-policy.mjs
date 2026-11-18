/**
 * Shared renderer for the per-target global-policy table.
 *
 * The data lives in `src/vocab/tables.mjs` (`GLOBAL_POLICY_BY_TARGET`) so the
 * five `PORTABILITY.md` files and the README cannot drift into five different
 * claims about what the host enforces.
 *
 * @module emit/global-policy
 */

import { GLOBAL_POLICY_BY_TARGET } from '../vocab/tables.mjs';

/**
 * @returns {string[]} markdown lines, table only (header, separator, rows)
 */
export function globalPolicyTableLines() {
  return [
    '| alvo | política global | estado |',
    '|---|---|---|',
    ...GLOBAL_POLICY_BY_TARGET.map((row) => `| ${row.target} | ${row.surface} | ${row.state} |`),
  ];
}
