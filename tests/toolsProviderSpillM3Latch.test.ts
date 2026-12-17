/**
 * REVIEW FIX (2026-12-16) — FINDING 3 + FINDING 4 regression pins for the toolsProvider wrapper.
 *
 * FINDING 3 (spill failure fails a successful tool call): `result = await spillTextIfNeeded(...)` was unguarded;
 * spillTextIfNeeded → storePrunedPayload RETHROWS IO errors, so an oversized result + failed disk write made the
 * whole tool call error — contradicting the wrapper's own contract ("any failure is logged, never thrown into the
 * tool call"). Fix: try/catch around the spill; on failure keep the original un-spilled result and log.
 *
 * FINDING 4 (M3 burns its session latch before the guard check): `autoPersistFiredThisSession = true` ran BEFORE
 * `getContextGetter()` was checked; the guard starts null (pre-startup window), so crossing the autopause edge
 * during that window burned the once-per-session latch without any attempt. Fix: latch assignment moved INSIDE
 * the `m3Guard !== null && typeof ... === 'function'` branch (sibling parity: tier-2 / FIX B).
 *
 * Harness: same wrapper-integration pattern as tests/tier2MidLoopSave.test.ts — ONE registration module
 * (textProcessingTools) replaced with a probe tool; guard swapped via setContextGuard(); persist + payload
 * storage mocked on the registry IDs toolsProvider's own imports resolve to under jest.config.cjs.
 */
import {
  toolsProvider,
  resetForcedSaveFlagForTests,
  resetAutoPersistFlagForTests,
  resetMidLoopCompactionFlagForTests,
} from '../src/toolsProvider.js';
import { setContextGuard } from '../src/promptPreprocessor.js';
import { TokenStatsManager } from '../src/tokenStatsManager.js';
import { DEFAULT_CONFIG } from '../src/config.js';

const DEFAULT_PROBE_TOOL = {
  name: 'spill_m3_probe_tool',
  description: 'Test-only probe for FINDING 3/4 wrapper integration (fake, no side effects).',
  parameters: { type: 'object', properties: {} },
} as const;

jest.mock('./__mocks__/textProcessingTools.js', () => ({
  registerTextProcessingTools: jest.fn((): Array<Record<string, unknown>> => [
    { ...DEFAULT_PROBE_TOOL, implementation: async (): Promise<Record<string, unknown>> => ({ success: true }) },
  ]),
}));

// Canonical persist path — same registry ID toolsProvider's './sessionSummaryPersist.js' import resolves to.
jest.mock('../src/sessionSummaryPersist.js', () => ({
  persistGeneratedSessionSummary: jest.fn(),
}));

// Spill storage backend — same registry ID as toolPayloadSpill.ts's './toolPayloadStorage.js' import and
// promptPreprocessor's '../utils/toolPayloadStorage.js' import (all map to <rootDir>/src/utils/toolPayloadStorage.ts).
// FINDING 3 needs the REAL spillTextIfNeeded running against a REJECTING storePrunedPayload (the IO-failure shape).
jest.mock('../src/utils/toolPayloadStorage.js', () => ({
  storePrunedPayload: jest.fn(),
  collectPrunedPayloadRefs: jest.fn(() => []),
}));

// CTX-ZIPPER DEFER: the real detector probes the host's plugin dir and CAN find an installed companion plugin
// (observed on this machine under "crunch3r") — then the wrapper's inline spill is skipped by design. Pin it
// ABSENT so the spill path under test actually runs; same registry ID as toolsProvider's import.
jest.mock('../src/utils/ctxZipperDetector.js', () => ({
  isCtxZipperInstalled: jest.fn(() => false),
}));

const mockTextProcessingTools = require('./__mocks__/textProcessingTools.js') as {
  registerTextProcessingTools: jest.Mock;
};
const mockPersistModule = require('../src/sessionSummaryPersist.js') as {
  persistGeneratedSessionSummary: jest.Mock;
};
const mockPersist = mockPersistModule.persistGeneratedSessionSummary;
const mockStorageModule = require('../src/utils/toolPayloadStorage.js') as {
  storePrunedPayload: jest.Mock;
};
const mockStore = mockStorageModule.storePrunedPayload;

