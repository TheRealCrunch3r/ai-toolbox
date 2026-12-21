/**
 * 🔹 REVIEW FIX (2026-12-16, FINDING 3) — direct hermetic pins for the ContextGuard overflow marker.
 *
 * generateSessionContinuity()'s contract is ALWAYS RESOLVES (never throws) — every failure collapses to null so
 * compressHistory/promptPreprocessor keep their deterministic fallbacks. That contract made AutoTracker's
 * overflow backoff dead in production (the backoff matched a THROWN error that could never happen). The fix
 * records an overflow marker in the catch and exposes it via wasLastContinuityOverflow() (read-and-clear) —
 * these tests pin: overflow → null + marker true; non-overflow failure → null + marker false; the marker is
 * reset per attempt (a stale overflow can never arm a later unrelated null); consumption clears it.
 */

import { ContextGuard } from '../src/contextGuard';
import type { ContextGuardConfig } from '../src/contextGuard';

const BASE_CONFIG: ContextGuardConfig = {
  tokenLimit: 100_000,
  compressionPercent: 90,
  smartReading: false,
  summaryModel: 'test-summary-model',
  terminalFilterEnabled: false,
  terminalFilterLength: 0,
};

/** User message with ≥8 chars of real content (passes hasMeaningfulUserContent's gate). */
const MSGS = [{ role: 'user', content: 'fix the overflow backoff finding in autoTracker' }];

/** Guard whose model resolution throws the given error (getCachedModel → catch-all in generateSessionContinuity). */
function makeGuardThrowing(message: string): ContextGuard {
  const fakeClient = {
    llm: {
      model: async (_id: string): Promise<never> => {
        throw new Error(message);
      },
    },
  };
  return new ContextGuard(BASE_CONFIG, fakeClient as never);
}

describe('ContextGuard.generateSessionContinuity overflow marker (FINDING 3)', () => {
  let errSpy: jest.SpyInstance;

  beforeEach(() => {
    // The catch logs the failure via console.error — keep test output clean.
    errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    errSpy.mockRestore();
  });

  it('engine context-overflow: resolves null (never throws) AND records the marker', async () => {
    const guard = makeGuardThrowing(
      'Engine protocol predict stream returned an error: {"code":500,"message":"Context size has been exceeded.","type":"server_error"}',
    );

    const result = await guard.generateSessionContinuity(MSGS);
    expect(result).toBeNull(); // resolve-never-throws contract holds for this caller too
    expect(guard.wasLastContinuityOverflow()).toBe(true);
  });

  it('wasLastContinuityOverflow() is read-and-clear (consumption)', async () => {
    const guard = makeGuardThrowing('Context size has been exceeded.');

    await guard.generateSessionContinuity(MSGS);
    expect(guard.wasLastContinuityOverflow()).toBe(true);
    expect(guard.wasLastContinuityOverflow()).toBe(false); // consumed by the first read
  });

  it('non-overflow failure: resolves null WITHOUT the marker (no false backoff)', async () => {
    const guard = makeGuardThrowing('socket hang up (transient)');

    const result = await guard.generateSessionContinuity(MSGS);
    expect(result).toBeNull();
    expect(guard.wasLastContinuityOverflow()).toBe(false);
  });

  it('marker resets per attempt — a stale overflow cannot arm a later unrelated null', async () => {
    let failWithOverflow = true;
    const fakeClient = {
      llm: {
        model: async (_id: string): Promise<never> => {
          if (failWithOverflow) throw new Error('Context size has been exceeded.');
          throw new Error('socket hang up (transient)');
        },
      },
    };
    const guard = new ContextGuard(BASE_CONFIG, fakeClient as never);

    await guard.generateSessionContinuity(MSGS); // attempt 1: overflow → marker set (NOT consumed here)
    failWithOverflow = false;
    await guard.generateSessionContinuity(MSGS); // attempt 2: reset-at-start clears the stale marker; transient → stays false

    // Read now: FALSE proves the per-attempt reset ran (without it the attempt-1 marker would still be set).
    expect(guard.wasLastContinuityOverflow()).toBe(false);
  });
});
describe('ContextGuard.generateSessionContinuity expected-operational classification (21.12 peg-native fix)', () => {
  let logSpy: jest.SpyInstance;
  let errSpy: jest.SpyInstance;

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    logSpy.mockRestore();
    errSpy.mockRestore();
  });

  it('peg-native rejection: resolves null, logs via console.log, never console.error', async () => {
    const guard = makeGuardThrowing(
      'Engine protocol predict stream returned an error: {"code":500,"message":"The model produced output that does not match the expected peg-native format","type":"server_error"}',
    );

    const result = await guard.generateSessionContinuity(MSGS);
    expect(result).toBeNull();
    expect(errSpy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Arc C continuity generation rejected by engine'));
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('peg-native'));
  });

  it('cancel/cap interruption: resolves null via console.log, never console.error', async () => {
    const guard = makeGuardThrowing('Continuity generation stopped by user cancel or prediction cap');

    const result = await guard.generateSessionContinuity(MSGS);
    expect(result).toBeNull();
    expect(errSpy).not.toHaveBeenCalled();
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining('Arc C continuity generation interrupted'));
  });

  it('genuine failure: resolves null via console.error, no expected-operational console.log', async () => {
    const guard = makeGuardThrowing('socket hang up (transient)');

    const result = await guard.generateSessionContinuity(MSGS);
    expect(result).toBeNull();
    expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('Arc C continuity generation failed'));
    expect(logSpy).not.toHaveBeenCalled();
  });
});
