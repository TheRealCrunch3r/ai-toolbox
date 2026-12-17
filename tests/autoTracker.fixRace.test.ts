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

import { AutoTracker, AutoTrackState } from '../src/autoTracker';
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

  /**
   * 🔹 REVIEW FIX (16.12, M-3 — TOCTOU): the flag used to be set only INSIDE autoSaveSessionMemory()'s
   * full-summary branch — AFTER the flush and telemetry-addEntry awaits. The two tests above block the
   * generator only AFTER that set, so the pre-await window was untested. The guard now claims the flag
   * SYNCHRONOUSLY before its first await; this test pins that window: the first evaluation is blocked
   * inside storage I/O (no predict exists yet) and the overlapping evaluation must defer. The trailing
   * third evaluation also pins that the TELEMETRY-ONLY path releases the flag (outer try/finally — without
   * it the flag would stick after a save that never entered the predict branch, and every later evaluation
   * would defer forever).
   */
  it('defers an overlapping evaluation during the FIRST evaluation\'s pre-await window (flag claimed before the first await)', async () => {
    const entries: unknown[] = [];
    let signalFlushStarted: (() => void) | undefined;
    let releaseFlush: (() => void) | undefined;
    const flushStarted = new Promise<void>((resolve) => { signalFlushStarted = () => resolve(); });
    let addEntryCalls = 0;

    // Class-based storage mock: the FIRST addEntry (guard#1's flushed action) blocks until released;
    // later calls pass through. Pre-fix the in-flight flag was still FALSE while blocked here — guard#2
    // would have proceeded to a SECOND full evaluation instead of deferring.
    class BlockingFlushStorage {
      async addEntry(entry: unknown): Promise<void> {
        addEntryCalls++;
        entries.push(entry);
        if (addEntryCalls === 1) {
          signalFlushStarted?.(); // guard#1 has reached its FIRST storage write — deterministic handoff
          await new Promise<void>((resolve) => { releaseFlush = () => resolve(); });
        }
      }
    }

    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      BlockingFlushStorage,
    );
    // One buffered action so guard#1's flush issues real storage I/O — the await window the flag must already cover.
    tracker.analyzeMessage('I decided to serialize mid-loop evaluations');

    // First crossing (80.5% usage), telemetry-only (no fullSummaryMessages) — fires, then blocks inside the flush.
    const p1 = tracker.guardMidLoopThreshold(80_000, 500, 100_000);
    await flushStarted; // guard#1 is now suspended inside its FIRST storage write

    // Overlapping evaluation with growth past the hysteresis floor (+6000 ≥ 5000) — ONLY the in-flight flag
    // can stop it now; pre-fix this ran a second full evaluation.
    const p2 = tracker.guardMidLoopThreshold(86_000, 500, 100_000);
    await expect(p2).resolves.toEqual({ fired: false });

    // Release the first evaluation; it completes cleanly (telemetry-only — checkpoint entry saved).
    releaseFlush?.();
    const r1 = await p1;
    expect(r1.saved).toBe(true);
    // Exactly ONE flushed action + ONE telemetry checkpoint — the deferred evaluation wrote nothing.
    expect(entries).toHaveLength(2);
    expect(entries.filter(e => (e as { tags?: string[] })?.tags?.includes('auto_checkpoint'))).toHaveLength(1);

    // The telemetry-only path must also RELEASE the flag (outer try/finally) — a later crossing can fire again.
    const r3 = await tracker.guardMidLoopThreshold(90_000, 500, 100_000); // growth +10000 ≥ floor 5000
    expect(r3.saved).toBe(true);
    expect(entries).toHaveLength(3); // + one more telemetry checkpoint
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

/**
 * 🔹 REVIEW FIX (2026-12-16, FINDING 3) — the PRODUCTION outcome shape. The real ContextGuard.generateSessionContinuity
 * NEVER throws (its catch-all converts engine context-overflow into `return null`), so the thrown-error tests above
 * only ever ran against injected rejecting generators. The production overflow therefore landed in the null-branch
 * and the backoff was dead code. These tests pin the null + overflow-marker path against a mock that mimics the real
 * guard's outcome (resolve null + read-and-clear wasLastContinuityOverflow()), and the no-marker null case that must
 * NOT arm the backoff. The thrown-error path above stays untouched and must keep passing (both paths work).
 */
describe('FIX-A-RACE (3) — null + overflow-marker backoff (production guard shape, FINDING 3)', () => {
  /** Mock mimicking the real ContextGuard: never throws; on overflow records the marker and resolves null;
   *  wasLastContinuityOverflow() is read-and-clear exactly like the real method. */
  function makeOverflowGuardMock(state: { markerSet: boolean }) {
    return {
      generateSessionContinuity: () => {
        // Real guard resets the marker at attempt start, then the engine-overflow path records it + resolves null.
        state.markerSet = true;
        return Promise.resolve(null);
      },
      wasLastContinuityOverflow: () => {
        const hit = state.markerSet;
        state.markerSet = false; // consume on read
        return hit;
      },
    };
  }

  it('generator resolving null WITH the overflow marker armed backs off (no retry-hammering)', async () => {
    const entries: unknown[] = [];
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      makeStorageMock(entries),
    );
    const state = { markerSet: false };
    tracker.setContinuityGuardGetter(() => makeOverflowGuardMock(state));

    // Crossing fires; the predict resolves null WITH the marker set — checkpoint (telemetry) still saved.
    const r1 = await tracker.guardMidLoopThreshold(80_000, 500, 100_000, { fullSummaryMessages: MSGS });
    expect(r1.saved).toBe(true); // telemetry checkpoint persisted despite the overflow (pre-existing contract)
    expect(warnSpy.mock.calls.some((c) => String(c[0]).includes('context overflow'))).toBe(true);
    expect(state.markerSet).toBe(false); // marker consumed by the backoff arm

    // Immediate next tool-result evaluation — MUST defer inside the backoff window, no second predict.
    const r2 = await tracker.guardMidLoopThreshold(81_000, 500, 100_000, { fullSummaryMessages: MSGS });
    expect(r2).toEqual({ fired: false });
    // No additional telemetry write from the deferred evaluation.
    expect(entries).toHaveLength(1);

    warnSpy.mockRestore();
  });

  it('generator resolving null WITHOUT the marker keeps immediate retry (backoff NOT armed)', async () => {
    const entries: unknown[] = [];
    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      makeStorageMock(entries),
    );
    let calls = 0;
    tracker.setContinuityGuardGetter(() => ({
      generateSessionContinuity: () => {
        calls++;
        return Promise.resolve(null); // benign null (e.g. no summary model wired) — no marker
      },
      wasLastContinuityOverflow: () => false, // real guard: this attempt did NOT overflow
    }));

    await tracker.guardMidLoopThreshold(80_000, 500, 100_000, { fullSummaryMessages: MSGS });
    // Past the hysteresis floor → fires again immediately; a benign null must NOT trigger the overflow backoff.
    const r2 = await tracker.guardMidLoopThreshold(86_000, 500, 100_000, { fullSummaryMessages: MSGS });
    expect(r2.saved).toBe(true);
    expect(calls).toBe(2);
  });

  it('guards WITHOUT wasLastContinuityOverflow still work (legacy/hermetic mocks — null path, no arm)', async () => {
    const entries: unknown[] = [];
    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      makeStorageMock(entries),
    );
    let calls = 0;
    tracker.setContinuityGuardGetter(() => ({
      generateSessionContinuity: () => {
        calls++;
        return Promise.resolve(null); // no marker method at all — the optional probe must be skipped safely
      },
    }));

    await tracker.guardMidLoopThreshold(80_000, 500, 100_000, { fullSummaryMessages: MSGS });
    const r2 = await tracker.guardMidLoopThreshold(86_000, 500, 100_000, { fullSummaryMessages: MSGS });
    expect(r2.saved).toBe(true);
    expect(calls).toBe(2);
  });
});

