/**
 * REGRESSION SUITE — rag_index_workspace (22.12, COMPETITIVE_LOSSES Move 1).
 *
 * The tool flips the workspace-file RAG loss vs Beledarian's `rag_local_files`:
 *   - .gitignore-aware walk (rules, negations, dir-only patterns)
 *   - house 12-dir heavy/junk prune (same set as rag_index_files / ripgrep)
 *   - broad default extension set beyond rag_index_files' source/markup list
 *   - root defaults to the working directory; containment gate via validatePath
 *   - discovery doctrine: missing/non-dir root fails LOUDLY (no false-green empty success)
 *   - re-index dedupe via removeByFilePath (no duplicate accumulation)
 *
 * Harness: REAL fs in temp dirs + setWorkingDir fixtures — same pattern as
 * discoveryAuditFixes.test.ts / vectorRagMediumFixes.test.ts. setWorkingDir under jest persists
 * to the per-run temp state file (workingDir.ts FIX #31), so fixtures stay hermetic.
 */

import { registerRagTools } from '../src/tools/vectorRagTools';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';
import { DEFAULT_CONFIG } from '../src/config';
import type { PluginConfig } from '../src/config';
import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as path from 'path';
import * as os from 'os';

const PIN_CONFIG: PluginConfig = { ...DEFAULT_CONFIG, godMode: true };

