/**
 * Long-running process tracking and management
 *
 * 🔹 REVIEW FIX (2026-12-16, FINDING 2): register() now ACTUALLY SPAWNS the command. Pre-fix the manager was
 * pure bookkeeping — no child_process import existed anywhere, run_background_command "started" nothing while
 * its description promised a background process, check_background_command had no real stdout/stderr to report
 * and cancel_background_command could not kill anything. The spawn wiring mirrors executionTools' safeSpawn
 * house patterns: win32 delegates to Node's built-in shell path (spawn(command, [], { shell: true })), POSIX
 * runs /bin/sh -c; stdout/stderr accumulate incrementally into the manager record under a 10MB-per-stream cap
 * (the 02.12 CRASH-FIX unbounded-`+=` class is avoided — overflow is dropped with a visible truncation marker);
 * timeout_hours arms a real timer that tree-kills the child and marks the record; cancel() kills the process;
 * check() reports real status/exit code. The security gate (sanitizeCommand) stays at the tool layer
 * (src/tools/backgroundCommandTools.ts) exactly as for execute_command.
 */

import { spawn, type ChildProcess, type SpawnOptions } from 'child_process';
import type { PluginConfig} from './config';
import { getWorkingDir } from './workingDir';

export interface BackgroundCommand {
  id: string;
  command: string;
  name: string;
  startTime: number;
  timeoutHours: number;
  status: 'running' | 'completed' | 'cancelled' | 'errored';
  stdout?: string;
  stderr?: string;
  /** 🔹 FINDING 2 (additive): real child exit code, set on a clean 'close' — null when the child was killed
   *  (cancel/timeout) or signalled. check_background_command consumers see this as-is. */
  exitCode?: number | null;
}

/** 🔹 FINDING 2: per-stream capture cap — same 10 MB ceiling executionTools' safeSpawn pins (02.12 CRASH-FIX:
 *  unbounded `+=` on child streams threw RangeError near V8's max-string size and took the plugin process down).
 *  Overflow is dropped and a visible truncation marker rides in the captured text. */
const STREAM_CAP = 10 * 1024 * 1024;

/**
 * LOW review 16.12 (F6): hard cap on tracked command records. cleanup() has no production caller, so
 * without a cap the commands map grows once per run_background_command for the whole session. On
 * register(), the OLDEST non-running records (completed/errored/cancelled, insertion order = age
 * order) are evicted past the cap — running commands are never evicted. 200 finished records far
 * exceeds any realistic check/cancel window. cleanup() remains the explicit teardown hook (tests use it).
 */
const MAX_TRACKED_COMMANDS = 200;

export class BackgroundCommandManager {
  private commands: Map<string, BackgroundCommand>;
  private maxTimeoutHours: number;
  /** 🔹 FINDING 2: live child handles + timeout timers, keyed by command id (bookkeeping now owns real processes). */
  private processes: Map<string, ChildProcess>;
  private timers: Map<string, NodeJS.Timeout>;

  constructor(_config?: PluginConfig) {
    this.commands = new Map();
    this.processes = new Map();
    this.timers = new Map();
    this.maxTimeoutHours = 10; // Hard limit from tool specification
  }

  /**
   * Register a new background command AND spawn it. Validation runs BEFORE any spawn so invalid input never
   * starts a process. The caller is responsible for sanitizing `command` (sanitizeCommand gate lives in the
   * tool layer — same split as execute_command).
   */
  register(command: string, timeoutHours: number, name: string): string {
    if (timeoutHours < 0.1 || timeoutHours > this.maxTimeoutHours) {
      throw new Error(`Timeout must be between 0.1 and ${this.maxTimeoutHours} hours`);
    }

    if (!name || name.length === 0) {
      throw new Error('Command name is mandatory');
    }

    const id = this.generateId();

    const record: BackgroundCommand = {
      id,
      command,
      name,
      startTime: Date.now(),
      timeoutHours,
      status: 'running',
    };

    this.commands.set(id, record);
    this.evictOldestFinishedCommands(); // LOW review 16.12 (F6): bound growth (never evicts 'running')
    this.spawnCommand(id, record, command, timeoutHours);

    return id;
  }

