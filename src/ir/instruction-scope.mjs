/**
 * Which agents an instruction file reaches, as the source pack decides it
 * (`scripts/build-agents-md.mjs`): `agents: ["*"]`, or no selector at all,
 * makes it shared; an explicit list scopes it to those agents; a selector that
 * is not a list, or an `applyTo` without `agents`, reaches no one (fail closed).
 *
 * The filters below are what every emitter uses instead of guessing from the
 * file name.
 */

/** @typedef {{file: string, agents?: string[]}} ScopedInstruction  `agents` absent: legacy, shared */

/**
 * @param {Record<string, unknown>} data instruction frontmatter
 * @returns {string[]}
 */
export function instructionAgents(data) {
  const agents = data.agents;
  if (agents === undefined || agents === null) {
    return typeof data.applyTo === 'string' && data.applyTo.trim() !== '' ? [] : ['*'];
  }
  if (!Array.isArray(agents)) return [];
  return agents.filter((agent) => typeof agent === 'string' && agent.trim() !== '').map((agent) => agent.trim());
}

/**
 * @param {ScopedInstruction} instruction
 * @returns {boolean}
 */
export function isSharedInstruction(instruction) {
  return (instruction.agents ?? ['*']).includes('*');
}

/**
 * @template {ScopedInstruction} T
 * @param {T[]} instructions
 * @returns {T[]}
 */
export function sharedInstructions(instructions) {
  return instructions.filter(isSharedInstruction);
}

/**
 * @template {ScopedInstruction} T
 * @param {T[]} instructions
 * @returns {T[]}
 */
export function scopedInstructions(instructions) {
  return instructions.filter((instruction) => !isSharedInstruction(instruction));
}

/**
 * The scoped instructions one agent receives, in source order.
 *
 * @template {ScopedInstruction} T
 * @param {string} agentId
 * @param {T[]} instructions
 * @returns {T[]}
 */
export function instructionsFor(agentId, instructions) {
  return scopedInstructions(instructions).filter((instruction) => (instruction.agents ?? []).includes(agentId));
}

/**
 * Scoped instructions that no agent of this bundle receives.
 *
 * @template {ScopedInstruction} T
 * @param {T[]} instructions
 * @param {string[]} agentIds
 * @returns {T[]}
 */
export function orphanInstructions(instructions, agentIds) {
  return scopedInstructions(instructions).filter(
    (instruction) => !(instruction.agents ?? []).some((agent) => agentIds.includes(agent)),
  );
}
