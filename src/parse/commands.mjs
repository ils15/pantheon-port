/**
 * Command and instruction readers.
 *
 * Commands carry a two-key frontmatter (`description`, `agent`); instructions
 * are plain markdown with an optional two-key frontmatter.
 *
 * @module parse/commands
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from './frontmatter.mjs';
import { instructionAgents } from '../ir/instruction-scope.mjs';

/**
 * @param {import('./frontmatter.mjs').FrontmatterDocument} doc
 * @param {string} id
 * @returns {{ir: import('../ir/types.mjs').CommandIR, notes: string[]}}
 */
export function parseCommandDocument(doc, id) {
  const data = doc.data;
  const notes = [];
  const agent = typeof data.agent === 'string' ? data.agent : '';
  const rawHint = data['argument-hint'];
  const argumentHint = typeof rawHint === 'string' ? rawHint : null;

  if (data.agent !== undefined && data.agent !== null && agent === '') {
    throw new Error(`${id}: command \`agent\` must be a string`);
  }
  if (rawHint !== undefined && rawHint !== null && argumentHint === null) {
    throw new Error(`${id}: command \`argument-hint\` must be a string`);
  }

  const unknownKeys = Object.keys(data).filter(
    (key) => key !== 'description' && key !== 'agent' && key !== 'argument-hint',
  );

  return {
    ir: {
      id,
      description: typeof data.description === 'string' ? data.description : '',
      agent,
      argumentHint,
      body: doc.body,
      bodyStartLine: doc.bodyStartLine,
      unknownKeys,
    },
    notes,
  };
}

/**
 * Read every command in a directory (sorted by file name).
 *
 * @param {string} dir
 * @returns {{ir: import('../ir/types.mjs').CommandIR, notes: string[]}[]}
 */
export function readCommands(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) => {
      const full = path.join(dir, file);
      const id = file.replace(/\.md$/, '');
      return parseCommandDocument(parseDocument(fs.readFileSync(full, 'utf8'), full), id);
    });
}

/**
 * Read instruction files (sorted by file name).
 *
 * @param {string} dir
 * @returns {{file: string, title: string, body: string}[]}
 */
export function readInstructions(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) => {
      const full = path.join(dir, file);
      const doc = parseDocument(fs.readFileSync(full, 'utf8'), full);
      const name = doc.data.name;
      const title = typeof name === 'string' && name.trim() !== '' ? name.trim() : file;
      // Targets that ship an instruction as a trigger-gated rule need a
      // description; it is read here so an emitter never has to derive one.
      const description = typeof doc.data.description === 'string' ? doc.data.description.trim() : '';
      return { file, title, description, agents: instructionAgents(doc.data), body: doc.body.replace(/^\n+/, '') };
    });
}
