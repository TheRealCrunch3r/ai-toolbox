/**
 * Skills — global, user-authored skill folders (SKILL.md) with progressive disclosure.
 *
 * Storage layout (per-user, cross-project):
 *   <getDataDir()>/skills/<name>/SKILL.md
 *
 * Each SKILL.md is a small Markdown file with an optional YAML-ish frontmatter block:
 *   ---
 *   name: my-skill
 *   description: One-line summary shown in the per-turn catalog.
 *   ---
 *
 *   <free-form instructions the model should follow when the skill matches>
 *
 * The folder name (slug) is the canonical skill identity; a frontmatter `name:` is
 * informational only and never overrides it. The catalog (name + description) is injected
 * into every turn by the prompt preprocessor; the full instructions are loaded on demand
 * via the load_skill tool.
 *
 * The bundled starter library (<extension root>/Skills) is auto-seeded into this dir on
 * first use (see seedStarterSkills()/maybeSeedStarterSkills()) — never overwriting an
 * existing SKILL.md. In the hub package the library ships as a single Skills/Skills.zip
 * (128-file hub limit) — seeding extracts it transparently; loose folders and zip may mix.
 */

import * as fs from 'fs';
import * as path from 'path';
import { unzipSync } from 'fflate';
import { getDataDir } from './dataDir.js';

/** Canonical skill folder-name slug: lowercase letters, digits, hyphens, underscores (max 64 chars, must start alnum). */
export const SKILL_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

/** Maximum description length used for the per-turn catalog line (longer values get truncated with an ellipsis). */
export const SKILL_CATALOG_DESCRIPTION_LIMIT = 160;

export interface SkillInfo {
  /** Canonical slug = folder name. */
  name: string;
  /** One-line description from the frontmatter (empty string when absent/unparseable). */
  description: string;
  /** Absolute path of the SKILL.md file. */
  path: string;
  /** ISO timestamp of the SKILL.md file's last modification. */
  updatedAt: string;
}

export interface SkillContent extends SkillInfo {
  /** Full instructions body (everything after the frontmatter block). */
  instructions: string;
}

export interface SaveSkillInput {
  name: string;
  description?: string;
  instructions?: string;
  /** When false/absent, saving over an existing skill throws. */
  overwrite?: boolean;
}

/** Absolute path of the global skills root directory. */
export function getSkillsDir(): string {
  return path.join(getDataDir(), 'skills');
}

export function isValidSkillName(name: string): boolean {
  return typeof name === 'string' && SKILL_NAME_RE.test(name);
}

/**
 * Resolve + validate the SKILL.md path for a skill name. Throws on invalid slug or any
 * attempt to escape the skills root (defense-in-depth on top of the slug regex).
 */
function resolveSkillFilePath(name: string): string {
  if (!isValidSkillName(name)) {
    throw new Error(
      `Invalid skill name '${name}' — use 1-64 characters: lowercase letters, digits, hyphens and underscores; must start with a letter or digit.`
    );
  }
  const skillsDir = path.resolve(getSkillsDir());
  const target = path.resolve(skillsDir, name, 'SKILL.md');
  if (!target.startsWith(skillsDir + path.sep)) {
    throw new Error(`Rejected skill path for '${name}': resolved outside the skills directory.`);
  }
  return target;
}

/** Parse a SKILL.md file. Frontmatter is optional; without it the whole file is the instructions body. */
function parseSkillMarkdown(raw: string): { description: string; instructions: string } {
  const lines = raw.split(/\r?\n/);
  let description = '';
  let bodyStart = 0;
  if (lines[0] !== undefined && lines[0].trim() === '---') {
    let closed = false;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].trim() === '---') {
        bodyStart = i + 1;
        closed = true;
        break;
      }
      const m = /^([A-Za-z_-]+):\s*(.*)$/.exec(lines[i]);
      if (m && m[1].toLowerCase() === 'description' && m[2].trim()) {
        description = m[2].trim();
      }
    }
    if (!closed) {
      // Unclosed frontmatter block: degrade gracefully — drop only the stray '---' opener line
      // (never leak it into the instructions as a markdown thematic break) and trust no metadata.
      description = '';
      bodyStart = 1;
    }
  }
  const instructions = lines.slice(bodyStart).join('\n').trim();
  return { description, instructions };
}

/** Serialize name/description/instructions into SKILL.md content. */
function serializeSkillMarkdown(name: string, description: string, instructions: string): string {
  const desc = (description ?? '').replace(/\r?\n/g, ' ').trim();
  return `---\nname: ${name}\ndescription: ${desc}\n---\n\n${(instructions ?? '').trim()}\n`;
}

