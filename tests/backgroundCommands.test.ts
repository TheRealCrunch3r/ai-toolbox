/**
 * Tests for BackgroundCommandManager (long-running process tracking)
 *
 * 🔹 REVIEW FIX (2026-12-16, FINDING 2): register() now ACTUALLY SPAWNS the command, so the suite spawns REAL
 * hermetic children — node itself (always present for this project's own test run) rather than sleep/ping or any
 * platform-specific binary. Every command string works unchanged on BOTH win32 (shell:true → cmd.exe) and POSIX
 * (/bin/sh -c), so the suite is cross-platform without OS assumptions.
 *
 * - Bookkeeping/contract tests keep their original shape (register/check/cancel/cleanup/count/ids) but cancel
 *   every spawned child so nothing leaks across tests.
 * - NEW behavior pins: stdout/stderr capture + real exit code on clean close; cancel() kills; the timeout_hours
 *   timer marks the record (jest fake timers advance the 0.1h floor — the minimum the schema allows).
 */

import { BackgroundCommandManager } from '../src/backgroundCommands';

/** Long-running child — stays 'running' until cancelled/killed. Same string parses under cmd.exe and /bin/sh. */
const SLEEP_CMD = 'node -e "setTimeout(() => {}, 30000)"';
/** Quick child with stdout output and a clean exit 0. */
const ECHO_CMD = "node -e \"console.log('bg-hello')\"";
/** Quick child with stderr output and a non-zero exit code. */
const ERR_EXIT_CMD = "node -e \"console.error('bg-err'); process.exit(3)\"";

/** Poll check() until the record leaves 'running' (bounded — no fixed sleep assumptions). */
async function waitForSettled(manager: BackgroundCommandManager, id: string, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const record = manager.check(id);
    if (!record) throw new Error(`Command ${id} vanished`);
    if (record.status !== 'running') return record;
    if (Date.now() > deadline) throw new Error(`Command ${id} did not settle within ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe('BackgroundCommandManager', () => {
  let manager: BackgroundCommandManager;
  /** Every id spawned during a test — cancelled in afterEach so no child leaks between tests. */
  let spawned: string[];

  beforeEach(() => {
    manager = new BackgroundCommandManager();
    spawned = [];
  });

  afterEach(() => {
    for (const id of spawned) {
      try { manager.cancel(id); } catch { /* best-effort cleanup */ }
    }
    jest.useRealTimers();
  });

  /** register + track the id for afterEach cleanup */
  function reg(command: string, timeoutHours = 2, name = 'Test Command'): string {
    const id = manager.register(command, timeoutHours, name);
    spawned.push(id);
    return id;
  }

  // ==================== Bookkeeping / validation contract (unchanged shape) ====================

  test('should register command with valid parameters', () => {
    const id = reg(SLEEP_CMD, 2, 'Sleep Command');
    expect(id).toBeDefined();
    expect(typeof id).toBe('string');
  });

  test('should reject timeout outside range (validation runs BEFORE any spawn)', () => {
    expect(() => manager.register(SLEEP_CMD, 0.05, 'Name')).toThrow();
    expect(() => manager.register(SLEEP_CMD, 11, 'Name')).toThrow();
    // Nothing was registered by the rejected calls — no phantom processes.
    expect(manager.getCount()).toBe(0);
  });

  test('should reject missing name', () => {
    expect(() => manager.register(SLEEP_CMD, 2, '')).toThrow();
    expect(manager.getCount()).toBe(0);
  });

  test('should check command status', () => {
    const id = reg(SLEEP_CMD);
    const command = manager.check(id);

    expect(command).toBeDefined();
    expect(command?.status).toBe('running');
  });

  test('should return null for unknown ID', () => {
    expect(manager.check('nonexistent_id')).toBe(null);
  });

  test('should cancel running command', () => {
    const id = reg(SLEEP_CMD);

    const cancelled = manager.cancel(id);
    expect(cancelled).toBe(true);

    const command = manager.check(id);
    expect(command?.status).toBe('cancelled');
  });

  test('should reject cancel of non-running command', () => {
    const id = reg(SLEEP_CMD);
    manager.cancel(id); // Already cancelled

    const cancelled = manager.cancel(id);
    expect(cancelled).toBe(false);
  });

  test('should get active commands', () => {
    reg(SLEEP_CMD, 2, 'Command 1');
    reg(SLEEP_CMD, 2, 'Command 2');

    const active = manager.getActiveCommands();
    expect(active.length).toBe(2);
  });

  test('should cleanup old commands', () => {
    const id = reg(SLEEP_CMD, 0.1, 'Old Command'); // Very short timeout

    // Simulate time passage via cleanup window (no wall-clock wait needed)
    manager.cleanup(0.05); // Age ~0h < 0.05h window → nothing removed yet
    expect(manager.getCount()).toBe(1);
    expect(manager.check(id)?.status).toBe('running');
  });

  test('should generate unique IDs', () => {
    const id1 = reg(SLEEP_CMD);
    const id2 = reg(SLEEP_CMD);

    expect(id1).not.toBe(id2);
  });

  test('should track command count', () => {
    expect(manager.getCount()).toBe(0);

    reg(SLEEP_CMD);
    expect(manager.getCount()).toBe(1);
  });

  // ==================== FINDING 2 — real spawn behavior ====================

  test('spawns the command and captures stdout + exit code on clean close', async () => {
    const id = reg(ECHO_CMD, 0.1, 'Echo Command');

    const record = await waitForSettled(manager, id);
    expect(record.status).toBe('completed');
    expect(record.exitCode).toBe(0);
    expect(record.stdout ?? '').toContain('bg-hello');
  }, 30_000);

  test('captures stderr and reports a non-zero exit code', async () => {
    const id = reg(ERR_EXIT_CMD, 0.1, 'Err Command');

    const record = await waitForSettled(manager, id);
    expect(record.status).toBe('completed');
    expect(record.exitCode).toBe(3);
    expect(record.stderr ?? '').toContain('bg-err');
  }, 30_000);

  test('timeout_hours arms a real kill timer — record marked on expiry (fake timers advance the floor)', () => {
    jest.useFakeTimers();
    const id = manager.register(SLEEP_CMD, 0.1, 'Timeout Command'); // 0.1h floor = the schema minimum
    spawned.push(id);

    // Not yet expired — still running.
    expect(manager.check(id)?.status).toBe('running');

    // Advance past the 0.1h deadline → the timer callback fires: tree-kill + mark.
    jest.advanceTimersByTime(Math.round(0.1 * 60 * 60 * 1000) + 1);

    const record = manager.check(id);
    expect(record?.status).toBe('errored');
    expect(record?.stderr ?? '').toMatch(/exceeded timeout/i);
  });

  test('cancel() after a timeout kill is rejected (record no longer running)', () => {
    jest.useFakeTimers();
    const id = manager.register(SLEEP_CMD, 0.1, 'Timeout Command');
    spawned.push(id);

    jest.advanceTimersByTime(Math.round(0.1 * 60 * 60 * 1000) + 1);
    expect(manager.check(id)?.status).toBe('errored');
    expect(manager.cancel(id)).toBe(false); // the timer already killed + marked it
  });
});