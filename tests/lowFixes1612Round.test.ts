/**
 * 16.12 LOW-FIX round (git/GitHub + backup + markdown-preview + browser round) — pinned against the
 * REAL modules (extensionless imports bypass the toolsProvider mock mapper — same precedent as
 * mediumFixesRound.test.ts / gitGithubToolsCwd.test.ts). NOTE: tests/lowFixes1612.test.ts belongs to
 * a DIFFERENT agent's round (fileSystemTools/executionTools findings) — hence this separate file.
 *
 *  A1. gh_list_issues: labels are URL-encoded in the query string — special chars ('&', '#', ' ', '=')
 *      cannot break or silently alter the query.
 *  A2. ghApiRequest implements the PROMISED empty/204-body guard (old code: doc promise, bare
 *      response.json()); list tools coalesce undefined → [].
 *  A3. git_add verification reports ONLY the targeted paths when `paths` is given (was: repo-wide
 *      porcelain scan leaked unrelated staged entries into verifiedStagedFiles).
 *  A4. the commit reaper parses `git status --porcelain -z` (NUL-split, never-quoted paths) instead of
 *      newline-splitting + single-quote-stripping C-quoted porcelain; rename old-path field consumed.
 *  A5. git_log trims to max_count regardless of isomorphic-git `depth` semantics; description aligned.
 *  B6. restore_backup docs state the real OVERLAY behavior (merge — nothing is deleted), not a clear/mirror.
 *  C7. markdown_preview schedules removal of its temp HTML file (delayed — the browser must read it
 *      after open() resolves; immediate unlink would race the load and break the F7 read-back contract).
 *  D8. open_file validates targets: URL-shaped → shared SSRF guard (http/https only); else working-dir
 *      containment via the house validatePath convention + resolveSafeOpenPath.
 *
 * NOTE: open_file's SUCCESS path is deliberately NOT exercised end-to-end — its `await import('open')`
 * resolves the REAL package under this ts-jest setup (house note, browserAutomationTools.test.ts
 * precedent), which would launch a real application. Acceptance is pinned via the exported pure
 * resolver; all rejection paths return before the import and ARE exercised end-to-end.
 */

import { execFileSync } from 'child_process';
import * as os from 'os';
import * as path from 'path';
import fs from 'fs/promises';
import { mkdtempSync, writeFileSync, existsSync, rmSync } from 'fs';

import { DEFAULT_CONFIG } from '../src/config';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';
import type { Tool } from '@lmstudio/sdk';

import {
  registerGitTools,
  reaperTargetsFromPorcelainZ,
  porcelainLinePath,
  normalizeRepoRelPath,
} from '../src/tools/gitGithubTools';
import { registerBackupTools } from '../src/tools/backupTools';
import { registerBrowserTools, resolveSafeOpenPath } from '../src/tools/browserAutomationTools';
import { registerMarkdownPreviewTools, MARKDOWN_PREVIEW_CLEANUP } from '../src/tools/markdownPreviewTools';

// markdownPreviewTools statically imports 'open' — intercept so no real browser window opens in tests
// (same __esModule pattern as mediumFixesRound.test.ts; without the marker __importDefault wraps the
// factory default one level deeper and calling it throws "not a function").
jest.mock('open', () => ({
  __esModule: true,
  default: jest.fn().mockResolvedValue(undefined),
}));

/** House error string for rejected paths (same text as fileSystemTools/browserAutomationTools). */
const PATH_REJECTION = 'Invalid path: directory traversal detected';

/** Find a registered tool by name; implementation is invoked directly (house pattern). */
function findTool(tools: Array<unknown>, name: string): any {
  const t = (tools as Array<{ name?: string }>).find((x) => x?.name === name);
  if (!t) throw new Error(`tool not registered: ${name}`);
  return t;
}

