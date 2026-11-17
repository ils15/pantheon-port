/**
 * Instruction heading rule, shared by every target that turns an instruction
 * file into a heading.
 *
 * The id is the file name with its extension removed **entirely**:
 * `.instructions.md` goes as a whole — `## agent-return-format`, never
 * `## agent-return-format.instructions` — and a plain `.md` file loses only that
 * suffix. Kept in its own module so two emitters cannot drift into two heading
 * rules for the same source file.
 *
 * @module emit/instruction-id
 */

/**
 * @param {string} file source instruction file name
 * @returns {string}
 */
export function instructionId(file) {
  return file.replace(/\.instructions\.md$/, '').replace(/\.md$/, '');
}