/**
 * Marker file recording that the bundled starter library was seeded into this skills dir.
 * Its presence makes seeding a once-per-data-dir event: user deletions afterwards stay deleted.
 */
const STARTER_SEED_MARKER = '.starter-seeded.json';

/** Bundled-library zip (hub-package layout): <source>/Skills.zip with '<slug>/SKILL.md' entries. */
const STARTER_ZIP_NAME = 'Skills.zip';

export interface StarterSeedResult {
  /** Starter slugs copied into the skills dir by this call. */
  seeded: string[];
  /** Starter slugs skipped because a SKILL.md already exists there (never overwritten). */
  skipped: string[];
  /** True when a seed marker already existed — nothing was attempted. */
  alreadySeeded: boolean;
}

/** Bundled starter-library root: <extension root>/Skills (repo root in dev, installed extension root after `lms push`). */
function getBundledStarterSkillsDir(): string {
  return path.resolve(__dirname, '..', 'Skills');
}

/**
 * Seed the bundled starter library into the global skills dir, once per data dir.
 * Two bundle layouts are supported: loose folders <source>/<slug>/SKILL.md (dev repo)
 * and a single <source>/Skills.zip with '<slug>/SKILL.md' entries (hub package — loose
 * files would blow the 128-file hub limit). Loose folders win; the zip fills gaps.
 * Only missing SKILL.md files are seeded — an existing target is never overwritten.
 * Missing/unreadable source, corrupt zip or per-file errors leave the seed marker
 * absent so a later listing retries; this function never throws into the catalog.
 */
export function seedStarterSkills(sourceDir?: string): StarterSeedResult {
  const source = sourceDir ?? getBundledStarterSkillsDir();
  const skillsDir = getSkillsDir();
  if (fs.existsSync(path.join(skillsDir, STARTER_SEED_MARKER))) {
    return { seeded: [], skipped: [], alreadySeeded: true };
  }
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(source, { withFileTypes: true });
  } catch {
    return { seeded: [], skipped: [], alreadySeeded: false }; // bundled dir missing/unreadable -> retry next listing
  }
  const seeded: string[] = [];
  const skipped: string[] = [];
  let failed = false;
  try {
    fs.mkdirSync(skillsDir, { recursive: true });
  } catch {
    return { seeded, skipped, alreadySeeded: false };
  }
  // Collect starter packs (slug -> SKILL.md bytes) from loose folders first (dev-repo layout).
  const packs = new Map<string, Uint8Array>();
  for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !isValidSkillName(entry.name)) continue;
    const sourceFile = path.join(source, entry.name, 'SKILL.md');
    if (!fs.existsSync(sourceFile)) continue;
    try {
      packs.set(entry.name, new Uint8Array(fs.readFileSync(sourceFile)));
    } catch {
      failed = true; // unreadable source file -> no marker, retry next listing
    }
  }
  // Zip bundle (hub-package layout): the slug guard doubles as a path-traversal guard
  // ('../' and nested paths never match '<slug>/SKILL.md'). Backslash separators are
  // normalized (PowerShell's Compress-Archive writes them on some hosts).
  const zipPath = path.join(source, STARTER_ZIP_NAME);
  if (fs.existsSync(zipPath)) {
    try {
      const unzipped = unzipSync(new Uint8Array(fs.readFileSync(zipPath)));
      const zipPacks = new Map<string, Uint8Array>();
      for (const [rawName, data] of Object.entries(unzipped)) {
        const name = rawName.replace(/\\/g, '/');
        const parts = name.split('/');
        if (parts.length !== 2 || parts[1] !== 'SKILL.md') continue;
        if (!isValidSkillName(parts[0])) continue;
        if (!zipPacks.has(parts[0])) zipPacks.set(parts[0], data);
      }
      for (const [slug, data] of [...zipPacks.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (!packs.has(slug)) packs.set(slug, data); // loose folders win over the zip
      }
    } catch {
      failed = true; // corrupt/unreadable zip -> no marker, retry next listing
    }
  }
  for (const [slug, data] of [...packs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const targetFile = path.join(skillsDir, slug, 'SKILL.md');
    if (fs.existsSync(targetFile)) {
      skipped.push(slug);
      continue;
    }
    try {
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.writeFileSync(targetFile, data);
      seeded.push(slug);
    } catch {
      failed = true; // leave the marker absent so a later listing retries the rest
    }
  }
  if (!failed) {
    try {
      fs.writeFileSync(
        path.join(skillsDir, STARTER_SEED_MARKER),
        JSON.stringify({ seededAt: new Date().toISOString(), source, seeded, skipped }, null, 2) + '\n',
        'utf-8',
      );
    } catch {
      /* marker failure is non-fatal — existence checks keep re-seeding idempotent */
    }
  }
  return { seeded, skipped, alreadySeeded: false };
}

/**
 * Auto-seed hook for listSkills(). Disabled under jest (hermetic suites use explicit
 * seedStarterSkills() calls against fixture sources) and by AI_TOOLBOX_SEED_STARTER_SKILLS=0.
 */
function maybeSeedStarterSkills(): void {
  if (process.env.JEST_WORKER_ID !== undefined) return;
  if (process.env.AI_TOOLBOX_SEED_STARTER_SKILLS === '0') return;
  try {
    seedStarterSkills();
  } catch {
    /* seeding must never break the catalog */
  }
}

/**
 * List all skills in the global skills directory. Missing directory or unreadable entries
 * are skipped silently; results are sorted by name.
 */
export function listSkills(): SkillInfo[] {
  maybeSeedStarterSkills();
  const skillsDir = getSkillsDir();
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(skillsDir, { withFileTypes: true });
  } catch {
    return []; // no skills dir yet / unreadable → empty catalog
  }
  const skills: SkillInfo[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // Only slug-valid folders can ever be loaded/managed — skip anything else so the
    // catalog never lists a skill that load_skill would reject with "Invalid skill name".
    if (!isValidSkillName(entry.name)) continue;
    const file = path.join(skillsDir, entry.name, 'SKILL.md');
    try {
      const raw = fs.readFileSync(file, 'utf-8');
      const { description } = parseSkillMarkdown(raw);
      const stat = fs.statSync(file);
      skills.push({ name: entry.name, description, path: file, updatedAt: stat.mtime.toISOString() });
    } catch {
      // directory without readable SKILL.md → skip
    }
  }
  skills.sort((a, b) => a.name.localeCompare(b.name));
  return skills;
}