// ==================== A4 — pure reaper parser (`git status --porcelain -z`) ====================
describe('A4 — commit reaper parses porcelain -z (no quote/whitespace splitting)', () => {
  test('reaps only staged-then-deleted shapes; the rename old-path field is consumed, never reaped', () => {
    // -z shape verified live on this machine's git: `RM <new><NUL><old><NUL>`; paths are NEVER quoted.
    const out =
      'A  plain.txt\0' +            // staged add, no worktree deletion → not a reap target
      'AD staged-deleted.txt\0' +   // staged while present, deleted from disk → REAP
      'RM renamed target.txt\0' +   // rename entry: column 0 'R' → the NEXT field is the OLD path
      'with space.txt\0' +          // ... the old-path field — must be consumed, not parsed as an entry
      '?? untracked.txt\0' +        // untracked → never staged
      ' D unstaged-deletion.txt\0' + // worktree-only deletion → column 0 ' ' → not staged
      'M  staged-mod.txt\0';        // staged modification → column 1 ' ' → not a reap target
    expect(reaperTargetsFromPorcelainZ(out)).toEqual(['staged-deleted.txt']);
  });

  test('paths containing spaces or " -> " survive intact (old classes the \\n-split parse broke)', () => {
    // The old parser skipped any path containing ' -> ' wholesale and mis-fed C-escaped paths to git.
    expect(reaperTargetsFromPorcelainZ('AD weird -> name.txt\0')).toEqual(['weird -> name.txt']);
    expect(reaperTargetsFromPorcelainZ('AD spaced name.txt\0')).toEqual(['spaced name.txt']);
  });

  test('empty input yields no targets', () => {
    expect(reaperTargetsFromPorcelainZ('')).toEqual([]);
    expect(reaperTargetsFromPorcelainZ('\0')).toEqual([]);
  });
});

// ==================== A3 — git_add verification-scope helpers ====================
describe('A3 — porcelainLinePath / normalizeRepoRelPath helpers', () => {
  test('plain, quoted and rename lines yield the staged file path', () => {
    expect(porcelainLinePath('A  plain.txt')).toBe('plain.txt');
    expect(porcelainLinePath('M  "with space.txt"')).toBe('with space.txt');
    expect(porcelainLinePath('R  "old name.txt" -> "new name.txt"')).toBe('new name.txt'); // destination wins
    expect(porcelainLinePath('AM both.txt')).toBe('both.txt');
  });

  test('separator styles compare equal (caller backslashes vs porcelain forward slashes)', () => {
    const repo = path.resolve(path.join(os.tmpdir(), 'repo-fixture'));
    expect(normalizeRepoRelPath('sub/file.txt', repo)).toBe('sub/file.txt');
    if (path.sep === '\\') {
      expect(normalizeRepoRelPath('sub\\file.txt', repo)).toBe('sub/file.txt');
    }
    expect(normalizeRepoRelPath(repo + path.sep + 'top.txt', repo)).toBe('top.txt'); // absolute-in-repo input
  });
});