  /** LOW review 16.12 (F6): evict oldest FINISHED records (completed/errored/cancelled) past the cap.
   *  Map insertion order = age order; running commands are skipped so an active process is never lost. */
  private evictOldestFinishedCommands(): void {
    for (const [cid, cmd] of this.commands.entries()) {
      if (this.commands.size <= MAX_TRACKED_COMMANDS) break;
      if (cmd.status !== 'running') {
        this.commands.delete(cid);
        // Defensive: non-running records hold no live timer/proc — clear any residue.
        const timerId = this.timers.get(cid);
        if (timerId) { clearTimeout(timerId); this.timers.delete(cid); }
        this.processes.delete(cid);
      }
    }
  }

  /**
   * 🔹 FINDING 2: the actual spawn. Shell handling is consistent with executionTools' safeSpawn: on win32 the
   * command line travels as ONE string through Node's built-in shell path (GATE-4: hand-assembled cmd.exe
   * variants corrupted grandchild argv for lines containing double quotes); POSIX runs /bin/sh -c.
   */
  private spawnCommand(id: string, record: BackgroundCommand, command: string, timeoutHours: number): void {
    const isWindows = process.platform === 'win32';
    const spawnOptions: SpawnOptions = {
      stdio: ['pipe', 'pipe', 'pipe'],
      cwd: getWorkingDir(),
      windowsHide: true,
    };

    let proc: ChildProcess;
    try {
      if (isWindows) {
        proc = spawn(command, [], { ...spawnOptions, shell: true as const });
      } else {
        proc = spawn('/bin/sh', ['-c', command], spawnOptions);
      }
    } catch (err) {
      // Synchronous spawn failure (rare) — record it instead of leaving a phantom 'running' entry.
      record.status = 'errored';
      record.stderr = `Spawn failed: ${err instanceof Error ? err.message : String(err)}`;
      return;
    }

    this.processes.set(id, proc);

    // Incremental capture under the STREAM_CAP — the unbounded-`+=` crash class is structurally gone: once a
    // stream hits the cap its further chunks are dropped and a visible marker rides in the text (house idiom,
    // executionTools safeSpawn 02.12 CRASH-FIX).
    let stdoutCapped = false;
    let stderrCapped = false;

    proc.stdout?.on('data', (data: Buffer) => {
      if (stdoutCapped) return;
      const current = record.stdout ?? '';
      const room = STREAM_CAP - current.length;
      if (data.byteLength <= room) {
        record.stdout = current + data.toString();
        return;
      }
      record.stdout = current + data.toString('utf8', 0, Math.max(room, 0)) +
        '\n… (truncated for size: child stdout exceeded 10 MB capture cap)';
      stdoutCapped = true;
    });

    proc.stderr?.on('data', (data: Buffer) => {
      if (stderrCapped) return;
      const current = record.stderr ?? '';
      const room = STREAM_CAP - current.length;
      if (data.byteLength <= room) {
        record.stderr = current + data.toString();
        return;
      }
      record.stderr = current + data.toString('utf8', 0, Math.max(room, 0)) +
        '\n… (truncated for size: child stderr exceeded 10 MB capture cap)';
      stderrCapped = true;
    });

    // 🔹 FINDING 2: timeout_hours kill — timer → tree-kill → mark. Unref'd so a pending background command can
    // never hold the host process open; jest fake timers still fire unref'd timers when advanced.
    const timerId = setTimeout(() => {
      this.timers.delete(id);
      if (record.status !== 'running') return; // cancelled / already closed — nothing to kill or mark
      this.killProcessTree(proc);
      record.status = 'errored';
      record.exitCode = null;
      record.stderr = (record.stderr ?? '') + `\nCommand exceeded timeout (${timeoutHours} hours) — process killed.`;
    }, Math.round(timeoutHours * 60 * 60 * 1000));
    if (typeof timerId.unref === 'function') timerId.unref();
    this.timers.set(id, timerId);

    proc.on('close', (code: number | null) => {
      this.timers.delete(id);
      this.processes.delete(id);
      // A kill (cancel/timeout) already moved the record out of 'running' — never overwrite that verdict
      // with a late 'close'. Clean exits report the real status + exit code.
      if (record.status === 'running') {
        record.status = 'completed';
        record.exitCode = code;
      }
    });

    proc.on('error', (err) => {
      this.timers.delete(id);
      this.processes.delete(id);
      if (record.status === 'running') {
        record.status = 'errored';
        record.exitCode = null;
        record.stderr = (record.stderr ?? '') + `\nSpawn failed: ${err instanceof Error ? err.message : String(err)}`;
      }
    });
  }

