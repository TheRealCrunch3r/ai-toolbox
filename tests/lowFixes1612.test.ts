/**
 * 16.12 LOW-FIX round — pinned against the implementation:
 *  A1. delete_files_by_pattern: empty pattern rejected (zod min(1) schema + runtime guard) — an empty
 *      pattern matched EVERY filename; with ReDoS protection off it reached `new RegExp('')`.
 *  A2. atomicWriteFile: UNIQUE temp name per call (uuid suffix, 'wx' exclusive create) — concurrent
 *      writers never interleave into one shared foo.tmp, an existing file is never clobbered, and a
 *      failed rename cleans the temp file up (no orphan).
 *  B3. locateExecutableOnPath: platform-aware direct PATH scan (no `| head -1` shell probe, no "nul"
 *      junk file on POSIX, WindowsApps Store-alias dirs excluded).
 *  B4. the misquoted `cmd.exe /c node|py -e "…"` last-resort fallbacks are gone — run_javascript's
 *      fallback spawns the located interpreter directly; cmd.exe is never invoked.
 *  B5. run_tests: absolute/outside test paths rejected via the project's validatePath convention.
 *  B6. run_powershell description: the -EncodedCommand budget is documented as ~10.5k SCRIPT chars
 *      (28,000 base64 chars = 21,000 UTF-16LE bytes), not the overstated ~28k.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { EventEmitter } from 'events';

// Mock fs (house pattern — mirrors tests/fileSystemTools.test.ts)
jest.mock('fs', () => {
  const actualFs = jest.requireActual('fs');
  return {
    ...actualFs,
    promises: {
      stat: jest.fn().mockResolvedValue({ isDirectory: () => false, isFile: () => true, size: 100 }),
      readFile: jest.fn().mockResolvedValue(Buffer.from('file content')),
      readdir: jest.fn().mockResolvedValue([]),
      writeFile: jest.fn().mockResolvedValue(undefined),
      appendFile: jest.fn().mockResolvedValue(undefined),
      mkdir: jest.fn().mockResolvedValue(undefined),
      rm: jest.fn().mockResolvedValue(undefined),
      unlink: jest.fn().mockResolvedValue(undefined),
      rename: jest.fn().mockResolvedValue(undefined),
      copyFile: jest.fn().mockResolvedValue(undefined),
      access: jest.fn(),
      open: jest.fn(),
    },
  };
});

// Mock security — validatePath/isSafeRegex pass-through by default; B5 suite flips validatePath.
jest.mock('../src/security', () => ({
  validatePath: jest.fn().mockReturnValue(true),
  isSafeRegex: jest.fn().mockReturnValue(true),
  sanitizePowerShellScript: jest.fn().mockImplementation((script: string) => ({ safe: true as const, reason: undefined })),
  sanitizeCommand: jest.fn().mockImplementation((cmd: string) => ({
    safe: !cmd.includes('rm -rf'),
    reason: cmd.includes('rm -rf') ? 'Dangerous command' : undefined,
  })),
}));

// Mock workingDir
jest.mock('../src/workingDir', () => ({
  getWorkingDir: jest.fn().mockReturnValue('/test/working/dir'),
  setWorkingDir: jest.fn().mockReturnValue(true),
  resolvePath: jest.fn((p: string) => `/test/working/dir/${p}`),
}));

// Mock performanceUtils (fileSystemTools import chain)
jest.mock('../src/performanceUtils', () => ({
  levenshteinSimilarity: jest.fn().mockReturnValue(0.8),
  getCachedFuzzyResults: jest.fn().mockReturnValue(null),
  cacheFuzzyResults: jest.fn(),
  findFilesAsync: jest.fn().mockResolvedValue({ files: ['/test/file.ts'], count: 1 }),
  countTypeScriptFiles: jest.fn().mockResolvedValue(5),
  getAnalysisTimeout: jest.fn().mockReturnValue(30000),
}));

// Mock child_process (execution tools)
jest.mock('child_process', () => ({ spawn: jest.fn() }));
import { spawn as mockedSpawnFn } from 'child_process';
const mockedSpawn = mockedSpawnFn as unknown as jest.Mock;

import { registerFileSystemTools } from '../src/tools/fileSystemTools';
import { registerExecutionTools, locateExecutableOnPath, resetShellResolveCacheForTests } from '../src/tools/executionTools';
import { validatePath, isSafeRegex } from '../src/security';
import { DEFAULT_CONFIG } from '../src/config';
import { StateManager } from '../src/stateManager';

const mockFs = fs as jest.Mocked<typeof fs>;

function makeFakeProc(opts: { stdoutText?: string; exitCode?: number; emitError?: boolean } = {}): Record<string, unknown> {
  const { stdoutText = '', exitCode = 0, emitError = false } = opts;
  const proc: Record<string, unknown> = {
    pid: 4242,
    kill: jest.fn(),
    stdin: { on: jest.fn(), write: jest.fn(), end: jest.fn() },
    stdout: {
      on: (ev: string, cb: (d: Buffer) => void) => {
        if (ev === 'data' && stdoutText) setImmediate(() => cb(Buffer.from(stdoutText)));
      },
    },
    stderr: { on: (ev: string, cb: (d: Buffer) => void) => { if (ev === 'data') setImmediate(() => cb(Buffer.from(''))); } },
    on: (ev: string, cb: (...a: unknown[]) => void) => {
      if (emitError && ev === 'error') setImmediate(() => cb(Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })));
      if (!emitError && ev === 'close') setImmediate(() => cb(exitCode));
      return proc;
    },
  };
  return proc;
}

describe('16.12 LOW-FIX round', () => {
  let fsTools: ReturnType<typeof registerFileSystemTools>;
  let execTools: ReturnType<typeof registerExecutionTools>;
  const ORIGINAL_PATH = process.env.PATH;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const stateManager = new StateManager(DEFAULT_CONFIG);
    fsTools = registerFileSystemTools(DEFAULT_CONFIG, stateManager);
    execTools = registerExecutionTools(DEFAULT_CONFIG);
  });

  afterEach(() => {
    process.env.PATH = ORIGINAL_PATH;
    resetShellResolveCacheForTests();
    jest.restoreAllMocks();
  });

  // ---------- A1. delete_files_by_pattern: empty pattern ----------
  describe('A1: delete_files_by_pattern rejects empty patterns', () => {
    test('zod schema enforces min(1) — an empty pattern cannot be parsed', () => {
      const t = fsTools.find((x) => x.name === 'delete_files_by_pattern');
      expect(t).toBeDefined();
      const schema = (t as unknown as { parametersSchema: { parse: (v: unknown) => unknown } }).parametersSchema;
      expect(() => schema.parse({ pattern: '' })).toThrow();
      expect(schema.parse({ pattern: 'x' })).toEqual({ pattern: 'x' });
    });

    test('empty pattern never reaches the matcher — SDK arg parsing rejects it, and nothing is deleted', async () => {
      const t = fsTools.find((x) => x.name === 'delete_files_by_pattern');
      // The SDK wrapper parses params through the zod schema BEFORE the implementation runs, so an empty
      // pattern is rejected at the boundary (throws the parse error); the in-implementation guard below is
      // defense-in-depth for direct/unwrapped calls. Either way: no readdir, no deletes.
      let result: any;
      try {
        result = await t?.implementation({ pattern: '' });
      } catch (e) {
        result = { success: false, error: String(e instanceof Error ? e.message : e) };
      }
      expect(result.success).toBe(false);
      expect(mockFs.promises.readdir).not.toHaveBeenCalled(); // never reaches the matcher / delete loop
      expect(mockFs.promises.unlink).not.toHaveBeenCalled();
    });

    test('non-empty patterns still work (contract intact)', async () => {
      (mockFs.promises.readdir as jest.Mock).mockResolvedValue(['keep.txt']);
      const t = fsTools.find((x) => x.name === 'delete_files_by_pattern');
      const result: any = await t?.implementation({ pattern: 'trash.*' });
      expect(result.success).toBe(true);
      expect(result.data.deletedCount).toBe(0);
    });

    test('ReDoS gate untouched: unsafe pattern still rejected when protection is on', async () => {
      (isSafeRegex as jest.Mock).mockReturnValueOnce(false);
      const strictTools = registerFileSystemTools({ ...DEFAULT_CONFIG, regexReDoSProtection: true }, new StateManager(DEFAULT_CONFIG));
      const t = strictTools.find((x) => x.name === 'delete_files_by_pattern');
      const result: any = await t?.implementation({ pattern: '(a+)+$' });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/unsafe regex/i);
    });
  });

  // ---------- A2. atomicWriteFile: unique temp name, no clobber, cleanup on failure ----------
  describe('A2: atomicWriteFile (via save_file)', () => {
    function tempWriteCalls(): jest.MockedFunction<(...a: unknown[]) => unknown>[] {
      return (mockFs.promises.writeFile as jest.Mock).mock.calls
        .filter((c) => String(c[0]).endsWith('.tmp')) as never;
    }

    test('concurrent saves to the SAME target use DIFFERENT unique temp names — no interleaving', async () => {
      const t = fsTools.find((x) => x.name === 'save_file');
      await t?.implementation({ file_name: 'a.txt', content: 'writer-1' });
      await t?.implementation({ file_name: 'a.txt', content: 'writer-2' });

      const calls = tempWriteCalls();
      expect(calls.length).toBe(2);
      const [p1, p2] = calls.map((c) => String(c[0]));
      expect(p1).not.toBe(p2); // unique per call — the old deterministic `target + '.tmp'` is gone
      expect(p1).not.toBe('/test/working/dir/a.txt'); // the target itself is never written directly
      expect(p2).not.toBe('/test/working/dir/a.txt');
      expect(p1.endsWith('.tmp')).toBe(true);
      expect(p2.endsWith('.tmp')).toBe(true);
      // each rename finalizes its OWN temp file onto the target
      expect(mockFs.promises.rename).toHaveBeenCalledWith(p1, '/test/working/dir/a.txt');
      expect(mockFs.promises.rename).toHaveBeenCalledWith(p2, '/test/working/dir/a.txt');
    });

    test("temp file is written with the 'wx' exclusive-create flag — an existing file is never clobbered", async () => {
      const t = fsTools.find((x) => x.name === 'save_file');
      await t?.implementation({ file_name: 'b.txt', content: 'v' });
      const call = tempWriteCalls()[0];
      expect(call).toBeDefined();
      const opts = call![2] as { encoding?: string; flag?: string };
      expect(opts.flag).toBe('wx');
      expect(opts.encoding).toBe('utf-8');
    });

    test('rename failure → error surfaced AND the temp file is cleaned up (no orphan)', async () => {
      (mockFs.promises.rename as jest.Mock).mockRejectedValueOnce(Object.assign(new Error('EPERM'), { code: 'EPERM' }));
      const t = fsTools.find((x) => x.name === 'save_file');
      const result: any = await t?.implementation({ file_name: 'c.txt', content: 'v' });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/failed to finalize/i);
      const tempPath = String((mockFs.promises.writeFile as jest.Mock).mock.calls.find((c) => String(c[0]).endsWith('.tmp'))![0]);
      expect(mockFs.promises.unlink).toHaveBeenCalledWith(tempPath); // best-effort orphan cleanup
    });
  });

  // ---------- B3. locateExecutableOnPath ----------
  describe('B3: locateExecutableOnPath (direct PATH scan)', () => {
    let dir: string;
    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-lowfix-path-'));
    });

    test('finds an executable on PATH with win32 extension expansion', () => {
      fs.writeFileSync(path.join(dir, 'faketool.exe'), '');
      process.env.PATH = `${dir}${path.delimiter}${ORIGINAL_PATH ?? ''}`;
      expect(locateExecutableOnPath(['faketool'])).toBe(path.join(dir, 'faketool.exe'));
    });

    test('returns null when nothing matches — no shell probe, no "nul" junk file', () => {
      process.env.PATH = dir; // empty dir: nothing on PATH
      expect(locateExecutableOnPath(['definitely-missing-exe'])).toBeNull();
      expect(fs.existsSync(path.join(dir, 'nul'))).toBe(false); // the old POSIX probe created this junk file
    });

    test('WindowsApps Store-alias dirs are excluded (same trap resolveShellExe guards)', () => {
      const aliasDir = path.join(dir, 'Microsoft', 'WindowsApps');
      fs.mkdirSync(aliasDir, { recursive: true });
      fs.writeFileSync(path.join(aliasDir, 'storealias.exe'), '');
      process.env.PATH = `${aliasDir}${path.delimiter}${ORIGINAL_PATH ?? ''}`;
      expect(locateExecutableOnPath(['storealias'])).toBeNull();
    });
  });

  // ---------- B3/B4. run_javascript fallback wiring ----------
  describe('B3+B4: run_javascript fallback spawns the located interpreter directly', () => {
    test('after ENOENT on the candidates, the fallback spawns the PATH-located node — never cmd.exe', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-lowfix-node-'));
      fs.writeFileSync(path.join(dir, 'node.exe'), ''); // fake node on PATH
      process.env.PATH = `${dir}${path.delimiter}${ORIGINAL_PATH ?? ''}`;

      let call = 0;
      mockedSpawn.mockImplementation(() => {
        call++;
        return call <= 2 ? makeFakeProc({ emitError: true }) : makeFakeProc({ stdoutText: 'ran-ok' }); // npx ENOENT, node ENOENT, then the located exe works
      });

      const t = execTools.find((x) => x.name === 'run_javascript');
      const result: any = await t?.implementation({ javascript: 'console.log(1)' });

      expect(result.success).toBe(true);
      expect(result.data.output).toContain('ran-ok');
      expect(result.data.confidence).toBe('AMBIGUOUS'); // fallback path used
      // Third spawn: the located interpreter directly with the code as an argv token (no shell, no quoting layer)
      const thirdCall = mockedSpawn.mock.calls[2];
      expect(thirdCall[0]).toBe(path.join(dir, 'node.exe'));
      expect(thirdCall[1]).toEqual(['-e', 'console.log(1)']);
      // B4: the misquoted cmd.exe last-resort fallback is gone
      expect(mockedSpawn.mock.calls.some((c) => String(c[0]).includes('cmd.exe'))).toBe(false);
      // No shell probe: no spawn whose command string contains the old pipeline
      expect(mockedSpawn.mock.calls.some((c) => String(c[1]).includes('head -1'))).toBe(false);
    }, 15_000);
  });

  // ---------- B5. run_tests path containment ----------
  describe('B5: run_tests rejects absolute/outside test paths', () => {
    test('absolute path outside the working dir → rejected via validatePath, runner never spawned', async () => {
      (validatePath as jest.Mock).mockReturnValueOnce(false);
      const t = execTools.find((x) => x.name === 'run_tests');
      const result: any = await t?.implementation({ runner: 'pytest', file_or_dir: 'C:\\other-project\\tests' });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/inside the current working directory/i);
      expect(mockedSpawn).not.toHaveBeenCalled(); // pytest never pointed at the outside dir
      expect(validatePath).toHaveBeenCalledWith('C:\\other-project\\tests', '/test/working/dir');
    });

    test('traversal path → rejected (old S7 behavior preserved)', async () => {
      (validatePath as jest.Mock).mockReturnValueOnce(false);
      const t = execTools.find((x) => x.name === 'run_tests');
      const result: any = await t?.implementation({ runner: 'jest', file_or_dir: '../outside' });
      expect(result.success).toBe(false);
      expect(mockedSpawn).not.toHaveBeenCalled();
    });

    test('contained relative path proceeds to the runner (contract intact)', async () => {
      (validatePath as jest.Mock).mockReturnValueOnce(true);
      // Real temp wd containing a jest config so the runner's config gate passes (real fs.existsSync)
      const wd = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-lowfix-wd-'));
      fs.writeFileSync(path.join(wd, 'jest.config.cjs'), '');
      (require('../src/workingDir').getWorkingDir as jest.Mock).mockReturnValue(wd);
      mockedSpawn.mockImplementation(() => makeFakeProc({ stdoutText: 'Tests: 1 passed, 1 total' }));
      const t = execTools.find((x) => x.name === 'run_tests');
      const result: any = await t?.implementation({ runner: 'jest', file_or_dir: 'tests/unit' });
      expect(result.success).toBe(true);
      const runCall = mockedSpawn.mock.calls[0];
      // resolved against the working dir via resolvePath (the mocked resolver pins the wd prefix)
      expect(runCall[1]).toContain('/test/working/dir/tests/unit');
      // restore the shared wd mock for other tests in the file
      (require('../src/workingDir').getWorkingDir as jest.Mock).mockReturnValue('/test/working/dir');
    });
  });

  // ---------- B6. EncodedCommand budget documented correctly ----------
  describe('B6: run_powershell -EncodedCommand budget honesty', () => {
    test('description states the real ~10.5k script-char budget, not the overstated ~28k', () => {
      const t = execTools.find((x) => x.name === 'run_powershell');
      const desc = t?.description ?? '';
      expect(desc).toContain('~10.5k chars');
      expect(desc).toContain('28,000 base64 chars');
      expect(desc).not.toContain('~28k chars'); // the overstated claim is gone
    });

    test('budget math: 10,500 script chars → exactly 28,000 base64 chars (cap); 10,501 chars exceed it', () => {
      // base64(UTF-16LE): 2 bytes/char → 3/4 expansion. 10,500 chars = 21,000 bytes → 28,000 base64 chars.
      expect(Buffer.from('x'.repeat(10500), 'utf16le').toString('base64')).toHaveLength(28000);
      expect(Buffer.from('x'.repeat(10501), 'utf16le').toString('base64').length).toBeGreaterThan(28000);
    });
  });
});