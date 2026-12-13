/**
 * FIX-A-RACE (13.12, owner GO — overflow incident 21:05, tasks 310638/310659) — boundary pins for the two
 * serialization guards added to AutoTracker's mid-loop checkpoint path:
 *
 *  1. _continuityInFlight: guardMidLoopThreshold() is fired fire-and-forget from toolsProvider after EVERY tool
 *     result. A slow generateSessionContinuity() predict must not be overlapped by a second evaluation — the
 *     overlapping call defers ({ fired: false }) and re-evaluates on a later tool result once the first finishes.
 *  2. Overflow backoff (_midLoopOverflowBackoffUntil): when the continuity predict dies with the engine's
 *     "Context size has been exceeded" error (KV-cache exhaustion under concurrent predicts at high fill), the
 *     guard must NOT re-fire the same doomed full-transcript predict on the very next tool result — it stays quiet
 *     for MID_LOOP_OVERFLOW_BACKOFF_MS. Non-overflow summary failures keep the old immediate-retry behavior.
 *
 * Telemetry-only checkpoints remain saved in both cases (the model-generated summary is what gets deferred) —
 * no data-loss regression vs. pre-fix behavior. jest.mock registry note mirrors tests/autoTracker.test.ts.
 * Storage-mock note: autoSaveSessionMemory constructs the injected testStorageManager (`new Ctor()`), so the mock
 * must be a CLASS whose instances expose addEntry() — entries are recorded into a caller-owned array.
 */

jest.mock('../src/sessionSummaryPersist', () => ({ persistGeneratedSessionSummary: jest.fn() }));

import { AutoTracker } from '../src/autoTracker';
import * as sessionSummaryPersist from '../src/sessionSummaryPersist';

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** >10 messages so the keep-last-10 exclusion leaves a summarizable slice (Arc-C convention). */
const MSGS = Array.from({ length: 20 }, (_, i) => ({ role: 'user', content: `msg ${i}` }));

/** Class-based storage mock (constructor-injected per autoSaveSessionMemory's contract); records entries. */
function makeStorageMock(recorder: unknown[]): unknown {
  return class MockContextStorageManager {
    async addEntry(entry: unknown): Promise<void> {
      recorder.push(entry);
    }
  };
}

describe('FIX-A-RACE (1) — continuity-predict serialization (_continuityInFlight)', () => {
  it('overlapping mid-loop evaluation defers ({fired:false}) while a continuity predict is in flight', async () => {
    const entries: unknown[] = [];
    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      makeStorageMock(entries),
    );

    let releaseGenerator: (() => void) | undefined;
    tracker.setContinuityGuardGetter(() => ({
      generateSessionContinuity: () =>
        new Promise<null>((resolve) => {
          releaseGenerator = () => resolve(null);
        }),
    }));

    // First crossing (80.5% usage) — fires, writes telemetry, then blocks inside the generator predict.
    const p1 = tracker.guardMidLoopThreshold(80_000, 500, 100_000, { fullSummaryMessages: MSGS });
    await tick(); // macrotask boundary: flushes the await chain up to the blocked generator

    // Second evaluation while the first predict is still in flight — must defer, NOT issue a second predict.
    const p2 = tracker.guardMidLoopThreshold(85_000, 500, 100_000, { fullSummaryMessages: MSGS });
    await expect(p2).resolves.toEqual({ fired: false });

    // Release the first predict; it completes cleanly (generator null → canonical slot untouched by contract).
    releaseGenerator?.();
    const r1 = await p1;
    expect(r1.saved).toBe(true);
    expect(sessionSummaryPersist.persistGeneratedSessionSummary).not.toHaveBeenCalled();
    // Exactly ONE telemetry checkpoint entry written — the deferred evaluation added none.
    expect(entries).toHaveLength(1);
  });

  it('the in-flight flag is released after completion, so later crossings can fire again', async () => {
    const entries: unknown[] = [];
    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      makeStorageMock(entries),
    );
    let calls = 0;
    tracker.setContinuityGuardGetter(() => ({
      generateSessionContinuity: () => {
        calls++;
        return Promise.resolve(null);
      },
    }));

    await tracker.guardMidLoopThreshold(80_000, 500, 100_000, { fullSummaryMessages: MSGS });
    // Growth past the hysteresis floor (max(4096, 5% of 100k) = 5000) → second crossing fires (flag was released).
    const r2 = await tracker.guardMidLoopThreshold(86_000, 500, 100_000, { fullSummaryMessages: MSGS });
    expect(r2.saved).toBe(true);
    expect(calls).toBe(2);
  });
});

describe('FIX-A-RACE (2) — overflow-error backoff (_midLoopOverflowBackoffUntil)', () => {
  const OVERFLOW_ERR = new Error(
    'Engine protocol predict stream returned an error: {"code":500,"message":"Context size has been exceeded.","type":"server_error"}',
  );

  it('after a context-exceeded failure the next immediate evaluation defers (no retry-hammering)', async () => {
    const entries: unknown[] = [];
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      makeStorageMock(entries),
    );
    tracker.setContinuityGuardGetter(() => ({
      generateSessionContinuity: () => Promise.reject(OVERFLOW_ERR),
    }));

    // Crossing fires; the summary predict dies on overflow — checkpoint (telemetry) still saved, non-fatal.
    const r1 = await tracker.guardMidLoopThreshold(80_000, 500, 100_000, { fullSummaryMessages: MSGS });
    expect(r1.saved).toBe(true); // telemetry checkpoint persisted despite the summary failure (pre-existing contract)
    expect(warnSpy.mock.calls.some((c) => String(c[0]).includes('context overflow'))).toBe(true);

    // Immediate next tool-result evaluation — MUST defer inside the backoff window, no second predict.
    const r2 = await tracker.guardMidLoopThreshold(81_000, 500, 100_000, { fullSummaryMessages: MSGS });
    expect(r2).toEqual({ fired: false });
    // No additional telemetry write from the deferred evaluation.
    expect(entries).toHaveLength(1);

    warnSpy.mockRestore();
  });

  it('NON-overflow summary failures keep immediate retry behavior (backoff NOT armed)', async () => {
    const entries: unknown[] = [];
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      makeStorageMock(entries),
    );
    let calls = 0;
    tracker.setContinuityGuardGetter(() => ({
      generateSessionContinuity: () => {
        calls++;
        return Promise.reject(new Error('socket hang up (transient)'));
      },
    }));

    await tracker.guardMidLoopThreshold(80_000, 500, 100_000, { fullSummaryMessages: MSGS });
    // Past the hysteresis floor → fires again immediately; a transient failure must NOT trigger the overflow backoff.
    const r2 = await tracker.guardMidLoopThreshold(86_000, 500, 100_000, { fullSummaryMessages: MSGS });
    expect(r2.saved).toBe(true);
    expect(calls).toBe(2);

    errSpy.mockRestore();
  });
});