  /**
   * 🔹 FINDING 2: best-effort TREE kill (house idiom from executionTools' settle/timeout paths). On win32 the
   * child under shell:true is cmd.exe and the real command is a GRANDCHILD — a bare proc.kill() would orphan it;
   * taskkill /T reaches the whole tree. POSIX proc.kill() alone matches the existing safeSpawn behavior.
   */
  private killProcessTree(proc: ChildProcess): void {
    try { proc.kill(); } catch { /* already gone */ }
    if (process.platform === 'win32' && typeof proc.pid === 'number') {
      try {
        spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
          .on('error', () => {});
      } catch { /* best-effort */ }
    }
  }

  /**
   * Check status and output of a background command — reports the REAL record (status, captured stdout/stderr,
   * exit code). The elapsed-time fallback stays as a safety net; the spawn timer is the primary timeout mechanism.
   */
  check(id: string): BackgroundCommand | null {
    const command = this.commands.get(id);
    if (!command) return null;

    // Safety net: timeout exceeded without the timer having fired (should not happen — the timer marks at the
    // exact deadline) — kill the process too, so the fallback can never leave a live orphan behind.
    const elapsedHours = (Date.now() - command.startTime) / (1000 * 60 * 60);
    if (elapsedHours > command.timeoutHours && command.status === 'running') {
      const proc = this.processes.get(id);
      if (proc) {
        this.killProcessTree(proc);
        this.processes.delete(id);
      }
      const timerId = this.timers.get(id);
      if (timerId) { clearTimeout(timerId); this.timers.delete(id); }
      command.status = 'errored';
      command.exitCode = null;
      command.stderr = `Command exceeded timeout (${command.timeoutHours} hours)`;
    }

    return command;
  }

  /**
   * Cancel a running background command — 🔹 FINDING 2: ACTUALLY kills the process (tree kill on win32),
   * marks the record, and disarms the timeout timer.
   */
  cancel(id: string): boolean {
    const command = this.commands.get(id);
    if (!command || command.status !== 'running') return false;

    const proc = this.processes.get(id);
    if (proc) {
      this.killProcessTree(proc);
      this.processes.delete(id);
    }
    const timerId = this.timers.get(id);
    if (timerId) {
      clearTimeout(timerId);
      this.timers.delete(id);
    }

    command.status = 'cancelled';
    command.exitCode = null;
    return true;
  }

  /**
   * Get all active commands
   */
  getActiveCommands(): BackgroundCommand[] {
    return Array.from(this.commands.values())
      .filter(c => c.status === 'running');
  }

  /**
   * Remove completed/errored/cancelled commands after cleanup period
   */
  cleanup(maxAgeHours: number = 24): void {
    const now = Date.now();
    for (const [id, command] of this.commands.entries()) {
      if (command.status !== 'running') {
        const ageHours = (now - command.startTime) / (1000 * 60 * 60);
        if (ageHours > maxAgeHours) {
          this.commands.delete(id);
          // Defensive: non-running records should hold no live timer/proc — clear any residue.
          const timerId = this.timers.get(id);
          if (timerId) { clearTimeout(timerId); this.timers.delete(id); }
          this.processes.delete(id);
        }
      }
    }
  }

  /**
   * Generate unique command ID
   */
  private generateId(): string {
    return `bg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  }

  /**
   * Get total count of registered commands
   */
  getCount(): number {
    return this.commands.size;
  }
}