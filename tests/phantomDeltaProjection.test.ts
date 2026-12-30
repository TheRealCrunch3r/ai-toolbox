/**
 * PHANTOM-DELTA FIX (30.12, BUGREPORT phantom-delta-inflation) — hermetic suite for fuseProjection,
 * the ONE fusion rule shared by ctx_footer, budgetGuard M1/M2 and (through them) M3.
 * Pinned surfaces:
 *   - fresh, scope/limit/schema-matched relay => measuredUsed base, gross pre-offload delta suppressed
 *   - effective + payload > ZIPPER_OFFLOAD_CHAR_THRESHOLD => payloadTokens 0 (pointer preview, never reaches the model)
 *   - effective + payload at/below the threshold => payload priced normally (strict > boundary)
 *   - relay null / stale / wrong history / wrong limit / schema-blind / pre-turn stamp =>
 *     byte-identical legacy (baseline + gross delta + payload estimate) — solo operation unchanged
 *   - composed: wire payload flows through readExactTurnUsage into the fused projection
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  type ExactTurnUsage,
  fuseProjection,
  readExactTurnUsage,
  resetCtxZipperRelayCachesForTests,
  setBridgeFileForTests,
  ZIPPER_OFFLOAD_CHAR_THRESHOLD,
} from '../src/utils/ctxZipperRelay.js';

const NOW = Date.now();
const HISTORY_HASH = 'history-a';
const LIMIT = 128512; // the incident's model window
const BASELINE = 77500; // pre-drop estimation baseline (incident figure)
const GROSS_DELTA = 1070000; // the incident's phantom delta (4 MB dropped result at ~0.264 tok/char)
const MEASURED = 36532; // the incident's live relay measurement (28% of LIMIT)

/** Deterministic stand-in for the bounded high-entropy class pricing. */
const est = (chars: number): number => Math.ceil(chars / 4);

function relay(overrides: Partial<ExactTurnUsage> = {}): ExactTurnUsage {
  return { historyHash: HISTORY_HASH, measuredUsed: MEASURED, limit: LIMIT, schemaIncluded: true, stampMs: NOW - 5000, ...overrides };
}

function project(over: Partial<Parameters<typeof fuseProjection>[0]> = {}) {
  return fuseProjection({
    relay: relay(),
    limit: LIMIT,
    baselineTokens: BASELINE,
    midLoopDeltaTokens: GROSS_DELTA,
    payloadChars: 1000,
    estimatePayloadTokens: est,
    historyHash: HISTORY_HASH,
    ...over,
  });
}

let tmpDir: string;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-toolbox-phantom-'));
  resetCtxZipperRelayCachesForTests();
});

afterEach(() => {
  setBridgeFileForTests(null); // clears override → Jest hermetic default (absent) for the next suite file read
  resetCtxZipperRelayCachesForTests();
});

describe('fuseProjection — phantom-delta fusion rule (30.12)', () => {
  it('suppresses the gross pre-offload delta when a fresh matched relay is effective', () => {
    const r = project();
    expect(r.zipperEffective).toBe(true);
    expect(r.usedTokens).toBe(MEASURED);
    expect(r.payloadTokens).toBe(est(1000));
  });

  it('incident repro: a 4 MB dropped payload prices the footer near the live measurement, not ~893%', () => {
    const r = project({ payloadChars: 4_000_000 });
    expect(r.zipperEffective).toBe(true);
    expect(r.usedTokens + r.payloadTokens).toBe(MEASURED); // 28% of LIMIT — no phantom, no self-size
  });

  it('prices payloads at or below the offload threshold normally (strict > boundary)', () => {
    expect(project({ payloadChars: ZIPPER_OFFLOAD_CHAR_THRESHOLD }).payloadTokens).toBe(est(ZIPPER_OFFLOAD_CHAR_THRESHOLD));
    expect(project({ payloadChars: ZIPPER_OFFLOAD_CHAR_THRESHOLD + 1 }).payloadTokens).toBe(0);
  });

  it('null relay (solo operation / stale / garbage) keeps the byte-identical legacy projection', () => {
    const r = project({ relay: null });
    expect(r.zipperEffective).toBe(false);
    expect(r.usedTokens).toBe(BASELINE + GROSS_DELTA);
    expect(r.payloadTokens).toBe(est(1000));
  });

  it('stale relay beyond the freshness window falls back to legacy', () => {
    const r = project({ relay: relay({ stampMs: NOW - 31 * 60 * 1000 }) });
    expect(r.zipperEffective).toBe(false);
    expect(r.usedTokens).toBe(BASELINE + GROSS_DELTA);
  });

  it('never crosses scopes: a relay for a different history falls back to legacy', () => {
    expect(project({ relay: relay({ historyHash: 'history-b' }) }).zipperEffective).toBe(false);
  });

  it('never mixes model windows: a relay measured against a different limit falls back to legacy', () => {
    expect(project({ relay: relay({ limit: 131072 }) }).zipperEffective).toBe(false);
  });

  it('skips schema-blind figures (schemaIncluded:false) — legacy projection', () => {
    expect(project({ relay: relay({ schemaIncluded: false }) }).zipperEffective).toBe(false);
  });

  it('rejects relays stamped before this turn started (notBeforeMs gate)', () => {
    expect(project({ relay: relay({ stampMs: NOW - 60_000 }), notBeforeMs: NOW }).zipperEffective).toBe(false);
    expect(project({ relay: relay({ stampMs: NOW - 5000 }), notBeforeMs: NOW - 10_000 }).zipperEffective).toBe(true);
  });

  it('composed: a wire payload flows through readExactTurnUsage into the fused projection', () => {
    const file = path.join(tmpDir, 'relay.json');
    fs.writeFileSync(file, JSON.stringify({ v: 1, historyHash: HISTORY_HASH, measuredUsed: MEASURED, limit: LIMIT, stampMs: NOW - 5000, schemaIncluded: true }), 'utf8');
    setBridgeFileForTests(file);
    const reading = readExactTurnUsage(HISTORY_HASH, NOW, LIMIT, NOW - 10_000);
    const r = project({ relay: reading, payloadChars: 4_000_000 });
    expect(r.zipperEffective).toBe(true);
    expect(r.usedTokens + r.payloadTokens).toBe(MEASURED);
  });

  it('composed: an absent bridge (hermetic Jest default) keeps the legacy projection', () => {
    setBridgeFileForTests(null);
    const r = project({ relay: readExactTurnUsage(HISTORY_HASH, NOW), payloadChars: 4_000_000 });
    expect(r.zipperEffective).toBe(false);
    expect(r.usedTokens).toBe(BASELINE + GROSS_DELTA);
  });
});