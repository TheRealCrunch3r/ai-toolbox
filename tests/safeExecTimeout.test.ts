/**
 * FINDING 1 FIX (2026-12-16 review) regression pins: safeExec timeout + stdin handling.
 *
 * Before the fix, safeExec ran with NO timeout and no kill path — a git credential prompt or any
 * interactive auth hung the tool forever. The fix: a wall cap (default DEFAULT_EXEC_TIMEOUT_MS,
 * per-call override via options.timeoutMs), SIGKILL on expiry, a clear rejection message, exactly-once
 * settlement, and stdin.end() immediately after spawn so interactive prompts can't hold stdin open.
 *
 * Exercises the REAL exported safeExec against real child processes (node itself as the target binary
 * via process.execPath — no git/PATH assumptions).
 */

import { safeExec, DEFAULT_EXEC_TIMEOUT_MS } from '../src/tools/gitGithubTools';

const NODE = process.execPath;

describe('safeExec timeout + stdin (FINDING 1)', () => {
  test('default timeout constant is a positive wall cap', () => {
    expect(DEFAULT_EXEC_TIMEOUT_MS).toBeGreaterThan(0);
  });

  test('happy path still resolves with stdout/stderr', async () => {
    const result = await safeExec([NODE, '-e', 'console.log("hi"); console.error("warn")'], { timeoutMs: 10_000 });
    expect(result.stdout).toBe('hi');
    expect(result.stderr).toBe('warn');
  });

  test('a hanging child is killed and rejected with a clear timeout error', async () => {
    // 60s sleeper with a 500ms cap — pre-fix this promise NEVER settled (the exact review finding).
    const start = Date.now();
    await expect(
      safeExec([NODE, '-e', 'setTimeout(() => {}, 60000)'], { timeoutMs: 500 })
    ).rejects.toThrow(/timed out after 500 ms and was killed/i);
    // The rejection must arrive promptly — proof the kill path works, not a late natural exit.
    expect(Date.now() - start).toBeLessThan(10_000);
  });

  test('timeout error mentions interactive input as the likely cause', async () => {
    await expect(
      safeExec([NODE, '-e', 'setTimeout(() => {}, 60000)'], { timeoutMs: 300 })
    ).rejects.toThrow(/interactive input/i);
  });

  test('stdin is closed on spawn — a child waiting for stdin EOF exits instead of hanging', async () => {
    // Without proc.stdin.end() this child would wait for input forever (the credential-prompt class).
    // With stdin closed it sees 'end' immediately and exits 0.
    const script = 'process.stdin.resume(); process.stdin.on("end", () => { console.log("eof"); process.exit(0); });';
    const result = await safeExec([NODE, '-e', script], { timeoutMs: 8_000 });
    expect(result.stdout).toContain('eof');
  });

  test('non-zero exit still rejects with the command detail (unchanged behavior)', async () => {
    await expect(
      safeExec([NODE, '-e', 'console.error("boom"); process.exit(3)'], { timeoutMs: 10_000 })
    ).rejects.toThrow(/exited with code 3.*boom/);
  });
});