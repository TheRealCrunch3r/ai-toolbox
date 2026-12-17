/**
 * 🔹 REVIEW FIX (16.12, M-2 — FLUSH DATA LOSS) — regression pins for AutoTracker.flushActionsToMemory().
 *
 * Pre-fix hazard: `const flushed = this.actionBuffer.splice(0)` removed the ENTIRE buffer before any I/O,
 * then the loop awaited storage.addEntry() per action; if addEntry threw mid-loop (disk/store failure) the
 * catch only logged — every remaining flushed action was silently and permanently discarded.
 *
 * Post-fix contract pinned here:
 *  1. Mid-loop failure: entries before the failing one stay persisted; the FAILING entry is dropped (a
 *     persistently failing entry must not retry-loop forever); everything AFTER it is re-queued into the
 *     buffer so the NEXT flush retries them.
 *  2. Re-queued (older) actions go back IN FRONT of anything detected DURING the failed flush —
 *     chronological order preserved.
 *  3. Storage-construction failure (nothing attempted yet): the ENTIRE batch is re-queued.
 *  4. The isFlushing guard is reset on failure too (pre-existing discipline) so the retry flush can run.
 *
 * Storage-mock note mirrors tests/autoTracker.fixRace.test.ts: autoTracker constructs the injected
 * testStorageManager (`new Ctor()`) per flush/save call, so the mock must be a CLASS whose state is STATIC
 * (fresh instances would otherwise lose the failure flag / recorded entries). sessionSummaryPersist is
 * stubbed exactly like tests/autoTracker.fixRace.test.ts (autoTracker value-imports it; never reached here).
 */

jest.mock('../src/sessionSummaryPersist', () => ({ persistGeneratedSessionSummary: jest.fn() }));

import { AutoTracker } from '../src/autoTracker';

/** Class-based storage mock with static state; fails on the Nth addEntry call (1-based), -1 = never. */
class ControllableStorageManager {
  static entries: unknown[] = [];
  static calls = 0;
  static failOnCall = -1;
  /** Optional gate: when set, the FIRST addEntry blocks until releaseFirst() is invoked. */
  static blockFirst: Promise<void> | null = null;
  static releaseFirst: (() => void) | null = null;

  async addEntry(entry: unknown): Promise<void> {
    ControllableStorageManager.calls++;
    if (ControllableStorageManager.blockFirst && ControllableStorageManager.calls === 1) {
      const gate = ControllableStorageManager.blockFirst;
      ControllableStorageManager.blockFirst = null;
      await gate;
    }
    if (ControllableStorageManager.calls === ControllableStorageManager.failOnCall) {
      throw new Error('simulated mid-flush disk failure');
    }
    ControllableStorageManager.entries.push(entry);
  }
}

/** Storage mock whose CONSTRUCTION throws — simulates 'ContextStorageManager module not loaded' class failures. */
class ExplodingStorageManager {
  constructor() {
    throw new Error('storage unavailable (construction failure)');
  }
  addEntry(_entry: unknown): Promise<void> {
    return Promise.resolve();
  }
}

/** Buffer distinct decision actions ('I decided to ...' matches the decision pattern, weight 0.9 ≥ 0.6). */
function bufferActions(tracker: AutoTracker, names: string[]): void {
  for (const name of names) tracker.analyzeMessage(`I decided to use approach ${name}`);
}

/** Recorded entries' content strings (the flush writes `Auto-detected <type>: "<action.content>"...`). */
function recordedContents(): string[] {
  return ControllableStorageManager.entries.map(e => String((e as { content?: unknown }).content));
}