/** Load one skill's full content. Throws when the name is invalid or the skill does not exist. */
export function loadSkill(name: string): SkillContent {
  const file = resolveSkillFilePath(name);
  if (!fs.existsSync(file)) {
    throw new Error(`Skill not found: '${name}' — use list_skills to see available skills.`);
  }
  const raw = fs.readFileSync(file, 'utf-8');
  const { description, instructions } = parseSkillMarkdown(raw);
  const stat = fs.statSync(file);
  return { name, description, path: file, updatedAt: stat.mtime.toISOString(), instructions };
}

/** Create or (with overwrite=true) replace a skill. Returns the written path and whether it was newly created. */
export function saveSkill(input: SaveSkillInput): { path: string; created: boolean } {
  const file = resolveSkillFilePath(input.name);
  const exists = fs.existsSync(file);
  if (exists && !input.overwrite) {
    throw new Error(`Skill '${input.name}' already exists — pass overwrite=true (or use action 'update') to replace it.`);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, serializeSkillMarkdown(input.name, input.description ?? '', input.instructions ?? ''), 'utf-8');
  return { path: file, created: !exists };
}

/**
 * Delete a skill: removes its SKILL.md and, best-effort, the folder when nothing else
 * lives in it. Extra user files dropped into a skill folder are NEVER destroyed.
 * Returns whether a SKILL.md was deleted.
 */
export function deleteSkill(name: string): { deleted: boolean; path: string } {
  const file = resolveSkillFilePath(name);
  const dir = path.dirname(file);
  if (!fs.existsSync(file)) {
    return { deleted: false, path: file };
  }
  fs.rmSync(file, { force: true });
  try {
    if (fs.readdirSync(dir).length === 0) {
      fs.rmdirSync(dir); // only when the folder became empty — never wipe user data
    }
  } catch {
    // best effort — a leftover empty folder is harmless
  }
  return { deleted: true, path: file };
}

/**
 * One catalog line for prompt injection: `- name: description`.
 * The description is flattened to a single line and truncated; user content is NEVER translated.
 */
export function formatSkillCatalogLine(skill: SkillInfo): string {
  const flattened = (skill.description || '(no description)').replace(/\s+/g, ' ').trim();
  let desc = flattened;
  if (flattened.length > SKILL_CATALOG_DESCRIPTION_LIMIT) {
    desc = flattened.slice(0, SKILL_CATALOG_DESCRIPTION_LIMIT - 1).trimEnd();
    if (/[\uD800-\uDBFF]$/.test(desc)) {
      desc = desc.slice(0, -1); // never cut a surrogate pair in half (e.g. an emoji at the boundary)
    }
    desc += '…';
  }
  return `- ${skill.name}: ${desc}`;
}