/**
 * 🔹 REVIEW FIX (16.12, LOW — checkpoint/mid-loop overlap): checkAndSaveTokenThreshold() never consulted
 * _continuityInFlight, so a user-message checkpoint predict could overlap an in-flight mid-loop predict. The
 * checkpoint path now DEFERS before the FSM transition (mirroring guardMidLoopThreshold()'s defer semantics —
 * nothing consumed, re-evaluated on the next call) and claims the flag SYNCHRONOUSLY around its own flush/save
 * (M-3 discipline), so an overlapping mid-loop evaluation defers against IT too.
 */
describe('REVIEW FIX (16.12, LOW) — checkAndSaveTokenThreshold respects _continuityInFlight', () => {
  it('a user-message checkpoint DEFERS while a mid-loop continuity predict is in flight (nothing consumed)', async () => {
    const entries: unknown[] = [];
    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      makeStorageMock(entries),
    );

    let releaseGenerator: (() => void) | undefined;
    let generatorCalls = 0;
    tracker.setContinuityGuardGetter(() => ({
      generateSessionContinuity: () => {
        generatorCalls++;
        return new Promise<null>((resolve) => {
          releaseGenerator = () => resolve(null);
        });
      },
    }));

    // Mid-loop crossing fires and blocks inside the continuity predict — flag claimed (M-3), predict in flight.
    const p1 = tracker.guardMidLoopThreshold(80_000, 500, 100_000, { fullSummaryMessages: MSGS });
    await tick(); // macrotask boundary: flushes the await chain up to the blocked generator

    // User-message checkpoint while the predict is in flight — must DEFER: no second predict, no FSM transition,
    // no telemetry write. Pre-fix this ran a full overlapping evaluation (the gap this fix closes).
    const deferred = await tracker.checkAndSaveTokenThreshold(80_000, 100_000, 5, { fullSummaryMessages: MSGS });
    expect(deferred).toEqual({ triggered: false, saved: false });
    expect(generatorCalls).toBe(1); // only the mid-loop predict exists — the deferred checkpoint issued none
    expect(entries).toHaveLength(1); // mid-loop telemetry already written; the deferred checkpoint added NOTHING
    expect(tracker.getState()).toBe(AutoTrackState.IDLE); // defer happens BEFORE the FSM transition

    // Release the mid-loop predict; it completes cleanly (generator null → canonical slot untouched).
    releaseGenerator?.();
    const r1 = await p1;
    expect(r1.saved).toBe(true);
    expect(entries).toHaveLength(1); // still exactly the mid-loop telemetry checkpoint

    // After the predict finished the checkpoint path proceeds normally — defer is not a loss (next call re-evaluates).
    const after = await tracker.checkAndSaveTokenThreshold(80_000, 100_000, 5);
    expect(after.triggered).toBe(true);
    expect(after.saved).toBe(true);
    expect(tracker.getState()).toBe(AutoTrackState.CONFIRMED);
    expect(entries).toHaveLength(2); // + checkpoint telemetry entry
  });

  it('the checkpoint path claims the flag around its own save — an overlapping mid-loop evaluation defers', async () => {
    const entries: unknown[] = [];
    let signalAddEntry: (() => void) | undefined;
    let releaseAddEntry: (() => void) | undefined;
    const addEntryStarted = new Promise<void>((resolve) => { signalAddEntry = () => resolve(); });
    let addEntryCalls = 0;

    // Telemetry-only checkpoint (no fullSummaryMessages) — blocks inside the checkpoint's FIRST addEntry, before any
    // predict exists. Pre-fix the flag was FALSE in this window (only autoSaveSessionMemory()'s summary branch set
    // it, after the flush awaits), so the overlapping mid-loop guard ran anyway.
    class BlockingStorage {
      async addEntry(entry: unknown): Promise<void> {
        addEntryCalls++;
        entries.push(entry);
        if (addEntryCalls === 1) {
          signalAddEntry?.(); // the checkpoint has reached its first storage write — deterministic handoff
          await new Promise<void>((resolve) => { releaseAddEntry = () => resolve(); });
        }
      }
    }

    const tracker = new AutoTracker(
      { autoTrackingEnabled: true, autoTrackTokenThreshold: 75 },
      BlockingStorage,
    );

    const p = tracker.checkAndSaveTokenThreshold(80_000, 100_000, 5); // crosses 75% → claims flag, then blocks in addEntry
    await addEntryStarted; // checkpoint is suspended inside its FIRST storage write — the flag must already be claimed

    // Overlapping mid-loop evaluation — must DEFER against the checkpoint's claim (fired:false, nothing written).
    const mid = await tracker.guardMidLoopThreshold(80_000, 500, 100_000);
    expect(mid).toEqual({ fired: false });
    expect(entries).toHaveLength(1); // only the checkpoint's telemetry write so far

    // Release; the checkpoint completes → CONFIRMED. The flag is released → a later mid-loop evaluation fires again.
    releaseAddEntry?.();
    const r = await p;
    expect(r.triggered).toBe(true);
    expect(r.saved).toBe(true);
    expect(tracker.getState()).toBe(AutoTrackState.CONFIRMED);

    // First crossing for the mid-loop guard (_midLoopGuardedAt === 0) — fires immediately, telemetry saved.
    const mid2 = await tracker.guardMidLoopThreshold(80_000, 500, 100_000);
    expect(mid2.saved).toBe(true);
    expect(entries).toHaveLength(2);
  });
});