describe('REVIEW FIX M-2 — flushActionsToMemory re-queues the unsaved tail on failure', () => {
  beforeEach(() => {
    ControllableStorageManager.entries.length = 0;
    ControllableStorageManager.calls = 0;
    ControllableStorageManager.failOnCall = -1;
    ControllableStorageManager.blockFirst = null;
    ControllableStorageManager.releaseFirst = null;
    jest.spyOn(console, 'error').mockImplementation(() => undefined); // flush-failure logs stay out of test output
  });

  afterEach(() => {
    (console.error as unknown as { mockRestore: () => void }).mockRestore();
  });

  it('mid-loop addEntry failure: tail is re-queued and the NEXT flush persists it (no silent loss)', async () => {
    ControllableStorageManager.failOnCall = 2; // the SECOND addEntry (BETA) throws
    const tracker = new AutoTracker({ autoTrackingEnabled: true }, ControllableStorageManager);
    bufferActions(tracker, ['ALPHA', 'BETA', 'GAMMA']);
    expect(tracker.getBufferedActionCount()).toBe(3);

    const saved = await tracker.flushActionsToMemory();
    expect(saved).toBe(1); // ALPHA persisted; BETA's addEntry threw
    expect(ControllableStorageManager.entries).toHaveLength(1);
    // BETA (the failing entry) is dropped — no retry-loop on a persistently failing entry;
    // GAMMA (the tail after it) is re-queued for the next flush.
    expect(tracker.getBufferedActionCount()).toBe(1);

    // Next flush against healthy storage persists the re-queued tail (isFlushing was reset by the finally).
    ControllableStorageManager.failOnCall = -1;
    const saved2 = await tracker.flushActionsToMemory();
    expect(saved2).toBe(1);
    expect(tracker.getBufferedActionCount()).toBe(0);

    const contents = recordedContents();
    expect(contents.some(c => c.includes('ALPHA'))).toBe(true);
    expect(contents.some(c => c.includes('GAMMA'))).toBe(true);
    expect(contents.some(c => c.includes('BETA'))).toBe(false); // failing entry dropped per the fix contract
  });

  it('re-queued tail goes IN FRONT of actions detected during the failed flush (chronological order)', async () => {
    ControllableStorageManager.failOnCall = 2;
    const gate = new Promise<void>((resolve) => { ControllableStorageManager.releaseFirst = () => resolve(); });
    ControllableStorageManager.blockFirst = gate; // addEntry #1 (ALPHA) blocks until released

    const tracker = new AutoTracker({ autoTrackingEnabled: true }, ControllableStorageManager);
    bufferActions(tracker, ['ALPHA', 'BETA', 'GAMMA']);

    // Flush splices [ALPHA,BETA,GAMMA] and suspends inside the blocked addEntry #1 — everything below runs
    // while the flush is still in flight (buffer is empty at this point).
    const flushPromise = tracker.flushActionsToMemory();
    tracker.analyzeMessage('I decided to use approach DELTA'); // detected DURING the flush → buffer=[DELTA]
    expect(tracker.getBufferedActionCount()).toBe(1);

    ControllableStorageManager.releaseFirst?.(); // unblock ALPHA's addEntry
    await flushPromise; // ALPHA saved, BETA throws → re-queue [GAMMA] unshifted IN FRONT → buffer=[GAMMA, DELTA]
    expect(tracker.getBufferedActionCount()).toBe(2);

    ControllableStorageManager.failOnCall = -1;
    await tracker.flushActionsToMemory();

    // Persisted order: ALPHA (pre-failure), then GAMMA (re-queued OLDER action) BEFORE DELTA (newer detection).
    const contents = recordedContents();
    expect(contents).toHaveLength(3);
    expect(contents[0]).toContain('ALPHA');
    expect(contents[1]).toContain('GAMMA');
    expect(contents[2]).toContain('DELTA');
  });

  it('storage-construction failure re-queues the ENTIRE batch (nothing was attempted)', async () => {
    const tracker = new AutoTracker({ autoTrackingEnabled: true }, ExplodingStorageManager);
    bufferActions(tracker, ['ALPHA', 'BETA']);

    const saved = await tracker.flushActionsToMemory();
    expect(saved).toBe(0);
    expect(tracker.getBufferedActionCount()).toBe(2); // nothing lost — both re-queued for retry
  });

  it('failure on the LAST entry re-queues nothing (tail is empty — old log-only behavior preserved)', async () => {
    ControllableStorageManager.failOnCall = 2; // ALPHA ok, BETA (last of two) throws → nothing after it
    const tracker = new AutoTracker({ autoTrackingEnabled: true }, ControllableStorageManager);
    bufferActions(tracker, ['ALPHA', 'BETA']);

    const saved = await tracker.flushActionsToMemory();
    expect(saved).toBe(1);
    expect(tracker.getBufferedActionCount()).toBe(0); // empty tail — nothing to re-queue
    expect(ControllableStorageManager.entries).toHaveLength(1);
  });
});