// ==================== A1/A2 — gh query encoding + empty-body guard (fetch mocked) ====================
describe('A1/A2 — gh_list_* label encoding + ghApiRequest empty-body guard', () => {
  const savedEnv = {
    GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
    GITHUB_TOKEN: process.env.GITHUB_TOKEN,
  };
  let tools: Tool[];

  beforeAll(() => {
    // Repo/token resolution via env (getRepoName priority 1 / requireGitHubToken env branch) — no fs, no network.
    process.env.GITHUB_REPOSITORY = 'octo/demo';
    process.env.GITHUB_TOKEN = 'test-token';
    tools = registerGitTools(DEFAULT_CONFIG);
  });

  afterAll(() => {
    // Restore exactly (including unset) — one worker process serves every suite.
    for (const key of ['GITHUB_REPOSITORY', 'GITHUB_TOKEN'] as const) {
      const original = savedEnv[key];
      if (original === undefined) delete process.env[key];
      else process.env[key] = original;
    }
  });

  const callImpl = (name: string, params: Record<string, unknown>): Promise<any> =>
    (tools.find(t => t.name === name)!.implementation as (p: unknown) => Promise<any>)(params);

  test('A1: labels are URL-encoded — special chars cannot break or alter the query', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: jest.fn().mockResolvedValue([]),
      text: jest.fn().mockResolvedValue('[]'),
    });
    const res = await callImpl('gh_list_issues', { state: 'open', labels: ['bug: critical & urgent #1', 'a b'] });
    expect(res.success).toBe(true);
    const url = String((global.fetch as jest.Mock).mock.calls[0]?.[0]);
    expect(url).toContain('labels=bug%3A%20critical%20%26%20urgent%20%231');
    expect(url).toContain('a%20b');
    expect(url).not.toContain('labels=bug: critical'); // the raw form is gone
  });

  test('A2: 204 / empty body does not crash — list tools coalesce to []', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, status: 204, json: jest.fn(), text: jest.fn().mockResolvedValue(''),
    });
    const r1 = await callImpl('gh_list_issues', { state: 'open' });
    expect(r1.success).toBe(true);
    expect(r1.data.issues).toEqual([]);

    // whitespace-only body — same guard
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, json: jest.fn(), text: jest.fn().mockResolvedValue('   \n '),
    });
    const r2 = await callImpl('gh_list_prs', { state: 'open' });
    expect(r2.success).toBe(true);
    expect(r2.data.prs).toEqual([]);
  });

  test('A2: non-JSON body yields an actionable error (not a bare SyntaxError)', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true, json: jest.fn(), text: jest.fn().mockResolvedValue('<html>502 Bad Gateway</html>'),
    });
    const res = await callImpl('gh_list_issues', { state: 'open' });
    expect(res.success).toBe(false);
    expect(String(res.error)).toContain('non-JSON');
  });
});

// ==================== B6 — restore_backup docs match the real overlay behavior ====================
describe('B6 — restore_backup description states overlay semantics (docs-only fix)', () => {
  const tools = registerBackupTools(DEFAULT_CONFIG);
  const restore = (tools as Array<{ name?: string; description?: string }>).find((t) => t.name === 'restore_backup');

  test('description promises an overlay merge (nothing deleted), not a clear/mirror', () => {
    expect(restore).toBeDefined();
    const desc = String(restore?.description ?? '');
    expect(desc).toMatch(/overlay/i);
    expect(desc).toMatch(/preserved/i);
    expect(desc).not.toMatch(/OVERWRITE ALL FILES/i); // the old false mirror promise is gone
  });
});

// ==================== C7 — markdown_preview temp-file cleanup ====================
describe('C7 — markdown_preview cleans up its temp HTML file (no permanent orphan)', () => {
  let dir: string;
  const mdTools = registerMarkdownPreviewTools(DEFAULT_CONFIG);
  const originalDelay = MARKDOWN_PREVIEW_CLEANUP.delayMs;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'md-cleanup-pin-'));
    setWorkingDir(dir);
    MARKDOWN_PREVIEW_CLEANUP.delayMs = 10; // shrink for the test — the real default stays 60 s
  });
  afterEach(() => {
    MARKDOWN_PREVIEW_CLEANUP.delayMs = originalDelay; // never leak the shortened delay into other suites
    resetWorkingDir();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort on Windows locks */ }
  });

  test('temp file exists right after render (browser-readable), then is removed', async () => {
    writeFileSync(path.join(dir, 'doc.md'), '# Title\n\n**bold**\n', 'utf-8');
    const t = findTool(mdTools, 'markdown_preview');
    const res = await t.implementation({ file_path: 'doc.md' });
    expect(res.success).toBe(true);
    const outputPath: string = res.data.outputPath;
    expect(existsSync(outputPath)).toBe(true); // the F7 contract: readable immediately after open()
    await new Promise((resolve) => setTimeout(resolve, 150)); // delayed-cleanup window
    expect(existsSync(outputPath)).toBe(false); // FINDING 7: no permanent orphan in os.tmpdir()
  });
});

