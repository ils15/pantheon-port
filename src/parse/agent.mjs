/**
 * Agent frontmatter → normalised IR.
 *
 * The Pantheon agent dialect has at most eight top-level keys and no `model` /
 * `tools` key (the model comes from `routing.yml`). Optional keys may be
 * absent, `null`, nested maps or lists; all of those are accepted.
 *
 * @module parse/agent
 */

import { KNOWN_FRONTMATTER_KEYS, HOST_PERMISSION_KEYS } from '../vocab/tables.mjs';

/**
 * @typedef {{granted: boolean, restricted: boolean, patterns: string[]}} Decision
 */

/**
 * Interpret one permission value: `allow` / `deny` / boolean / pattern map.
 *
 * @param {unknown} value
 * @returns {Decision}
 */
export function readDecision(value) {
  if (value === undefined || value === null) {
    return { granted: false, restricted: false, patterns: [] };
  }
  if (value === true || value === 'allow') {
    return { granted: true, restricted: false, patterns: [] };
  }
  if (value === false || value === 'deny') {
    return { granted: false, restricted: false, patterns: [] };
  }
  if (typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value);
    const granted = entries.some(([, v]) => v === true || v === 'allow');
    return { granted, restricted: true, patterns: entries.map(([k]) => k) };
  }
  throw new Error(`unsupported permission value ${JSON.stringify(value)}`);
}

/**
 * Translate a `permission:` map into abstract capabilities. Unknown keys are
 * preserved in `pluginOnly` so nothing is dropped silently.
 *
 * @param {unknown} permission
 * @returns {{capabilities: import('../ir/types.mjs').AgentCapabilities, notes: string[], permissionKeys: string[]}}
 */
export function permissionToCapabilities(permission) {
  /** @type {import('../ir/types.mjs').AgentCapabilities} */
  const capabilities = {
    fsRead: false,
    fsWrite: false,
    execShell: false,
    netFetch: false,
    delegate: [],
    pluginOnly: [],
  };
  const notes = [];
  const permissionKeys = [];

  if (permission === undefined || permission === null) {
    return { capabilities, notes: ['no `permission` map: every tool is denied'], permissionKeys };
  }
  if (typeof permission !== 'object' || Array.isArray(permission)) {
    throw new Error(`permission must be a mapping, got ${Array.isArray(permission) ? 'array' : typeof permission}`);
  }

  const map = /** @type {Record<string, unknown>} */ (permission);
  for (const [key, value] of Object.entries(map)) {
    permissionKeys.push(key);

    if (key === 'task') {
      capabilities.delegate = readDelegateTargets(value);
      continue;
    }

    const capability = HOST_PERMISSION_KEYS[key];
    if (capability) {
      const decision = readDecision(value);
      if (decision.granted) capabilities[capability] = true;
      if (decision.restricted) {
        notes.push(
          `permission.${key} is a pattern map (${decision.patterns.join(', ') || 'empty'}) — Claude Code cannot express per-command/per-path grants; emitted as unrestricted ${capability}`,
        );
      }
      continue;
    }

    // Plugin-only (or genuinely unknown) permission key: keep it verbatim.
    // The per-agent drop is reported in PORTABILITY.md section (c), so no note
    // is produced here for the token itself.
    capabilities.pluginOnly.push(key);
  }

  if (capabilities.delegate.includes('*')) {
    notes.push('delegation wildcard granted (`task: "*": allow`) — target Agent tool cannot restrict targets');
  }

  return { capabilities, notes, permissionKeys };
}

/**
 * @param {unknown} value
 * @returns {string[]}
 */
function readDelegateTargets(value) {
  if (value === undefined || value === null) return [];
  if (value === true || value === 'allow') return ['*'];
  if (value === false || value === 'deny') return [];
  if (typeof value === 'object' && !Array.isArray(value)) {
    const targets = Object.entries(value)
      .filter(([k, v]) => k !== '*' && (v === true || v === 'allow'))
      .map(([k]) => k);
    const wildcard = Object.entries(value).some(([k, v]) => k === '*' && (v === true || v === 'allow'));
    if (wildcard) targets.push('*');
    return [...new Set(targets)].sort();
  }
  throw new Error(`unsupported task permission value ${JSON.stringify(value)}`);
}

/**
 * @param {unknown} mcpTools
 * @returns {Record<string, 'all'|string[]>}
 */
