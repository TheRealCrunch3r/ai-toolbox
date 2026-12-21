import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import type { PluginConfig } from '../config.js';
import { listSkills, loadSkill, saveSkill, deleteSkill, formatSkillCatalogLine } from '../skillsManager.js';
// 🧩 SKILL-USE (21.12, owner GO): per-turn dedup so the load_skill "skill used" in-chat notice fires
// at most once per skill per turn — pure in-memory module, no host/SDK dependency.
import { recordSkillUse } from '../skillUsageTracker.js';

// ==================== Typed Params Interfaces ====================

interface LoadSkillParams { name: string; }
interface ManageSkillsParams {
  action: 'create' | 'update' | 'delete';
  name: string;
  description?: string;
  instructions?: string;
  overwrite?: boolean;
  confirm?: boolean;
}

/** Helper for consistent error handling */
function handleError(error: unknown): { success: false; error: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { success: false, error: message };
}

export function registerSkillTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  // list_skills tool — catalog of all global skills (name + description, no instructions)
  tools.push(tool({
    name: 'list_skills',
    description: 'List all available global skills (name, description and last-update time). A skill is a reusable instruction set stored as <skills-dir>/<name>/SKILL.md. Use load_skill to fetch the full instructions of a matching skill before following them.',
    parameters: {},
    // SDK requires async implementation
    implementation: async () => {
      try {
        const skills = listSkills();
        return { success: true, count: skills.length, skills: skills.map(s => ({ name: s.name, description: s.description, updatedAt: s.updatedAt, catalog_line: formatSkillCatalogLine(s) })) };
      } catch (error) {
        return handleError(error);
      }
    },
  }));

  // load_skill tool — progressive disclosure: fetch the full SKILL.md instructions on demand
  tools.push(tool({
    name: 'load_skill',
    description: 'Load the full instructions of one skill by its slug name (see list_skills). Follow the returned instructions whenever the current task matches the skill. Skills are global and persist across projects.',
    parameters: {
      name: z.string().describe('The skill slug, e.g. "code-review" (lowercase letters, digits, hyphens, underscores; see list_skills)'),
    },
    // SDK requires async implementation
    implementation: async ({ name }: LoadSkillParams) => { // typed params
      try {
        const skill = loadSkill(name);
        // 🧩 SKILL-USE (21.12, owner GO): first successful load of this skill in the current turn → ride a
        // model-mediated in-chat notice on the result (same channel as UPDATE-ANNOUNCE, no config/schema change);
        // repeat loads of the same skill within one turn stay silent (dedup lives in skillUsageTracker).
        // Known/accepted edge (code review 21.12): if drainActiveToolTurns() TIMES OUT in preprocessInner, an
        // in-flight load from the previous turn can record after resetSkillUsageForTurn() — worst case one
        // suppressed/early notice line; same bounded-drain tradeoff as the TokenStats reset. Do not "fix".
        const firstThisTurn = recordSkillUse(skill.name);
        const result: Record<string, unknown> = { success: true, data: { name: skill.name, description: skill.description, instructions: skill.instructions, updatedAt: skill.updatedAt, path: skill.path } };
        if (firstThisTurn) {
          result.skillUsedNotice = `The user should be able to see that skill(s) were used. Add ONE short line to your reply, in the reply language, listing ALL skills used this turn comma-separated on that single line — e.g.: 🧩 Skill used: ${skill.name}`;
        }
        return result;
      } catch (error) {
        return handleError(error);
      }
    },
  }));

  // manage_skills tool — create / update / delete skills (delete requires confirm=true)
  tools.push(tool({
    name: 'manage_skills',
    description: 'Create, update or delete a global skill. Skill names are slugs (lowercase letters, digits, hyphens, underscores; max 64 chars). "create" fails if the skill already exists; "update" merges the provided fields into the existing SKILL.md; "delete" requires confirm=true. Only use this when the user explicitly asks to save or change a skill.',
    parameters: {
      action: z.enum(['create', 'update', 'delete']).describe('Operation to perform on the skill'),
      name: z.string().describe('The skill slug, e.g. "weekly-report"'),
      description: z.string().optional().describe('One-line description shown in the per-turn skill catalog (required for "create")'),
      instructions: z.string().optional().describe('Full Markdown instructions body of the skill (required for "create")'),
      overwrite: z.boolean().optional().describe('Set true to replace an existing skill on "create" (default false)'),
      confirm: z.boolean().optional().describe('MANDATORY for "delete": must be true to actually delete the skill'),
    },
    // SDK requires async implementation
    implementation: async ({ action, name, description, instructions, overwrite, confirm }: ManageSkillsParams) => { // typed params
      try {
        if (action === 'delete') {
          if (confirm !== true) {
            return { success: false, error: `Refusing to delete skill '${name}' without confirm=true. Ask the user for explicit confirmation first.` };
          }
          const result = deleteSkill(name);
          return { success: true, data: { action, name, deleted: result.deleted, path: result.path } };
        }

        if (action === 'create') {
          if (!description || !instructions) {
            return { success: false, error: 'action "create" requires both description and instructions.' };
          }
          const result = saveSkill({ name, description, instructions, overwrite: overwrite === true });
          return { success: true, data: { action, name, created: result.created, path: result.path } };
        }

        // action === 'update'
        if (description === undefined && instructions === undefined) {
          return { success: false, error: 'action "update" requires at least one of description or instructions.' };
        }
        const existing = loadSkill(name); // throws when the skill does not exist
        const result = saveSkill({
          name,
          description: description ?? existing.description,
          instructions: instructions ?? existing.instructions,
          overwrite: true,
        });
        return { success: true, data: { action, name, updated: true, path: result.path } };
      } catch (error) {
        return handleError(error);
      }
    },
  }));

  return tools;
}