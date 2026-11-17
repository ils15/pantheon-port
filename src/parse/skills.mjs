/**
 * Skill reader: `src/skills/<id>/SKILL.md` plus optional `references/*.md`.
 *
 * @module parse/skills
 */

import fs from 'node:fs';
import path from 'node:path';
import { parseDocument } from './frontmatter.mjs';

/**
 * @param {string} skillsDir
 * @returns {{ir: import('../ir/types.mjs').SkillIR, raw: string, files: {relPath: string, content: string}[], notes: string[]}[]}
 */
export function readSkills(skillsDir) {
  if (!fs.existsSync(skillsDir)) return [];

  const entries = fs
    .readdirSync(skillsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

  return entries.map((id) => {
    const dir = path.join(skillsDir, id);
    const skillFile = path.join(dir, 'SKILL.md');
    if (!fs.existsSync(skillFile)) {
      throw new Error(`skill ${id} has no SKILL.md`);
    }

    const raw = fs.readFileSync(skillFile, 'utf8');
    const doc = parseDocument(raw, skillFile);
    const notes = [];

    const references = [];
    const files = [];
    const refsDir = path.join(dir, 'references');
    if (fs.existsSync(refsDir) && fs.statSync(refsDir).isDirectory()) {
      for (const ref of fs.readdirSync(refsDir).sort()) {
        const full = path.join(refsDir, ref);
        if (!fs.statSync(full).isFile()) continue;
        references.push(ref);
        files.push({ relPath: `references/${ref}`, content: fs.readFileSync(full, 'utf8') });
      }
    }

    const extra = Object.keys(doc.data).filter((key) => key !== 'name' && key !== 'description');
    for (const key of extra) {
      notes.push(`skill ${id}: unexpected frontmatter key \`${key}\` copied verbatim`);
    }

    return {
      ir: {
        id,
        name: typeof doc.data.name === 'string' ? doc.data.name : id,
        description: typeof doc.data.description === 'string' ? doc.data.description : '',
        body: doc.body,
        bodyStartLine: doc.bodyStartLine,
        references,
      },
      raw,
      files,
      notes,
    };
  });
}
