/**
 * 🧩 STARTER-SEED suite — hermetic tests for seedStarterSkills() + the listSkills() auto-seed hook.
 * Same isolation convention as skills.test.ts: temp dataDir via setDataDirOverride() in beforeAll,
 * reset to undefined in afterAll — NEVER the developer's real home dir.
 * The auto-seed hook is disabled while JEST_WORKER_ID is set, so fixture sources are used
 * explicitly; one test lifts the guard to pin the hook itself against the real bundled Skills/.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { zipSync } from 'fflate';

import { getSkillsDir, isValidSkillName, listSkills, seedStarterSkills } from '../src/skillsManager.js';
import { setDataDirOverride } from '../src/dataDir.js';

const MARKER = '.starter-seeded.json';

/**
 * Expected packs for the default (dev-repo, loose-folder) source, derived by
 * walking ../Skills independently of seedStarterSkills(). Deliberately no
 * hardcoded pack count: adding a skill must not break this suite — a dropped
 * pack must. Zip-only packs are covered by the fixture tests below.
 */
function bundledStarterSlugs(): string[] {
  const bundled = path.resolve(__dirname, '..', 'Skills');
  return fs
    .readdirSync(bundled, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        isValidSkillName(entry.name) &&
        fs.existsSync(path.join(bundled, entry.name, 'SKILL.md')),
    )
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

let tmp: string | undefined;

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-seed-'));
  setDataDirOverride(tmp);
});
afterAll(() => {
  setDataDirOverride(undefined); // never leak an override into other suites
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  fs.rmSync(getSkillsDir(), { recursive: true, force: true });
});

/** Fixture starter source: 3 valid packs + an invalid-slug dir + a dir without SKILL.md + a stray file. */
function makeFixtureSource(): string {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-starter-src-'));
  const pack = (name: string, description: string) => {
    const dir = path.join(source, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'SKILL.md'),
      `---\nname: ${name}\ndescription: ${description}\n---\n\nInstructions for ${name}.`,
      'utf-8',
    );
  };
  pack('alpha', 'Alpha pack');
  pack('beta', 'Beta pack');
  pack('gamma', 'Gamma pack');
  const bad = path.join(source, 'Bad Slug');
  fs.mkdirSync(bad, { recursive: true });
  fs.writeFileSync(path.join(bad, 'SKILL.md'), 'invalid slug — must never seed', 'utf-8');
  fs.mkdirSync(path.join(source, 'nofile'), { recursive: true }); // no SKILL.md
  fs.writeFileSync(path.join(source, 'stray.txt'), 'not a skill', 'utf-8');
  return source;
}

/**
 * Zip-based starter source (hub-package layout): a single Skills.zip with
 * '<slug>/SKILL.md' entries plus junk that must never seed (invalid slug,
 * too-deep path, stray file, backslash-separated entry).
 */
function makeFixtureZipSource(): string {
  const source = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-starter-zip-'));
  const enc = (s: string) => new TextEncoder().encode(s);
  const entries: Record<string, Uint8Array> = {
    'alpha/SKILL.md': enc('---\nname: alpha\ndescription: Alpha pack\n---\n\nInstructions for alpha.'),
    'beta/SKILL.md': enc('---\nname: beta\ndescription: Beta pack\n---\n\nInstructions for beta.'),
    'gamma/SKILL.md': enc('---\nname: gamma\ndescription: Gamma pack\n---\n\nInstructions for gamma.'),
    'eps\\SKILL.md': enc('backslash-separated entry — normalized to eps/SKILL.md'),
    'Bad Slug/SKILL.md': enc('invalid slug — must never seed'),
    'deep/nested/SKILL.md': enc('too deep — must never seed'),
    'stray.txt': enc('not a skill'),
  };
  fs.writeFileSync(path.join(source, 'Skills.zip'), zipSync(entries, { level: 6 }));
  return source;
}

