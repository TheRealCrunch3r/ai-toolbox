/**
 * REGRESSION SUITE — 20.12 discovery audit follow-ups (same false-green class as the
 * find_replace_all-zero-matches.md report, audited across all directory-walking tools).
 *
 *  1. fuzzy_find_local_files: a missing/unreadable USER-SUPPLIED `path` root was swallowed by
 *     the walk's readdir catch → {success:true, matches:[], count:0} (false green), and the
 *     empty result was then CACHED for 60 s — a transient FS error stuck. Fix under test:
 *     explicit error before any scan or cache.
 *  2. find_files (findFilesAsync): a missing/unreadable ROOT was swallowed → {foundFiles:[],
 *     count:0} as if the scan succeeded. Fix under test: root readdir errors propagate to the
 *     tool's typed error envelope; sub-directory errors stay lenient (skip).
 *  3. rag_index_files: the walk pruned ONLY node_modules/.git — dist/build artifacts were
 *     walked and INDEXED whenever their extension matched filePattern. Fix under test: the
 *     house 12-dir heavy/junk prune set (same as the ripgrep tool's exclusions).
 *
 * Harness: REAL fs in temp dirs (mocked-fs cannot express directory states faithfully) —
 * same pattern as find_replace_all_discovery.test.ts / vectorRagMediumFixes.test.ts.
 */

import { registerFileSystemTools } from '../src/tools/fileSystemTools';
import { registerRagTools } from '../src/tools/vectorRagTools';
import { findFilesAsync } from '../src/performanceUtils';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';
import { DEFAULT_CONFIG } from '../src/config';
import type { PluginConfig } from '../src/config';
import type { StateManager } from '../src/stateManager';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as path from 'path';
import * as os from 'os';

// ==================== File-system tools (find_replace_all family) ====================

