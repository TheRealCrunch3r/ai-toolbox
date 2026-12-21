/**
 * 🧩 SKILLS suite — hermetic tests for skillsManager + the skillTools registrations.
 * Same isolation convention as toolsProvider.test.ts / updateReminderTools.test.ts: temp dataDir via
 * setDataDirOverride() in beforeAll, reset to undefined in afterAll — NEVER the developer's real home dir.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  getSkillsDir,
  isValidSkillName,
  listSkills,
  loadSkill,
  saveSkill,
  deleteSkill,
  formatSkillCatalogLine,
  SKILL_CATALOG_DESCRIPTION_LIMIT,
} from '../src/skillsManager.js';
import { registerSkillTools } from '../src/tools/skillTools.js';
import { setDataDirOverride } from '../src/dataDir.js';
import { resetSkillUsageForTurn, getSkillsUsedThisTurn, recordSkillUse } from '../src/skillUsageTracker.js';

let tmp: string | undefined;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-skills-'));
  setDataDirOverride(tmp);
});
afterAll(() => {
  setDataDirOverride(undefined); // never leak an override into other suites
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

// ==================== skillsManager ====================

describe('skillsManager — slug validation', () => {
  test('accepts lowercase slugs; rejects uppercase, leading hyphen, traversal, empty and over-long names', () => {
    expect(isValidSkillName('weekly-report')).toBe(true);
    expect(isValidSkillName('a')).toBe(true);
    expect(isValidSkillName('code_review2')).toBe(true);
    expect(isValidSkillName('Weekly')).toBe(false);
    expect(isValidSkillName('-leading')).toBe(false);
    expect(isValidSkillName('../evil')).toBe(false);
    expect(isValidSkillName('')).toBe(false);
    expect(isValidSkillName('a'.repeat(65))).toBe(false);
  });

  test('loadSkill/saveSkill/deleteSkill throw on invalid slugs (path traversal defense)', () => {
    expect(() => loadSkill('../evil')).toThrow(/Invalid skill name/);
    expect(() => saveSkill({ name: '..\\evil', description: 'x', instructions: 'y' })).toThrow(/Invalid skill name/);
    expect(() => deleteSkill('UPPER')).toThrow(/Invalid skill name/);
  });
});

describe('skillsManager — storage + round-trips', () => {
  // Wipe the shared temp skills dir before every test so each one seeds its own fixtures
  // and stays independent of run order (no leakage between tests).
  beforeEach(() => {
    fs.rmSync(getSkillsDir(), { recursive: true, force: true });
  });

  test('missing skills dir → empty list (no throw)', () => {
    expect(listSkills()).toEqual([]);
    expect(getSkillsDir()).toBe(path.join(tmp!, 'skills'));
  });

  test('saveSkill creates the folder + SKILL.md; loadSkill round-trips description and instructions', () => {
    const result = saveSkill({
      name: 'weekly-report',
      description: 'Format weekly status reports for the team.',
      instructions: '# Weekly report\n\n1. Summarize wins\n2. List blockers\n3. Next steps',
    });
    expect(result.created).toBe(true);
    expect(result.path).toBe(path.join(getSkillsDir(), 'weekly-report', 'SKILL.md'));
    expect(fs.existsSync(result.path)).toBe(true);

    const loaded = loadSkill('weekly-report');
    expect(loaded.name).toBe('weekly-report');
    expect(loaded.description).toBe('Format weekly status reports for the team.');
    expect(loaded.instructions).toContain('1. Summarize wins');
    expect(loaded.instructions).toContain('3. Next steps');
  });

  test('frontmatter name is informational only — folder slug is canonical', () => {
    fs.mkdirSync(path.join(getSkillsDir(), 'real-slug'), { recursive: true });
    fs.writeFileSync(
      path.join(getSkillsDir(), 'real-slug', 'SKILL.md'),
      '---\nname: different-name\ndescription: info\n---\n\nDo the thing.',
      'utf-8',
    );
    const loaded = loadSkill('real-slug');
    expect(loaded.name).toBe('real-slug');
    expect(loaded.description).toBe('info');
    expect(loaded.instructions).toBe('Do the thing.');
  });

  test('skill without frontmatter → empty description, whole file is instructions', () => {
    fs.mkdirSync(path.join(getSkillsDir(), 'bare-skill'), { recursive: true });
    fs.writeFileSync(path.join(getSkillsDir(), 'bare-skill', 'SKILL.md'), 'Just instructions, no frontmatter.\nLine two.', 'utf-8');
    const loaded = loadSkill('bare-skill');
    expect(loaded.description).toBe('');
    expect(loaded.instructions).toBe('Just instructions, no frontmatter.\nLine two.');
  });

  test('unclosed frontmatter block → stray "---" opener stripped, no trusted metadata', () => {
    fs.mkdirSync(path.join(getSkillsDir(), 'unclosed-skill'), { recursive: true });
    fs.writeFileSync(
      path.join(getSkillsDir(), 'unclosed-skill', 'SKILL.md'),
      '---\nname: foo\ndescription: bar\nDo the thing.',
      'utf-8',
    );
    const loaded = loadSkill('unclosed-skill');
    expect(loaded.description).toBe(''); // unclosed block → metadata not trusted
    expect(loaded.instructions).toBe('name: foo\ndescription: bar\nDo the thing.'); // opener line stripped, rest preserved
  });

  test('saveSkill refuses to overwrite an existing skill unless overwrite=true', () => {
    saveSkill({ name: 'weekly-report', description: 'Old desc', instructions: 'Old instructions' });
    expect(() => saveSkill({ name: 'weekly-report', description: 'x', instructions: 'y' })).toThrow(/already exists/);
    const replaced = saveSkill({ name: 'weekly-report', description: 'New desc', instructions: 'New instructions', overwrite: true });
    expect(replaced.created).toBe(false);
    expect(loadSkill('weekly-report').description).toBe('New desc');
  });

  test('deleteSkill removes SKILL.md (and the now-empty folder); deleting a missing skill reports deleted=false', () => {
    saveSkill({ name: 'bare-skill', description: 'b', instructions: 'b' });
    const removed = deleteSkill('bare-skill');
    expect(removed.deleted).toBe(true);
    expect(fs.existsSync(path.join(getSkillsDir(), 'bare-skill'))).toBe(false);

    const missing = deleteSkill('never-existed');
    expect(missing.deleted).toBe(false);
  });

  test('deleteSkill never destroys extra files in a skill folder — only SKILL.md goes', () => {
    saveSkill({ name: 'keep-folder', description: 'k', instructions: 'k' });
    fs.writeFileSync(path.join(getSkillsDir(), 'keep-folder', 'notes.txt'), 'user data', 'utf-8');
    const removed = deleteSkill('keep-folder');
    expect(removed.deleted).toBe(true);
    expect(fs.existsSync(path.join(getSkillsDir(), 'keep-folder', 'SKILL.md'))).toBe(false);
    expect(fs.readFileSync(path.join(getSkillsDir(), 'keep-folder', 'notes.txt'), 'utf-8')).toBe('user data');
  });

  test('loadSkill on a missing skill throws a not-found error', () => {
    expect(() => loadSkill('nope')).toThrow(/not found/i);
  });

  test('listSkills sorts by name and skips dirs without a readable SKILL.md or an invalid slug', () => {
    saveSkill({ name: 'weekly-report', description: 'W', instructions: 'w' });
    saveSkill({ name: 'alpha', description: 'A', instructions: 'a' });
    fs.mkdirSync(path.join(getSkillsDir(), 'empty-dir'), { recursive: true }); // no SKILL.md → skipped
    fs.mkdirSync(path.join(getSkillsDir(), 'My Skill'), { recursive: true }); // invalid slug → skipped
    const names = listSkills().map((s) => s.name);
    expect(names).toEqual(['alpha', 'weekly-report']);
  });
});

describe('skillsManager — catalog line formatting', () => {
  test('plain line, missing description fallback, newline flattening and 160-char truncation', () => {
    expect(formatSkillCatalogLine({ name: 'a', description: 'Does things', path: '', updatedAt: '' })).toBe('- a: Does things');
    expect(formatSkillCatalogLine({ name: 'b', description: '', path: '', updatedAt: '' })).toBe('- b: (no description)');
    expect(formatSkillCatalogLine({ name: 'c', description: 'line one\n  line   two', path: '', updatedAt: '' })).toBe('- c: line one line two');
    const long = formatSkillCatalogLine({ name: 'd', description: 'x'.repeat(300), path: '', updatedAt: '' });
    expect(long).toBe(`- d: ${'x'.repeat(SKILL_CATALOG_DESCRIPTION_LIMIT - 1)}…`);
    expect(long.length).toBe(2 + 1 + 1 + 1 + SKILL_CATALOG_DESCRIPTION_LIMIT);
  });

  test('truncation never splits a surrogate pair at the cut boundary', () => {
    // Emoji sits exactly where the 159-char cut would fall mid-pair
    const desc = 'a'.repeat(SKILL_CATALOG_DESCRIPTION_LIMIT - 2) + '😀' + ' tail';
    const line = formatSkillCatalogLine({ name: 'e', description: desc, path: '', updatedAt: '' });
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(line)).toBe(false); // no lone high surrogate
    expect(line.endsWith('…')).toBe(true);
  });
});

// ==================== skillTools registrations ====================

type AnyTool = { name?: string; implementation?: (params: Record<string, unknown>) => Promise<unknown> };

describe('skillTools — registrations', () => {
  // The storage suite above leaves real-slug/weekly-report folders in the shared temp dir — reset per test
  // so the tool-level assertions below are deterministic regardless of run order.
  beforeEach(() => {
    fs.rmSync(getSkillsDir(), { recursive: true, force: true });
    saveSkill({ name: 'weekly-report', description: 'New desc', instructions: 'Do the weekly thing.' });
  });

  test('registers exactly list_skills, load_skill, manage_skills in that order', () => {
    const tools = registerSkillTools({} as never) as AnyTool[];
    expect(tools.map((t) => t.name)).toEqual(['list_skills', 'load_skill', 'manage_skills']);
    for (const t of tools) expect(typeof t.implementation).toBe('function');
  });

  test('list_skills on the suite fixtures → success + count + catalog lines', async () => {
    const [listSkillsTool] = registerSkillTools({} as never) as AnyTool[];
    const out = (await listSkillsTool!.implementation!({})) as Record<string, unknown>;
    expect(out.success).toBe(true);
    expect(out.count).toBe(1); // weekly-report survived the delete tests
    const skills = out.skills as Array<Record<string, unknown>>;
    expect(skills[0].name).toBe('weekly-report');
    expect(skills[0].catalog_line).toBe('- weekly-report: New desc');
  });

  test('manage_skills create — missing description/instructions is rejected', async () => {
    const [, , manage] = registerSkillTools({} as never) as AnyTool[];
    const out = (await manage!.implementation!({ action: 'create', name: 'fresh-skill' })) as Record<string, unknown>;
    expect(out.success).toBe(false);
    expect(String(out.error)).toMatch(/requires both description and instructions/);
  });

  test('manage_skills create → success; duplicate create without overwrite fails', async () => {
    const [, , manage] = registerSkillTools({} as never) as AnyTool[];
    const created = (await manage!.implementation!({
      action: 'create',
      name: 'fresh-skill',
      description: 'A brand-new skill.',
      instructions: 'Step 1. Step 2.',
    })) as Record<string, unknown>;
    expect(created.success).toBe(true);
    expect((created.data as Record<string, unknown>).created).toBe(true);

    const dupe = (await manage!.implementation!({
      action: 'create',
      name: 'fresh-skill',
      description: 'Another one.',
      instructions: 'Other.',
    })) as Record<string, unknown>;
    expect(dupe.success).toBe(false);
    expect(String(dupe.error)).toMatch(/already exists/);
  });

  test('manage_skills update — needs at least one field; merges and keeps missing fields', async () => {
    const [, load, manage] = registerSkillTools({} as never) as AnyTool[];
    const seeded = (await manage!.implementation!({
      action: 'create', name: 'fresh-skill', description: 'A brand-new skill.', instructions: 'Step 1. Step 2.',
    })) as Record<string, unknown>;
    expect(seeded.success).toBe(true);

    const empty = (await manage!.implementation!({ action: 'update', name: 'fresh-skill' })) as Record<string, unknown>;
    expect(empty.success).toBe(false);
    expect(String(empty.error)).toMatch(/at least one/);

    const merged = (await manage!.implementation!({ action: 'update', name: 'fresh-skill', instructions: 'Revised step 1.' })) as Record<string, unknown>;
    expect(merged.success).toBe(true);
    const after = (await load!.implementation!({ name: 'fresh-skill' })) as { success?: boolean; data?: Record<string, unknown> };
    expect(after.success).toBe(true);
    expect(after.data!.description).toBe('A brand-new skill.'); // preserved
    expect(after.data!.instructions).toBe('Revised step 1.'); // replaced
  });

  test('manage_skills update on a missing skill → error envelope (not a throw)', async () => {
    const [, , manage] = registerSkillTools({} as never) as AnyTool[];
    const out = (await manage!.implementation!({ action: 'update', name: 'ghost', description: 'x' })) as Record<string, unknown>;
    expect(out.success).toBe(false);
    expect(String(out.error)).toMatch(/not found/i);
  });

  test('manage_skills delete refuses without confirm=true, then succeeds with it', async () => {
    const [list, , manage] = registerSkillTools({} as never) as AnyTool[];
    const seeded = (await manage!.implementation!({
      action: 'create', name: 'fresh-skill', description: 'A brand-new skill.', instructions: 'Step 1. Step 2.',
    })) as Record<string, unknown>;
    expect(seeded.success).toBe(true);

    const refused = (await manage!.implementation!({ action: 'delete', name: 'fresh-skill' })) as Record<string, unknown>;
    expect(refused.success).toBe(false);
    expect(String(refused.error)).toMatch(/confirm=true/);

    const done = (await manage!.implementation!({ action: 'delete', name: 'fresh-skill', confirm: true })) as Record<string, unknown>;
    expect(done.success).toBe(true);
    expect((done.data as Record<string, unknown>).deleted).toBe(true);

    const after = (await list!.implementation!({})) as Record<string, unknown>;
    expect(after.count).toBe(1); // only weekly-report remains
  });

  test('load_skill on a missing skill → error envelope', async () => {
    const [, load] = registerSkillTools({} as never) as AnyTool[];
    const out = (await load!.implementation!({ name: 'does-not-exist' })) as Record<string, unknown>;
    expect(out.success).toBe(false);
    expect(String(out.error)).toMatch(/not found/i);
  });
});

// ==================== skill-used indicator (21.12): per-turn dedup ====================

describe('skill-used indicator — per-turn dedup', () => {
  // Tracker is module-level state — reset per test so assertions are order-independent.
  beforeEach(() => {
    fs.rmSync(getSkillsDir(), { recursive: true, force: true });
    resetSkillUsageForTurn();
  });

  test('first load_skill of a skill carries skillUsedNotice; repeat load in the same turn stays silent', async () => {
    saveSkill({ name: 'weekly-report', description: 'd', instructions: 'i' });
    const [, load] = registerSkillTools({} as never) as AnyTool[];
    const first = (await load!.implementation!({ name: 'weekly-report' })) as Record<string, unknown>;
    expect(first.success).toBe(true);
    expect(String(first.skillUsedNotice)).toMatch(/Skill used: weekly-report/);
    const second = (await load!.implementation!({ name: 'weekly-report' })) as Record<string, unknown>;
    expect(second.success).toBe(true);
    expect(second.skillUsedNotice).toBeUndefined();
    expect(getSkillsUsedThisTurn()).toEqual(['weekly-report']); // recorded once despite two loads
  });

  test('each skill gets its own first-use notice; resetSkillUsageForTurn re-arms the next turn', async () => {
    saveSkill({ name: 'weekly-report', description: 'd', instructions: 'i' });
    saveSkill({ name: 'code-review', description: 'd', instructions: 'i' });
    const [, load] = registerSkillTools({} as never) as AnyTool[];
    const a = (await load!.implementation!({ name: 'weekly-report' })) as Record<string, unknown>;
    const b = (await load!.implementation!({ name: 'code-review' })) as Record<string, unknown>;
    expect(a.skillUsedNotice).toBeDefined();
    expect(b.skillUsedNotice).toBeDefined();
    expect(getSkillsUsedThisTurn()).toEqual(['weekly-report', 'code-review']);

    resetSkillUsageForTurn(); // simulate the per-turn reset in promptPreprocessor
    const c = (await load!.implementation!({ name: 'weekly-report' })) as Record<string, unknown>;
    expect(c.skillUsedNotice).toBeDefined(); // re-armed for the new turn
  });

  test('failed load records no usage and carries no notice', async () => {
    const [, load] = registerSkillTools({} as never) as AnyTool[];
    const out = (await load!.implementation!({ name: 'ghost' })) as Record<string, unknown>;
    expect(out.success).toBe(false);
    expect(out.skillUsedNotice).toBeUndefined();
    expect(getSkillsUsedThisTurn()).toEqual([]);
  });

  test('recordSkillUse returns true only on the first call per name', () => {
    expect(recordSkillUse('x')).toBe(true);
    expect(recordSkillUse('x')).toBe(false);
    expect(recordSkillUse('y')).toBe(true);
  });
});