describe('seedStarterSkills', () => {
  test('seeds only valid folders with a SKILL.md, sorted, and the catalog then lists them', () => {
    const source = makeFixtureSource();
    const result = seedStarterSkills(source);
    expect(result.alreadySeeded).toBe(false);
    expect(result.seeded).toEqual(['alpha', 'beta', 'gamma']);
    expect(result.skipped).toEqual([]);
    expect(listSkills().map((s) => s.name)).toEqual(['alpha', 'beta', 'gamma']);
    expect(fs.readFileSync(path.join(getSkillsDir(), 'alpha', 'SKILL.md'), 'utf-8')).toContain('Alpha pack');
    expect(fs.existsSync(path.join(getSkillsDir(), MARKER))).toBe(true);
  });

  test('never overwrites an existing SKILL.md — reports it as skipped', () => {
    const source = makeFixtureSource();
    fs.mkdirSync(path.join(getSkillsDir(), 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(getSkillsDir(), 'alpha', 'SKILL.md'), 'MY OWN ALPHA', 'utf-8');

    const result = seedStarterSkills(source);
    expect(result.seeded).toEqual(['beta', 'gamma']);
    expect(result.skipped).toEqual(['alpha']);
    expect(fs.readFileSync(path.join(getSkillsDir(), 'alpha', 'SKILL.md'), 'utf-8')).toBe('MY OWN ALPHA');
  });

  test('idempotent once seeded — a user-deleted starter stays deleted', () => {
    const source = makeFixtureSource();
    seedStarterSkills(source);
    fs.rmSync(path.join(getSkillsDir(), 'beta'), { recursive: true, force: true });

    const again = seedStarterSkills(source);
    expect(again.alreadySeeded).toBe(true);
    expect(again.seeded).toEqual([]);
    expect(fs.existsSync(path.join(getSkillsDir(), 'beta', 'SKILL.md'))).toBe(false);
  });

  test('missing source: no throw, nothing seeded, no marker (retries next listing)', () => {
    const result = seedStarterSkills(path.join(os.tmpdir(), 'atb-no-such-starter-src'));
    expect(result).toEqual({ seeded: [], skipped: [], alreadySeeded: false });
    expect(fs.existsSync(path.join(getSkillsDir(), MARKER))).toBe(false);
  });

  test('default source seeds every bundled Skills/ pack exactly once', () => {
    const expected = bundledStarterSlugs();
    expect(expected.length).toBeGreaterThan(0); // helper must not silently find nothing
    const result = seedStarterSkills();
    expect(result.seeded).toEqual(expected);
    expect(listSkills().map((s) => s.name).sort((a, b) => a.localeCompare(b))).toEqual(expected);
    expect(seedStarterSkills().alreadySeeded).toBe(true);
  });
});

describe('seedStarterSkills — zipped bundle (Skills.zip)', () => {
  test('seeds packs from Skills.zip, sorted; junk entries ignored', () => {
    const source = makeFixtureZipSource();
    const result = seedStarterSkills(source);
    expect(result.alreadySeeded).toBe(false);
    expect(result.seeded).toEqual(['alpha', 'beta', 'eps', 'gamma']);
    expect(result.skipped).toEqual([]);
    expect(listSkills().map((s) => s.name)).toEqual(['alpha', 'beta', 'eps', 'gamma']);
    expect(fs.readFileSync(path.join(getSkillsDir(), 'alpha', 'SKILL.md'), 'utf-8')).toContain('Alpha pack');
    expect(fs.existsSync(path.join(getSkillsDir(), MARKER))).toBe(true);
    expect(fs.existsSync(path.join(getSkillsDir(), 'Bad Slug'))).toBe(false);
    expect(fs.existsSync(path.join(getSkillsDir(), 'deep'))).toBe(false);
  });

  test('never overwrites an existing SKILL.md from a zip — reports it as skipped', () => {
    const source = makeFixtureZipSource();
    fs.mkdirSync(path.join(getSkillsDir(), 'beta'), { recursive: true });
    fs.writeFileSync(path.join(getSkillsDir(), 'beta', 'SKILL.md'), 'MY OWN BETA', 'utf-8');
    const result = seedStarterSkills(source);
    expect(result.seeded).toEqual(['alpha', 'eps', 'gamma']);
    expect(result.skipped).toEqual(['beta']);
    expect(fs.readFileSync(path.join(getSkillsDir(), 'beta', 'SKILL.md'), 'utf-8')).toBe('MY OWN BETA');
  });

  test('loose folders win over the zip; the zip fills the gaps', () => {
    const source = makeFixtureZipSource();
    fs.mkdirSync(path.join(source, 'alpha'), { recursive: true });
    fs.writeFileSync(path.join(source, 'alpha', 'SKILL.md'), 'DIR WINS', 'utf-8');
    const result = seedStarterSkills(source);
    expect(result.seeded).toEqual(['alpha', 'beta', 'eps', 'gamma']);
    expect(fs.readFileSync(path.join(getSkillsDir(), 'alpha', 'SKILL.md'), 'utf-8')).toBe('DIR WINS');
  });

  test('corrupt zip: no throw, nothing seeded, no marker (retries next listing)', () => {
    const source = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-starter-bad-'));
    fs.writeFileSync(path.join(source, 'Skills.zip'), 'not a zip');
    const result = seedStarterSkills(source);
    expect(result).toEqual({ seeded: [], skipped: [], alreadySeeded: false });
    expect(fs.existsSync(path.join(getSkillsDir(), MARKER))).toBe(false);
  });
});

describe('listSkills auto-seed hook', () => {
  test('auto-seeds bundled starters on first listing when the jest guard is lifted', () => {
    const prev = process.env.JEST_WORKER_ID;
    delete process.env.JEST_WORKER_ID;
    try {
      const expected = bundledStarterSlugs();
      expect(expected.length).toBeGreaterThan(0); // helper must not silently find nothing
      const names = listSkills().map((s) => s.name).sort((a, b) => a.localeCompare(b));
      expect(names).toEqual(expected);
    } finally {
      if (prev !== undefined) process.env.JEST_WORKER_ID = prev;
    }
  });
});