function readMcpTools(mcpTools) {
  if (mcpTools === undefined || mcpTools === null) return {};
  if (typeof mcpTools !== 'object' || Array.isArray(mcpTools)) {
    throw new Error(`mcp_tools must be a mapping, got ${Array.isArray(mcpTools) ? 'array' : typeof mcpTools}`);
  }
  /** @type {Record<string, 'all'|string[]>} */
  const out = {};
  for (const [server, value] of Object.entries(mcpTools)) {
    if (value === 'all' || value === true) {
      out[server] = 'all';
      continue;
    }
    if (value === null || value === undefined) {
      out[server] = [];
      continue;
    }
    if (Array.isArray(value)) {
      out[server] = value.map((v) => String(v));
      continue;
    }
    throw new Error(`mcp_tools.${server} must be "all" or a list, got ${typeof value}`);
  }
  return out;
}

/**
 * @param {unknown} skills
 * @returns {string[]}
 */
function readSkills(skills) {
  if (skills === undefined || skills === null) return [];
  if (typeof skills === 'string') return [skills];
  if (Array.isArray(skills)) return skills.map((s) => String(s));
  throw new Error(`skills must be a list, got ${typeof skills}`);
}

/**
 * Normalise `mode` for a target that has exactly one session prompt and
 * delegates everything else.
 *
 * Only a source `primary` maps to `primary` (it is the prompt the session
 * starts from). `all`, `subagent` and an absent mode all map to `subagent`:
 * `.claude/agents/` entries are reached through the `Agent` tool, so a dual-mode
 * source agent does not get to be a top-level prompt as well.
 *
 * @param {unknown} value
 * @returns {import('../ir/types.mjs').AgentMode}
 */
export function normalizeMode(value) {
  if (value === undefined || value === null) return 'subagent';
  if (value === 'primary') return 'primary';
  if (value === 'all' || value === 'subagent') return 'subagent';
  throw new Error(`unknown mode ${JSON.stringify(value)} (expected primary, all, subagent or absent)`);
}

/**
 * Source `scopes` (roster schema v2): the files an agent may write and the shell
 * patterns it may run. Kept as data; `null` when the source declares none.
 *
 * @param {unknown} value
 * @returns {{writeScope: string[], allowedShellPatterns: string[]}|null}
 */
function readScopes(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const list = (/** @type {unknown} */ entry) =>
    Array.isArray(entry) ? entry.filter((item) => typeof item === 'string') : [];
  const scopes = /** @type {Record<string, unknown>} */ (value);
  return { writeScope: list(scopes.write_scope), allowedShellPatterns: list(scopes.allowed_shell_patterns) };
}

/**
 * Build the normalised IR for one agent document.
 *
 * @param {import('./frontmatter.mjs').FrontmatterDocument} doc
 * @param {string} id agent id (file name without `.md`)
 * @returns {{ir: import('../ir/types.mjs').AgentIR, notes: string[]}}
 */
export function parseAgentDocument(doc, id) {
  const data = doc.data;
  const { capabilities, notes } = permissionToCapabilities(data.permission);

  /** @type {string[]} */
  const unknownKeys = Object.keys(data).filter((key) => !KNOWN_FRONTMATTER_KEYS.includes(key));

  /**
   * @type {import('../ir/types.mjs').AgentIR}
   */
  const ir = {
    id,
    name: typeof data.name === 'string' && data.name.trim() !== '' ? data.name : id,
    description: typeof data.description === 'string' ? data.description : '',
    mode: normalizeMode(data.mode),
    skills: readSkills(data.skills),
    capabilities,
    mcp: readMcpTools(data.mcp_tools),
    body: doc.body,
    bodyStartLine: doc.bodyStartLine,
    unknownKeys,
    suggestedModel: typeof data.suggested_model === 'string' ? data.suggested_model : null,
    scopes: readScopes(data.scopes),
  };

  if (data.reasoning_effort !== undefined && data.reasoning_effort !== null) {
    ir.reasoningEffort = String(data.reasoning_effort);
  }
  if (data.temperature !== undefined && data.temperature !== null) {
    const temperature = Number(data.temperature);
    if (!Number.isFinite(temperature)) {
      throw new Error(`${id}: temperature is not numeric (${JSON.stringify(data.temperature)})`);
    }
    ir.temperature = temperature;
  }

  return { ir, notes };
}