describe('discovery audit — root errors must fail loudly (find_files, fuzzy_find_local_files)', () => {
  let fsTools: ReturnType<typeof registerFileSystemTools>;
  let testRoot: string;
  let wdDir: string;

  beforeAll(async () => {
    testRoot = path.join(os.tmpdir(), `discovery-audit-${Date.now()}`);

    // Working-dir fixture for find_files healthy scans.
    wdDir = path.join(testRoot, 'wd');
    await fsp.mkdir(wdDir, { recursive: true });
    await fsp.writeFile(path.join(wdDir, 'alpha.txt'), 'alpha\n');
    await fsp.writeFile(path.join(wdDir, 'beta.ts'), 'const beta = 1;\n');

    // Healthy root for fuzzy_find_local_files.
    const searchDir = path.join(testRoot, 'searchTarget');
    await fsp.mkdir(searchDir, { recursive: true });
    await fsp.writeFile(path.join(searchDir, 'fuzzyhit.ts'), 'const hit = true;\n');

    fsTools = registerFileSystemTools({} as PluginConfig, {} as StateManager);
  });

  afterAll(async () => {
    resetWorkingDir(); // never leak the test working dir into later suites in this worker
    try { await fsp.rm(testRoot, { recursive: true, force: true }); } catch (e) { console.error('Cleanup failed:', e); }
  });

  const getTool = (name: string) => {
    const t = fsTools.find(x => x.name === name);
    if (!t) throw new Error(`${name} tool not found`);
    return t;
  };

  test('findFilesAsync rejects when the ROOT is missing/unreadable (depth-0 error propagates, not a false-green empty result)', async () => {
    // The find_files TOOL always passes getWorkingDir(), which resolveWorkingDir() revalidates to an
    // existing dir — so the tool itself can never hand findFilesAsync a missing root (guarded one layer
    // up by the 16.12 FINDING 7 fix). This test pins the findFilesAsync contract directly: a root readdir
    // error must REJECT (so any caller surfaces it), instead of the old blanket catch resolving
    // {files:[], count:0} as if the scan had succeeded.
    const missingRoot = path.join(testRoot, 'no-such-root');
    await expect(findFilesAsync(missingRoot, 'alpha')).rejects.toThrow();
  });

  test('find_files: healthy working-directory scan still returns matches (contract preserved)', async () => {
    if (!setWorkingDir(wdDir)) throw new Error('failed to set test working directory');
    const result = await getTool('find_files').implementation({ pattern: 'alpha' }) as {
      success: boolean;
      data?: { foundFiles: string[]; count: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.count).toBeGreaterThan(0);
    expect(result.data!.foundFiles.some(f => f.includes('alpha'))).toBe(true);
  });

  test('fuzzy_find_local_files: a missing user-supplied root fails loudly instead of false-green empty success', async () => {
    const missingRoot = path.join(testRoot, 'no-such-dir');

    const first = await getTool('fuzzy_find_local_files').implementation({ query: 'hit', path: missingRoot }) as {
      success: boolean;
      error?: string;
    };
    expect(first.success).toBe(false);
    expect(first.error).toBeDefined();

    // Second call with the same bad root must ALSO fail — pre-fix the empty result was cached
    // for 60 s, so a transient FS error would have stuck and been served as success.
    const second = await getTool('fuzzy_find_local_files').implementation({ query: 'hit', path: missingRoot }) as {
      success: boolean;
    };
    expect(second.success).toBe(false);
  });

  test('fuzzy_find_local_files: healthy root still finds matches (contract preserved)', async () => {
    if (!setWorkingDir(testRoot)) throw new Error('failed to set test working directory');
    const result = await getTool('fuzzy_find_local_files').implementation({ query: 'fuzzyhit', path: path.join(testRoot, 'searchTarget') }) as {
      success: boolean;
      data?: { matches: Array<{ filePath: string }>; count: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.count).toBeGreaterThan(0);
    expect(result.data!.matches.some(m => m.filePath.includes('fuzzyhit'))).toBe(true);
  });
});

// ==================== Vector RAG tools (rag_index_files) ====================

describe('discovery audit — rag_index_files prunes the house heavy/junk set', () => {
  type RagTool = { name?: string; implementation?: (args: Record<string, unknown>) => Promise<unknown> };
  interface IndexData {
    indexedChunks?: number;
    filesProcessed?: number;
    totalDocuments?: number;
  }

  let ragTools: ReturnType<typeof registerRagTools>;
  let tmpRoot: string;

  const findToolByName = (name: string): RagTool | undefined => ragTools.find(t => t.name === name);

  beforeEach(() => {
    ragTools = registerRagTools(DEFAULT_CONFIG);
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-rag-'));
    const clear = findToolByName('rag_clear_index');
    return clear!.implementation!({ confirm: true });
  });

  afterEach(() => {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best-effort */ }
  });

  test('dist/build artifacts and .git internals are NEVER indexed, even when their extension matches filePattern', async () => {
    // Realistic repo shape: source file + the same content under dist/ and node_modules/.
    const src = path.join(tmpRoot, 'src');
    const dist = path.join(tmpRoot, 'dist');
    const nm = path.join(tmpRoot, 'node_modules', 'pkg');
    const git = path.join(tmpRoot, '.git');
    for (const dir of [src, dist, nm, git]) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(src, 'app.js'), 'console.log("real source");', 'utf-8');
    fs.writeFileSync(path.join(dist, 'app.js'), 'console.log("bundled junk");', 'utf-8');
    fs.writeFileSync(path.join(nm, 'lib.js'), 'module.exports = {};', 'utf-8');
    fs.writeFileSync(path.join(git, 'config.js'), '// not source', 'utf-8');

    const result = (await findToolByName('rag_index_files')!.implementation!({ directoryPath: tmpRoot, filePattern: '*.js' })) as {
      success: boolean;
      data?: IndexData;
    };

    expect(result.success).toBe(true);
    // Pre-fix: filesProcessed === 4 (dist/node_modules/.git js files were indexed).
    expect(result.data?.filesProcessed).toBe(1);
    expect(result.data?.totalDocuments).toBe(1);
  });

  test('healthy source-only directory still indexes every matching file (contract preserved)', async () => {
    const src = path.join(tmpRoot, 'app');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(src, 'a.js'), 'const a = 1;', 'utf-8');
    fs.writeFileSync(path.join(src, 'b.js'), 'const b = 2;', 'utf-8');
    fs.writeFileSync(path.join(src, 'notes.md'), '# notes', 'utf-8'); // non-matching extension

    const result = (await findToolByName('rag_index_files')!.implementation!({ directoryPath: src, filePattern: '*.js' })) as {
      success: boolean;
      data?: IndexData;
    };

    expect(result.success).toBe(true);
    expect(result.data?.filesProcessed).toBe(2);
    expect(result.data?.totalDocuments).toBe(2);
  });
});