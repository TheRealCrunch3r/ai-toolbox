/**
 * 16.12 review fixes — src/tools/executionTools.ts (pinned against the implementation):
 *  1. STDIN EPIPE CRASH: safeSpawn attaches an 'error' listener on the child stdin BEFORE write/end, so an
 *     early-exiting child (EPIPE / ERR_STREAM_DESTROYED) can never surface an uncaught exception.
 *  2. run_tests ALL-PASSED ON CRASH: a non-zero child exit — or a clean exit with no recognizable test
 *     summary — is reported as success:false with the exitCode surfaced; only a parsed, exit-0 run is
 *     success:true with allPassed.
 *  3. run_in_terminal POSIX: `launched` is set ONLY on a confirmed 'spawn' event; a missing terminal
 *     surfaces an async 'error' (ENOENT) that is handled (next candidate), never an uncaught crash and
 *     never a false success.
 */

import { EventEmitter } from 'events';
import { registerExecutionTools } from '../src/tools/executionTools';
import type { PluginConfig } from '../src/config';

// Mock child_process with a controllable fake proc factory (house pattern — see tests/runPowerShellTools.test.ts)
jest.mock('child_process', () => ({ spawn: jest.fn() }));
import { spawn as mockedSpawnFn } from 'child_process';
const mockedSpawn = mockedSpawnFn as unknown as jest.Mock;

jest.mock('../src/security', () => ({
  sanitizePowerShellScript: jest.fn().mockImplementation((script: string) => ({ safe: true as const, reason: undefined })),
  sanitizeCommand: jest.fn().mockImplementation((cmd: string) => ({
    safe: !cmd.includes('rm -rf'),
    reason: cmd.includes('rm -rf') ? 'Dangerous command' : undefined,
  })),
}));

jest.mock('../src/workingDir', () => ({
  getWorkingDir: jest.fn().mockReturnValue('/test/dir'),
  resolvePath: jest.fn().mockImplementation((p: string) => `/test/dir/${p}`),
}));

interface FakeProcOpts {
  stdoutText?: string;
  stderrText?: string;
  exitCode?: number;
  /** Emit an async stdin 'error' (EPIPE class) right after write() — simulates a child that exited early. */
  stdinErrorOnWrite?: boolean;
}

function makeFakeProc(opts: FakeProcOpts = {}): Record<string, unknown> & { stdin: EventEmitter & { write: (d: string) => void; end: () => void } } {
  const { stdoutText = '', stderrText = '', exitCode = 0, stdinErrorOnWrite = false } = opts;
  // REAL EventEmitter: an 'error' emit with NO listener throws synchronously — if src ever drops the swallow
  // listener, this test fails with the uncaught exception instead of passing vacuously.
  const stdin = new EventEmitter() as EventEmitter & { write: (d: string) => void; end: () => void };
  stdin.write = jest.fn((d: string) => {
    if (stdinErrorOnWrite) setImmediate(() => stdin.emit('error', Object.assign(new Error('write after end'), { code: 'EPIPE' })));
  });
  stdin.end = () => {};
  const proc = {
    pid: 4242,
    kill: jest.fn(),
    stdin,
    stdout: {
      on: (ev: string, cb: (d: Buffer) => void) => {
        if (ev === 'data' && stdoutText) setImmediate(() => cb(Buffer.from(stdoutText)));
      },
    },
    stderr: {
      on: (ev: string, cb: (d: Buffer) => void) => {
        if (ev === 'data' && stderrText) setImmediate(() => cb(Buffer.from(stderrText)));
      },
    },
    on: (ev: string, cb: (...a: unknown[]) => void) => {
      if (ev === 'close') setImmediate(() => cb(exitCode));
      return proc;
    },
  };
  return proc as ReturnType<typeof makeFakeProc>;
}

/** Fake launcher proc for run_in_terminal: fires ONLY the registration matching its intended event,
 *  asynchronously (like Node's spawn does for 'spawn'/'error'). */
function makeLauncherProc(event: 'spawn' | 'error'): Record<string, unknown> {
  const proc: Record<string, unknown> = {
    on: (ev: string, cb: (...a: unknown[]) => void) => {
      if (ev === event) {
        setImmediate(() => cb(event === 'error' ? Object.assign(new Error(`spawn ENOENT`), { code: 'ENOENT' }) : undefined));
      }
      return proc;
    },
    unref: () => {},
  };
  return proc;
}

interface ExecResult {
  success: boolean;
  data?: Record<string, unknown>;
  error?: string;
  exitCode?: number;
  stdout?: string;
  stderr?: string;
}