// ==================== D8 — open_file target validation ====================
describe('D8 — open_file validates targets against the working dir', () => {
  let dir: string;
  const browserTools = registerBrowserTools(DEFAULT_CONFIG);

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'open-file-pin-'));
    setWorkingDir(dir);
  });
  afterEach(() => {
    resetWorkingDir();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ }
  });

  // NOTE: only REJECTION paths are exercised end-to-end — the success path launches the REAL `open`
  // package (dynamic import resolves the real module under this setup; house note). Acceptance is
  // pinned via the exported pure resolver below.
  const callTarget = (target: string): Promise<any> =>
    (browserTools.find((t: { name?: string }) => t.name === 'open_file')!.implementation as
      (p: { target: string }) => Promise<any>)({ target });

  test("'..' escape is rejected with the house error", async () => {
    const res = await callTarget('..\\..\\evil.txt');
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
  });

  test('absolute path outside the working dir is rejected', async () => {
    const res = await callTarget(path.join(os.tmpdir(), 'outside.txt'));
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
  });

  test('UNC target is rejected', async () => {
    const res = await callTarget('\\\\server\\share\\x.txt');
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
  });

  test('file:// URL is rejected (shared SSRF guard)', async () => {
    const res = await callTarget('file:///C:/Windows/win.ini');
    expect(res.success).toBe(false);
    expect(String(res.error)).toMatch(/not allowed/i);
  });

  test('internal http URL is rejected (shared SSRF guard)', async () => {
    const res = await callTarget('http://127.0.0.1:1234/v1/models');
    expect(res.success).toBe(false);
    expect(String(res.error)).toMatch(/blocked/i);
  });

  test('pure resolver: in-wd relative + absolute-inside accepted; escapes/outside rejected', () => {
    expect(resolveSafeOpenPath('inside.txt')).toBe(path.resolve(dir, 'inside.txt'));
    expect(resolveSafeOpenPath(path.join(dir, 'inside.txt')))
      .toBe(path.normalize(path.join(dir, 'inside.txt'))); // absolute INSIDE the wd stays usable
    expect(resolveSafeOpenPath('..\\..\\evil.txt')).toBeNull();
    expect(resolveSafeOpenPath('\\\\server\\share\\x.txt')).toBeNull();
    expect(resolveSafeOpenPath(path.join(os.tmpdir(), 'outside.txt'))).toBeNull();
    expect(resolveSafeOpenPath(dir)).toBeNull(); // the working dir itself is not a file target
  });
});

// ==================== A3/A4/A5 end-to-end (real git fixtures) ====================
const gitAvailable = (() => {
  try {
    execFileSync('git', ['--version'], { stdio: 'pipe' });
    return true;
  } catch {
    return false; // no git on PATH — skip, never fail the canon (same guard as gitGithubToolsCwd.test.ts)
  }
})();

