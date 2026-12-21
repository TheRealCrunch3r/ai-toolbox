/**
 * REGRESSION SUITE — find_replace_all discovery bug (owner bug report
 * find_replace_all-zero-matches.md, observed 20.12.2026 ~20:35 on TITAN.MPITS.NET)
 *
 * Incident: find_replace_all returned totalMatches: 0 / filesAffected: 0 for target strings
 * verifiably present in the working tree (ripgrep + raw reads confirmed), while reporting
 * "Dry run complete" / "Changes applied successfully." — a false green.
 *
 * Root causes pinned here (three, all in walkDir / the response envelope):
 *  1. NO directory pruning: the walk descended into .git / node_modules / dist internals.
 *     filesScanned counts EVERY examined file (the F5 scan-budget contract, 16.12) BEFORE
 *     the extension filter — a .git directory alone (100+ object files in any real repo)
 *     exhausts the default max_files=100 budget before a single content file is read.
 *     → 0 matches for content that provably exists.
 *  2. SILENT truncation: hitting the max_files gate returned from the walk with NO flag,
 *     NO filesScanned count and NO scan root in the response — indistinguishable from
 *     "scanned everything, found nothing".
 *  3. Silent success on an unreadable/missing root: readdir's catch swallowed the error at
 *     depth 0 → the same false green whenever `directory` mis-resolves.
 * Bonus pin: file_extensions entries with a leading dot (".md") normalize like bare "md".
 *
 * Harness: REAL fs in a temp dir — mocked-fs suites cannot express directory order or
 * budget exhaustion faithfully. Same pattern as find_replace_all_hang_backstop.test.ts.
 */

import { registerFileSystemTools } from '../src/tools/fileSystemTools';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';
import type { PluginConfig } from '../src/config';
import type { StateManager } from '../src/stateManager';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';

interface FRAResult {
  success: boolean;
  error?: string;
  data?: {
    dryRun: boolean;
    totalMatches: number;
    filesAffected?: number;
    filesModified?: number;
    files: Array<{ file: string; matches: number }>;
    skipped: Array<{ file: string; reason: string }>;
    aborted?: boolean;
    scanTruncated?: boolean;
    filesScanned?: number;
    unexaminedCandidateCount?: number;
    searchRoot?: string;
    message: string;
  };
}