describe('rag_index_workspace — workspace-tree semantic indexing', () => {
  let tools: ReturnType<typeof registerRagTools>;
  let testRoot: string;

  const getTool = (name: string) => {
    const t = tools.find(x => x.name === name);
    if (!t) throw new Error(`${name} tool not found`);
    return t;
  };

  const write = async (rel: string, content: string) => {
    const full = path.join(testRoot, rel);
    await fsp.mkdir(path.dirname(full), { recursive: true });
    await fsp.writeFile(full, content, 'utf-8');
  };

  beforeAll(async () => {
    tools = registerRagTools(PIN_CONFIG);
    testRoot = path.join(os.tmpdir(), `rag-workspace-${Date.now()}`);
    await fsp.mkdir(testRoot, { recursive: true });
  });

  afterAll(async () => {
    resetWorkingDir(); // never leak the test working dir into later suites in this worker
    try { await fsp.rm(testRoot, { recursive: true, force: true }); } catch (e) { console.error('Cleanup failed:', e); }
  });

  beforeEach(() => {
    if (!setWorkingDir(testRoot)) throw new Error('failed to set test working directory');
  });

  test('registers the tool with the documented parameter surface', () => {
    const t = getTool('rag_index_workspace');
    expect(t.name).toBe('rag_index_workspace');
    expect(t.description).toContain('workspace');
  });

  test('indexes workspace files by default root and the broad extension set (py/go/html included)', async () => {
    await write('src/app.py', 'def handler(): return "semantic search payload one"\n');
    await write('src/main.go', 'package main // semantic search payload two\n');
    await write('web/index.html', '<p>semantic search payload three</p>\n');

    const result = (await getTool('rag_index_workspace').implementation({})) as {
      success: boolean;
      data?: { root: string; indexedChunks: number; filesProcessed: number; ignoredByGitignore: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.root).toBe(testRoot);
    expect(result.data!.filesProcessed).toBe(3);
    expect(result.data!.indexedChunks).toBeGreaterThanOrEqual(3);
  });

  test('queryable through rag_query_vector against the same persistent store', async () => {
    await write('docs/notes.md', 'the deployment pipeline runs the nightly build and uploads artifacts\n');
    await getTool('rag_index_workspace').implementation({});

    const query = (await getTool('rag_query_vector').implementation({ query: 'nightly build deployment', topK: 3 })) as {
      success: boolean;
      data?: { results: Array<{ text: string; metadata: { file_name: string } }> };
    };

    expect(query.success).toBe(true);
    expect(query.data!.results.length).toBeGreaterThan(0);
    expect(query.data!.results[0].metadata.file_name).toBe('notes.md');
  });

  test('prunes the house 12-dir heavy/junk set (node_modules/dist not indexed)', async () => {
    await write('node_modules/pkg/lib.js', 'const junk = "should never be indexed here";\n');
    await write('dist/bundle.js', 'const artifact = "should never be indexed here";\n');
    await write('keep/real.js', 'const real = "the only genuine source file in this fixture";\n');

    const result = (await getTool('rag_index_workspace').implementation({ filePattern: '*.js' })) as {
      success: boolean;
      data?: { filesProcessed: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.filesProcessed).toBe(1); // only keep/real.js
  });

  test('honors .gitignore: ignored files and dirs are skipped, negations re-include', async () => {
    // Isolated fixture — earlier tests' files must not leak into the counts.
    const sub = path.join(testRoot, 'gi-fixture');
    await write('gi-fixture/.gitignore', [
      '# comment line',
      '*.txt',        // ignore every .txt …
      '!important.txt', // … except this one (negation re-includes)
      'artifacts/',   // dir-only pattern (NOT a house junk dir — proves the gitignore path, not the prune)
    ].join('\n'));
    await write('gi-fixture/secrets.txt', 'ignored by the *.txt rule\n');
    await write('gi-fixture/artifacts/output.md', 'ignored as a dir-only pattern\n');
    await write('gi-fixture/important.txt', 're-included by the negation rule, still indexed\n');
    await write('gi-fixture/normal.md', 'ordinary file indexed as usual\n');

    const result = (await getTool('rag_index_workspace').implementation({ directoryPath: sub })) as {
      success: boolean;
      data?: { filesProcessed: number; ignoredByGitignore: number; gitignoreRules: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.filesProcessed).toBe(2); // important.txt (negated) + normal.md
    expect(result.data!.ignoredByGitignore).toBe(2); // secrets.txt file + artifacts/ dir
    expect(result.data!.gitignoreRules).toBe(3); // *.txt, !important.txt, artifacts/ (comment skipped)
  });

  test('REGRESSION (code review #1): a .gitignore does NOT leak into sibling directories', async () => {
    // Pre-fix the shared mutable rules array leaked a/inside.txt's *.txt rule into b/ and later root
    // entries — silent wrong verdicts. Post-fix rules travel down as an immutable parameter.
    const sub = path.join(testRoot, 'leak-fixture');
    await write('leak-fixture/a/.gitignore', '*.txt\n');
    await write('leak-fixture/a/inside.txt', 'ignored inside a/ — the rule owns this directory only\n');
    await write('leak-fixture/b/outside.txt', 'must be INDEXED — sibling of a/, no rule applies here\n');
    await write('leak-fixture/root.txt', 'must be INDEXED — root entry, regardless of readdir order\n');

    const result = (await getTool('rag_index_workspace').implementation({ directoryPath: sub })) as {
      success: boolean;
      data?: { filesProcessed: number; ignoredByGitignore: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.filesProcessed).toBe(2); // b/outside.txt + root.txt
    expect(result.data!.ignoredByGitignore).toBe(1); // a/inside.txt only
  });

  test('REGRESSION (code review #2): anchored patterns resolve against the OWNING .gitignore directory', async () => {
    // Pre-fix anchored patterns matched against the WALK-root-relative path, so a nested .gitignore's
    // slashed pattern never fired (and a root pattern could not be told apart from a nested one).
    const sub = path.join(testRoot, 'anchored-fixture');
    await write('anchored-fixture/.gitignore', 'docs/leak.md\n');                    // root-owned anchored
    await write('anchored-fixture/docs/leak.md', 'ignored by the root .gitignore\n');
    await write('anchored-fixture/docs/keep.md', 'indexed — sub/ rules must NOT reach root-level docs/\n');
    await write('anchored-fixture/sub/.gitignore', 'docs/secret.md\n');              // nested anchored
    await write('anchored-fixture/sub/docs/secret.md', 'ignored by the NESTED .gitignore\n');
    await write('anchored-fixture/sub/docs/other.md', 'indexed — nested rule does not match it\n');

    const result = (await getTool('rag_index_workspace').implementation({ directoryPath: sub })) as {
      success: boolean;
      data?: { filesProcessed: number; ignoredByGitignore: number; gitignoreRules: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.filesProcessed).toBe(2); // docs/keep.md + sub/docs/other.md
    expect(result.data!.ignoredByGitignore).toBe(2); // docs/leak.md + sub/docs/secret.md
    expect(result.data!.gitignoreRules).toBe(2);
  });

  test('REGRESSION (code review round 2): leading-slash pattern anchors to the OWNING directory', async () => {
    // Pre-fix '/secret/' degraded to a basename rule, so nested secret/ dirs were ignored too.
    // ('secret' not 'build': 'build' is house-pruned at ANY depth, which would mask the gitignore verdict.)
    // Git anchors a leading-'/' pattern to the .gitignore's own directory level only.
    const sub = path.join(testRoot, 'leadslash-fixture');
    await write('leadslash-fixture/.gitignore', '/secret/\n');
    await write('leadslash-fixture/secret/root.md', 'ignored - root-level secret/ matches the anchored pattern\n');
    await write('leadslash-fixture/src/secret/nested.md', 'INDEXED - nested secret/ must NOT match an anchored root pattern\n');
    await write('leadslash-fixture/keep.md', 'ordinary file indexed as usual\n');

    const result = (await getTool('rag_index_workspace').implementation({ directoryPath: sub })) as {
      success: boolean;
      data?: { filesProcessed: number; ignoredByGitignore: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.filesProcessed).toBe(2); // src/secret/nested.md + keep.md
    expect(result.data!.ignoredByGitignore).toBe(1); // root secret/ dir pruned once
  });

  test('respectGitignore=false indexes gitignored files (opt-out works)', async () => {
    // Fresh subdirectory fixture — earlier tests' files must not leak into the count.
    const sub = path.join(testRoot, 'optout-fixture');
    await write('optout-fixture/.gitignore', 'secrets.txt\n');
    await write('optout-fixture/secrets.txt', 'indexed again because the walk opted out of gitignore\n');

    const result = (await getTool('rag_index_workspace').implementation({
      directoryPath: sub,
      filePattern: '*.txt',
      respectGitignore: false,
    })) as { success: boolean; data?: { filesProcessed: number; ignoredByGitignore: number } };

    expect(result.success).toBe(true);
    expect(result.data!.filesProcessed).toBe(1);
    expect(result.data!.ignoredByGitignore).toBe(0);
  });

  test('missing root fails loudly (discovery doctrine — no false-green empty success)', async () => {
    const result = (await getTool('rag_index_workspace').implementation({
      directoryPath: path.join(testRoot, 'no-such-dir'),
    })) as { success: boolean; error?: string };

    expect(result.success).toBe(false);
    expect(result.error).toContain('not found');
  });

  test('root outside allowed bases is rejected (containment gate)', async () => {
    // testRoot IS the working dir; a sibling temp dir outside every allowed base must be refused.
    const outside = path.join(os.tmpdir(), `rag-outside-${Date.now()}`);
    await fsp.mkdir(outside, { recursive: true });
    try {
      const result = (await getTool('rag_index_workspace').implementation({ directoryPath: outside })) as {
        success: boolean;
        error?: string;
      };
      expect(result.success).toBe(false);
      expect(result.error).toContain('outside allowed bases');
    } finally {
      await fsp.rm(outside, { recursive: true, force: true });
    }
  });

  test('re-index dedupes by path — second run replaces, store does not accumulate', async () => {
    // Isolated fixture — only ONE file in scope, so replacedFiles is exactly 1 (no leak from earlier tests).
    const sub = path.join(testRoot, 'dedupe-fixture');
    await write('dedupe-fixture/target.md', 'stable content indexed twice on purpose\n');

    const first = (await getTool('rag_index_workspace').implementation({ directoryPath: sub })) as {
      success: boolean;
      data?: { totalDocuments: number; replacedFiles: number };
    };
    expect(first.success).toBe(true);
    expect(first.data!.replacedFiles).toBe(0);
    const afterFirst = first.data!.totalDocuments;

    const second = (await getTool('rag_index_workspace').implementation({ directoryPath: sub })) as {
      success: boolean;
      data?: { totalDocuments: number; replacedFiles: number };
    };
    expect(second.success).toBe(true);
    expect(second.data!.replacedFiles).toBe(1);
    expect(second.data!.totalDocuments).toBe(afterFirst); // replaced, not duplicated
  });

  test('oversized files are skipped via the stat gate before any read', async () => {
    await write('small/ok.md', 'small file indexed normally\n');
    await write('big/toobig.md', 'x'.repeat(5000));

    const result = (await getTool('rag_index_workspace').implementation({ maxFileSizeKB: 1 })) as {
      success: boolean;
      data?: { filesProcessed: number; skippedFiles: number; indexedChunks: number };
    };

    expect(result.success).toBe(true);
    expect(result.data!.skippedFiles).toBe(1);
    expect(result.data!.indexedChunks).toBeGreaterThanOrEqual(1);
  });

  test('empty match set reports success with zero counts (honest, not an error)', async () => {
    const result = (await getTool('rag_index_workspace').implementation({ filePattern: '*.xyzzy' })) as {
      success: boolean;
      data?: { indexedChunks: number; message?: string };
    };
    expect(result.success).toBe(true);
    expect(result.data!.indexedChunks).toBe(0);
  });
});