/** One-shot swap of what the probe tool returns, consumed by the NEXT provider run in this test. */
function stubProbeImplementation(implementation: (...args: unknown[]) => Promise<unknown>): void {
  mockTextProcessingTools.registerTextProcessingTools.mockImplementationOnce(() => [
    { ...DEFAULT_PROBE_TOOL, implementation },
  ]);
}

/** Fake ContextGuard — only the method surface the wrapper consumes (typeof-gated in production). */
function makeGuard(impl: (...args: unknown[]) => Promise<unknown> | unknown): {
  guard: Record<string, unknown>;
  generate: jest.Mock;
} {
  const generate = jest.fn(impl);
  return { guard: { generateSessionContinuity: generate } as unknown as Record<string, unknown>, generate };
}

/** Build a 20-message fake turn list (role/content pairs — the wrapper only reads length + slice). */
function makeTurnMessages(count: number): Array<Record<string, unknown>> {
  return Array.from({ length: count }, (_, i) => ({ role: 'user', content: `m${i}` }));
}

describe('REVIEW FIX 2026-12-16 — toolsProvider wrapper pins', () => {
  const LIMIT = 64000;

  function createHermeticController(opts: {
    compactionEnabled?: boolean;
    compactionMaxResultBytes?: number;
    budgetGuardEnabled?: boolean;
    contextGuardEnabled?: boolean;
  } = {}): unknown {
    // Everything OFF except textProcessing (the mocked family) + the toggles under test — hermetic registration.
    const base: Record<string, unknown> = {};
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      base[key] = false;
    }
    base.textProcessing = true;
    if (opts.compactionEnabled !== undefined) base.compactionEnabled = opts.compactionEnabled;
    if (opts.compactionMaxResultBytes !== undefined) base.compactionMaxResultBytes = opts.compactionMaxResultBytes;
    if (opts.budgetGuardEnabled !== undefined) base.budgetGuardEnabled = opts.budgetGuardEnabled;
    if (opts.contextGuardEnabled !== undefined) base.contextGuardEnabled = opts.contextGuardEnabled;
    base.contextUsageFooter = false; // footer off — neither pin depends on footer math
    return {
      getGlobalPluginConfig: jest.fn().mockReturnValue({
        get: (key: string) => base[key],
        set: jest.fn(),
        subscribe: jest.fn(),
        getAll: () => ({ ...base }),
      }),
      stateManager: { getState: jest.fn().mockReturnValue({}), setState: jest.fn() },
      logger: { info: jest.fn(), error: jest.fn(), debug: jest.fn(), warn: jest.fn() },
      context: {},
    } as unknown;
  }

  async function getProbeImplementation(controllerOpts?: Parameters<typeof createHermeticController>[0]): Promise<(...args: unknown[]) => Promise<unknown>> {
    const tools = (await toolsProvider(createHermeticController(controllerOpts) as never)) as Array<{ name?: string; implementation?: (...a: unknown[]) => Promise<unknown> }>;
    const probe = tools.find((t) => t.name === 'spill_m3_probe_tool');
    expect(probe).toBeDefined(); // loud failure if the mock registry ID ever diverges from toolsProvider's import
    return (probe as { implementation: (...args: unknown[]) => Promise<unknown> }).implementation!;
  }

  beforeEach(() => {
    TokenStatsManager.resetMidLoopDelta();
    resetForcedSaveFlagForTests();
    resetAutoPersistFlagForTests();
    resetMidLoopCompactionFlagForTests();
    setContextGuard(null);
    mockPersist.mockReset();
    mockStore.mockReset();
    mockTextProcessingTools.registerTextProcessingTools.mockClear();
  });

  afterEach(() => {
    TokenStatsManager.clearActiveToolCallsForTests();
    setContextGuard(null);
    jest.restoreAllMocks();
  });

  // ==================== FINDING 3 — spill failure must degrade gracefully ====================

  it('an oversized result with a FAILED spill disk write returns the ORIGINAL result, never throws', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockStore.mockRejectedValue(new Error('disk IO failure (fake)')); // storePrunedPayload rethrows IO errors

    stubProbeImplementation(async () => 'a'.repeat(5000)); // oversized vs the 1024-byte cap below
    const call = await getProbeImplementation({ compactionEnabled: true, compactionMaxResultBytes: 1024 });

    // Direct await is the no-throw pin (same jest-30 lesson as tier2MidLoopSave.test.ts).
    const result = await call({}, undefined);
    expect(result).toBe('a'.repeat(5000)); // original, un-spilled result kept — pre-fix this REJECTED here
    expect(mockStore).toHaveBeenCalledTimes(1); // the spill WAS attempted
    const spillWarns = warnSpy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('[SPILL]'));
    expect(spillWarns.length).toBeGreaterThanOrEqual(1); // failure logged per house rule
  });

  it('CONTROL: with a working spill backend the oversized result IS spilled (cap behavior unchanged)', async () => {
    mockStore.mockResolvedValue(undefined);

    stubProbeImplementation(async () => 'a'.repeat(5000));
    const call = await getProbeImplementation({ compactionEnabled: true, compactionMaxResultBytes: 1024 });

    const result = (await call({}, undefined)) as string;
    expect(typeof result).toBe('string');
    expect(result.startsWith('[ai_toolbox compaction]')).toBe(true);
    expect(mockStore).toHaveBeenCalledTimes(1);
  });

  // ==================== FINDING 4 — M3 latch not burned when the guard is null ====================

  it('crossing the autopause edge with a NULL guard does NOT burn the session latch — a later guard still fires once', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockPersist.mockResolvedValue({ saved: true });

    // Baseline 60000 of 64000 — above the 85% autopause edge (54400); tier-2 (90%) and FIX-B (95%) stay
    // inactive because contextGuardEnabled is false in the hermetic config.
    TokenStatsManager.setTurnEvaluation(60000, LIMIT);
    TokenStatsManager.setTurnMessages(makeTurnMessages(20));

    // PRE-STARTUP WINDOW: guard getter returns null (setContextGuard(null) above).
    const call = await getProbeImplementation({ budgetGuardEnabled: true });
    const result = await call({}, undefined); // pre-fix: latch burned HERE with no attempt
    expect(result).toBeDefined(); // tool result intact either way

    // LATER: a real guard arrives (post-startup) — the session latch must still be available.
    const { guard, generate } = makeGuard(async () => ({ task_description: 't' }) as never);
    setContextGuard(guard);
    const result2 = await call({}, undefined); // SAME wrapper closure — module-level latch state
    expect(result2).toBeDefined();
    expect(generate).toHaveBeenCalledTimes(1); // pre-fix: 0 — the latch was burned during the null-guard window
    expect(mockPersist).toHaveBeenCalledTimes(1);
  });

  it('CONTROL: with a guard installed the M3 auto-persist fires exactly once per session (latch holds)', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    mockPersist.mockResolvedValue({ saved: true });

    const { guard, generate } = makeGuard(async () => ({ task_description: 't' }) as never);
    setContextGuard(guard);

    TokenStatsManager.setTurnEvaluation(60000, LIMIT);
    TokenStatsManager.setTurnMessages(makeTurnMessages(20));

    const call = await getProbeImplementation({ budgetGuardEnabled: true });
    await call({}, undefined);
    await call({}, undefined); // second pass — session latch must hold
    expect(generate).toHaveBeenCalledTimes(1);
    expect(mockPersist).toHaveBeenCalledTimes(1);
    const savedSummary = mockPersist.mock.calls[0][0] as { task_description: string };
    expect(savedSummary.task_description).toContain('auto_saved=true'); // M3 self-describing marker
  });
});