describe('find_replace_all discovery (bug report: zero matches for content that exists)', () => {
  let tools: ReturnType<typeof registerFileSystemTools>;
  let testDir: string;

  beforeAll(async () => {
    testDir = path.join(os.tmpdir(), `fra-discovery-${Date.now()}`);

    // Fixture 1 — the bug-report shape: a realistic repo root where .git alone (120 object
    // files) exhausts the default max_files=100 budget before any content file is reached.
    const gitObjects = path.join(testDir, '.git', 'objects');
    await fs.mkdir(gitObjects, { recursive: true });
    for (let i = 0; i < 120; i++) {
      await fs.writeFile(path.join(gitObjects, `obj${String(i).padStart(4, '0')}.dat`), 'x'.repeat(16));
    }
    await fs.mkdir(path.join(testDir, 'node_modules', 'pkg'), { recursive: true });
    await fs.writeFile(path.join(testDir, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
    // The real content — target token '`/compact`' (backticks are regex-literal; pattern
    // below searches '/compact', matching the same text as the report's backtick-wrapped probes).
    await fs.mkdir(path.join(testDir, 'docs', 'guides'), { recursive: true });
    await fs.writeFile(
      path.join(testDir, 'docs', 'guides', 'usage.md'),
      '# Usage\n\nRun `/compact` now.\nSee `/compact` again.\n'
    );
    await fs.writeFile(path.join(testDir, 'CHANGELOG.md'), 'v1 — `/compact` documented\n');

    // Fixture 2 — truncation probe: 30 sibling .md files, target ONLY in the alphabetically
    // last one; a max_files=10 scan can never reach it.
    const truncDir = path.join(testDir, 'trunc');
    await fs.mkdir(truncDir, { recursive: true });
    for (let i = 1; i <= 30; i++) {
      const name = `f${String(i).padStart(2, '0')}.md`;
      const body = name === 'f30.md' ? 'needle COMPACT_NEEDLE hay\n' : `plain file ${i}\nno target here\n`;
      await fs.writeFile(path.join(truncDir, name), body);
    }

    // Fixture 3 — healthy small scan (complete-walk contract).
    const cleanDir = path.join(testDir, 'clean');
    await fs.mkdir(cleanDir, { recursive: true });
    await fs.writeFile(path.join(cleanDir, 'a.md'), 'alpha\n');
    await fs.writeFile(path.join(cleanDir, 'b.txt'), 'beta\n');
    await fs.writeFile(path.join(cleanDir, 'c.md'), 'gamma\n');

    // 16.12 containment: the scan dir must live INSIDE the working dir (validatePath).
    if (!setWorkingDir(testDir)) throw new Error('failed to set test working directory');

    tools = registerFileSystemTools({} as PluginConfig, {} as StateManager);
  });

  afterAll(async () => {
    resetWorkingDir(); // never leak the test working dir into later suites in this worker
    try { await fs.rm(testDir, { recursive: true, force: true }); } catch (e) { console.error('Cleanup failed:', e); }
  });

  const getTool = () => {
    const t = tools.find(x => x.name === 'find_replace_all');
    if (!t) throw new Error('find_replace_all tool not found');
    return t;
  };

  test('dry run finds content under the DEFAULT budget despite .git/node_modules noise (bug-report repro)', async () => {
    const result = await getTool().implementation({
      directory: testDir,
      pattern: '/compact',
      dry_run: true,
      file_extensions: ['md'],
      // NOTE: no max_files — the default (100) IS the bug condition being reproduced.
    }) as unknown as FRAResult;

    expect(result.success).toBe(true);
    if (!result.success) return;
    // 2 occurrences in docs/guides/usage.md + 1 in CHANGELOG.md
    expect(result.data!.totalMatches).toBe(3);
    const files = result.data!.files.map(f => f.file.replace(/\\/g, '/'));
    expect(files).toContain('CHANGELOG.md');
    expect(files).toContain('docs/guides/usage.md');
    // Diagnostics the report requested: scanned count + resolved root.
    expect(typeof result.data!.filesScanned).toBe('number');
    expect(result.data!.searchRoot).toBe(path.resolve(testDir));
  });

  test('file_extensions with a leading dot normalize like bare extensions (["​.md"] ≡ ["md"])', async () => {
    const result = await getTool().implementation({
      directory: testDir,
      pattern: '/compact',
      dry_run: true,
      file_extensions: ['.md'],
    }) as unknown as FRAResult;

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data!.totalMatches).toBe(3);
  });

  test('missing/unreadable directory fails loudly instead of reporting 0 matches (false-green guard)', async () => {
    const missing = path.join(testDir, 'no_such_dir');
    const result = await getTool().implementation({
      directory: missing,
      pattern: 'anything',
      dry_run: true,
    }) as unknown as FRAResult;

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/not found|unreadable|directory/i);
  });

  test('max_files truncation is reported (scanTruncated + filesScanned), never silent', async () => {
    const truncDir = path.join(testDir, 'trunc');
    const result = await getTool().implementation({
      directory: truncDir,
      pattern: 'COMPACT_NEEDLE',
      dry_run: true,
      max_files: 10,
    }) as unknown as FRAResult;

    expect(result.success).toBe(true);
    if (!result.success) return;
    // The target sits in the alphabetically last file — a 10-file budget cannot reach it.
    expect(result.data!.totalMatches).toBe(0);
    expect(result.data!.scanTruncated).toBe(true);
    expect(result.data!.filesScanned).toBe(10);
    // The message must NOT claim completeness when the walk was cut short.
    expect(result.data!.message).not.toContain('Dry run complete');
    expect(result.data!.message).toMatch(/cut short|partial/i);
  });

  test('healthy complete scan: scanTruncated false, pinned "Dry run complete" message preserved', async () => {
    const cleanDir = path.join(testDir, 'clean');
    const result = await getTool().implementation({
      directory: cleanDir,
      pattern: 'NOTHING_MATCHES_THIS',
      dry_run: true,
    }) as unknown as FRAResult;

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data!.totalMatches).toBe(0);
    expect(result.data!.scanTruncated).toBe(false);
    expect(result.data!.filesScanned).toBe(3);
    expect(result.data!.message).toContain('Dry run complete');
  });

  // ---- Bug report: find_replace_all-truncated-20-file-cap.md (21.12.2026) ----
  // max_files must bound CANDIDATE files (extension-matching, within
  // max_file_size) — extension-mismatched / oversized files never consume budget.
  test('extension-mismatched files do not consume the max_files budget', async () => {
    const budgetDir = path.join(testDir, 'budget');
    await fs.mkdir(budgetDir, { recursive: true });
    for (let i = 0; i < 30; i++) {
      await fs.writeFile(path.join(budgetDir, `noise${String(i).padStart(2, '0')}.txt`), 'noise\n');
    }
    await fs.writeFile(path.join(budgetDir, 'target.md'), 'needle BUDGET_NEEDLE here\n');
    const result = await getTool().implementation({
      directory: budgetDir,
      pattern: 'BUDGET_NEEDLE',
      dry_run: true,
      file_extensions: ['md'],
      max_files: 2,
    }) as unknown as FRAResult;

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data!.totalMatches).toBe(1);
    expect(result.data!.filesScanned).toBe(1);
    expect(result.data!.scanTruncated).toBe(false);
  });

  test('default max_file_size covers a >100KB file (ARCHITECTURE.md shape)', async () => {
    const bigDir = path.join(testDir, 'bigfile');
    await fs.mkdir(bigDir, { recursive: true });
    await fs.writeFile(path.join(bigDir, 'ARCHITECTURE.md'), 'x'.repeat(120_000) + '\nBIGFILE_NEEDLE\n');
    const result = await getTool().implementation({
      directory: bigDir,
      pattern: 'BIGFILE_NEEDLE',
      dry_run: true,
    }) as unknown as FRAResult;

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data!.totalMatches).toBe(1);
    expect(result.data!.files.map(f => f.file.replace(/\\/g, '/'))).toContain('ARCHITECTURE.md');
    expect(result.data!.skipped.some(s => s.file.endsWith('ARCHITECTURE.md'))).toBe(false);
  });

  test('truncated run reports unexaminedCandidateCount (filesScanned vs cap + unexamined)', async () => {
    const truncDir = path.join(testDir, 'trunc');
    const result = await getTool().implementation({
      directory: truncDir,
      pattern: 'COMPACT_NEEDLE',
      dry_run: true,
      max_files: 10,
    }) as unknown as FRAResult;

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data!.scanTruncated).toBe(true);
    expect(result.data!.filesScanned).toBe(10);
    expect(result.data!.unexaminedCandidateCount).toBe(20);
  });
});