const tools = registerExecutionTools({} as unknown as PluginConfig);
function implOf(name: string): (a: Record<string, unknown>) => Promise<ExecResult> {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool "${name}" not registered (regression: tool registry changed?)`);
  return t.implementation as unknown as (a: Record<string, unknown>) => Promise<ExecResult>;
}

describe('16.12 review fixes — executionTools', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ---------- 1. stdin EPIPE swallowed ----------

  describe('safeSpawn stdin EPIPE', () => {
    test("attaches an 'error' listener on child stdin before writing input", async () => {
      const proc = makeFakeProc();
      mockedSpawn.mockReturnValue(proc);

      const executeCommandImpl = implOf('execute_command');
      const res = await executeCommandImpl({ command: 'cat', input: 'hello\n' });

      expect(res.success).toBe(true);
      expect(proc.stdin.listenerCount('error')).toBeGreaterThan(0); // the swallow listener exists
      expect(proc.stdin.write).toHaveBeenCalledWith('hello\n');
    });

    test('async stdin EPIPE after write does NOT crash the tool — the run still settles normally', async () => {
      // If src dropped the listener, the EventEmitter 'error' emit below would be an UNCAUGHT exception and this
      // suite would fail loudly (that is the regression signal — no vacuous pass possible).
      const proc = makeFakeProc({ stdinErrorOnWrite: true, stdoutText: 'done\n' });
      mockedSpawn.mockReturnValue(proc);

      const executeCommandImpl = implOf('execute_command');
      const res = await executeCommandImpl({ command: 'cat', input: 'hello\n' });

      expect(res.success).toBe(true); // child 'close' settles independently of the swallowed stdin error
      expect(res.data?.output).toContain('done');
    });
  });

  // ---------- 2. run_tests: no all-passed on crash ----------

  describe('run_tests failure semantics', () => {
    /** pytest runner: first spawn is the `python -c "import pytest"` probe, later spawns are the actual run. */
    function mockPytestProbeThen(runnerProc: Record<string, unknown>): void {
      let first = true;
      mockedSpawn.mockImplementation(() => {
        if (first) {
          first = false;
          return makeFakeProc({ exitCode: 0 }); // pytest importable
        }
        return runnerProc;
      });
    }

    test('non-zero exit → success:false with exitCode surfaced (collection error can never be all-passed)', async () => {
      mockPytestProbeThen(makeFakeProc({
        exitCode: 2,
        stderrText: 'ERROR: ./tests collection error — module not found',
      }));

      const runTestsImpl = implOf('run_tests');
      const res = await runTestsImpl({ runner: 'pytest' });

      expect(res.success).toBe(false);
      expect(res.exitCode).toBe(2);
      expect(res.error).toContain('code 2');
      expect(res.stderr).toContain('collection error'); // captured output rides along for inspection
    });

    test('exit 0 but NO recognizable summary → success:false (suite may never have run)', async () => {
      mockPytestProbeThen(makeFakeProc({ exitCode: 0, stdoutText: 'some unrelated chatter with no summary' }));

      const runTestsImpl = implOf('run_tests');
      const res = await runTestsImpl({ runner: 'pytest' });

      expect(res.success).toBe(false);
      expect(res.exitCode).toBe(0);
      expect(res.error).toMatch(/no recognizable test summary/i);
    });

    test('exit 0 WITH a parsed summary and zero failures → success:true, allPassed:true, exitCode 0', async () => {
      mockPytestProbeThen(makeFakeProc({ exitCode: 0, stdoutText: '===== 5 passed in 0.12s =====' }));

      const runTestsImpl = implOf('run_tests');
      const res = await runTestsImpl({ runner: 'pytest' });

      expect(res.success).toBe(true);
      expect(res.data?.exitCode).toBe(0);
      const summary = res.data?.summary as Record<string, unknown> | undefined;
      expect(summary?.allPassed).toBe(true);
      expect(summary?.passed).toBe(5);
      expect(summary?.failed).toBe(0);
    });
  });

  // ---------- 3. run_in_terminal POSIX: confirmed spawn only ----------

  describe('run_in_terminal POSIX launch confirmation', () => {
    const ORIGINAL_PLATFORM = process.platform;
    function asPosix(): void {
      Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    }
    function restorePlatform(): void {
      Object.defineProperty(process, 'platform', { value: ORIGINAL_PLATFORM, configurable: true });
    }

    test('all terminals ENOENT → success:false ("no suitable terminal"), every candidate probed, no crash', async () => {
      asPosix();
      try {
        mockedSpawn.mockImplementation(() => makeLauncherProc('error')); // xterm, gnome-terminal, konsole, xfce4-terminal all missing
        const runTerminalImpl = implOf('run_in_terminal');
        const res = await runTerminalImpl({ command: 'htop' });

        expect(res.success).toBe(false);
        expect(res.error).toMatch(/no suitable terminal emulator/i);
        expect(res.data?.launched).toBeUndefined();
        expect(mockedSpawn).toHaveBeenCalledTimes(4); // every candidate tried — never a false single success
      } finally {
        restorePlatform();
      }
    }, 15_000);

    test('first terminal ENOENT, second confirms spawn → success:true only after confirmation', async () => {
      asPosix();
      try {
        let call = 0;
        mockedSpawn.mockImplementation(() => makeLauncherProc(call++ === 0 ? 'error' : 'spawn'));
        const runTerminalImpl = implOf('run_in_terminal');
        const res = await runTerminalImpl({ command: 'htop' });

        expect(res.success).toBe(true);
        expect(res.data?.launched).toBe(true);
        expect(mockedSpawn).toHaveBeenCalledTimes(2); // stopped at the confirmed candidate
      } finally {
        restorePlatform();
      }
    }, 15_000);
  });
});