describe('A3/A4/A5 end-to-end (real git fixtures)', () => {
  let repoDir = '';
  let tools: Tool[] = [];

  const getImpl = (name: string) =>
    tools.find(t => t.name === name)?.implementation as ((p: Record<string, unknown>) => Promise<any>) | undefined;

  beforeAll(async () => {
    if (!gitAvailable) return;
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-toolbox-low-pin-'));
    repoDir = path.join(base, 'repo');
    await fs.mkdir(repoDir, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: repoDir, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 'low-pin@localhost'], { cwd: repoDir, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.name', 'Low Pin Fixture'], { cwd: repoDir, stdio: 'pipe' });
    await fs.writeFile(path.join(repoDir, 'seed.txt'), 'seed\n', 'utf-8');
    execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'pipe' });
    execFileSync(
      'git',
      ['-c', 'user.email=low-pin@localhost', '-c', 'user.name=Low Pin Fixture', 'commit', '-q', '-m', 'low-pin fixture seed'],
      { cwd: repoDir, stdio: 'pipe' },
    );
    tools = registerGitTools(DEFAULT_CONFIG);
  }, 60000);

  afterAll(async () => {
    try { resetWorkingDir(); } catch { /* non-fatal — test hygiene only */ }
    if (!gitAvailable) return;
    try { await fs.rm(path.dirname(repoDir), { recursive: true, force: true }); } catch { /* best effort */ }
  }, 60000);

  (gitAvailable ? describe : describe.skip)('with git available', () => {
    test('A5: git_log returns at most max_count commits', async () => {
      expect(setWorkingDir(repoDir)).toBe(true);
      // Grow the history to 4 commits, then ask for 2.
      for (let i = 0; i < 3; i++) {
        await fs.appendFile(path.join(repoDir, 'seed.txt'), `edit ${i}\n`, 'utf-8');
        execFileSync('git', ['add', 'seed.txt'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync(
          'git',
          ['-c', 'user.email=low-pin@localhost', '-c', 'user.name=Low Pin Fixture', 'commit', '-q', '-m', `low-pin edit ${i}`],
          { cwd: repoDir, stdio: 'pipe' },
        );
      }
      const res = await getImpl('git_log')?.({ max_count: 2 });
      expect(res?.success).toBe(true);
      const commits = (res?.data as { commits?: unknown[] }).commits ?? [];
      expect(commits.length).toBe(2); // envelope promise holds regardless of `depth` semantics
    });

    test('A3: scoped git_add reports ONLY the targeted path (no repo-wide leak)', async () => {
      expect(setWorkingDir(repoDir)).toBe(true);
      // Two new files, BOTH staged via git directly — the tool then "adds" only one of them.
      await fs.writeFile(path.join(repoDir, 'keep.txt'), 'a\n', 'utf-8');
      await fs.writeFile(path.join(repoDir, 'other.txt'), 'b\n', 'utf-8');
      execFileSync('git', ['add', 'keep.txt', 'other.txt'], { cwd: repoDir, stdio: 'pipe' });

      const res = await getImpl('git_add')?.({ paths: ['keep.txt'] });
      expect(res?.success).toBe(true);
      const files: string[] = (res?.data as { verifiedStagedFiles?: string[] }).verifiedStagedFiles ?? [];
      expect(files.some((f) => f.includes('keep.txt'))).toBe(true);
      expect(files.some((f) => f.includes('other.txt'))).toBe(false); // pre-fix: repo-wide leak into the report
    });

    test('A4: staged-then-deleted path WITH a space is reaped pre-commit (never enters the tree)', async () => {
      expect(setWorkingDir(repoDir)).toBe(true);
      await fs.writeFile(path.join(repoDir, 'staged draft.txt'), 'must NOT land in the tree\n', 'utf-8');
      execFileSync('git', ['add', 'staged draft.txt'], { cwd: repoDir, stdio: 'pipe' });
      await fs.unlink(path.join(repoDir, 'staged draft.txt')); // porcelain now 'AD staged draft.txt'

      // Keep the commit non-empty: stage a tracked modification.
      await fs.appendFile(path.join(repoDir, 'seed.txt'), 'post-reap-probe\n', 'utf-8');
      execFileSync('git', ['add', 'seed.txt'], { cwd: repoDir, stdio: 'pipe' });

      const res = await getImpl('git_commit')?.({ message: 'low-pin: reaper with spaced path' });
      expect(res?.success).toBe(true);

      const names = execFileSync('git', ['show', '--name-only', '--format=', 'HEAD'], { cwd: repoDir, encoding: 'utf-8' });
      expect(names).not.toContain('staged draft.txt'); // reaped via `git rm --cached` pre-commit
      expect(names).toContain('seed.txt');
    });
  });
});