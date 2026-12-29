/**
 * EXACT-COUNT BRIDGE (13.12) — hermetic suite for src/utils/ctxZipperRelay.ts, the consumer side of the
 * measurement-relay channel published by companion plugin ai-toolbox-ctx-zipper. Pinned surfaces:
 *   - valid fresh payload → ExactTurnUsage with schema marker passthrough (absent marker = included)
 *   - explicit schemaIncluded:false survives as advisory flag
 *   - stale stamp (> FRESH_WINDOW), future stamp beyond skew, unknown wire version v≠1, garbage JSON,
 *     negative/NaN used, zero limit → null (estimation cascade stays byte-identical — the safety contract)
 *   - Jest hermetic default: with no override chosen the bridge reads ABSENT even on machines where
 *     ctx-zipper is really installed (suites never touch the developer's home folder)
 *   - same-history scope required; unscoped/other-history payloads are absent
 *   - atomic in-window replacement is visible immediately; discovery reset remains deterministic
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  type ExactTurnUsage,
  isRelayBaselineUsable,
  isRelayEffective,
  pickFooterBaseTokens,
  pickZipperEffectiveGuardInputs,
  readBaselineTurnUsage,
  readExactTurnUsage,
  resetCtxZipperRelayCachesForTests,
  setBridgeFileForTests,
} from '../src/utils/ctxZipperRelay.js';

/** Build a valid in-memory reading for the pure-predicate tests (review fix 28.12, finding 2). */
function reading(stampMs: number, over: Partial<ExactTurnUsage> = {}): ExactTurnUsage {
  return { historyHash: HISTORY_HASH, measuredUsed: 1234, limit: 32768, schemaIncluded: true, stampMs, ...over };
}

let tmpDir: string;

function writeRelay(payload: unknown): string {
  const file = path.join(tmpDir, 'relay.json');
  fs.writeFileSync(file, typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
  return file;
}

const NOW = Date.now();
const HISTORY_HASH = 'history-a';

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-toolbox-relay-'));
  resetCtxZipperRelayCachesForTests();
});

afterEach(() => {
  setBridgeFileForTests(null); // clears override → Jest hermetic default (absent) for the next suite file read
  resetCtxZipperRelayCachesForTests();
});

/**
 * CTX-BASELINE RELAY FEED — pins the Priority-2 predicate the promptPreprocessor CTX-BASELINE gate uses:
 * readBaselineTurnUsage(now, limit) + isRelayBaselineUsable + finite >0.
 * CROSS-SCOPE by design (29.12 live proof): processingContextIdentifier is PER-TURN, so the newest payload
 * at preprocess time always carries the PREVIOUS turn's scope; the baseline adopts it. Safety comes from the
 * relay contract — limit match, schemaIncluded, 30-min freshness, skew cap.
 */
describe('CTX-BASELINE relay feed — gate predicate', () => {
  const TURN_START = NOW - 10000;
  const GATE_LIMIT = 32768;

  /** Mirror of the gate's Priority-2 selection: measured value only when the relay is present, fresh, same-window, schema-included. */
  function gateBaseline(stampMs: number | null, schemaIncluded = true, historyHash = HISTORY_HASH): number | null {
    if (stampMs !== null) {
      setBridgeFileForTests(writeRelay({ v: 1, historyHash, measuredUsed: 21500, limit: GATE_LIMIT, stampMs, schemaIncluded }));
    } else {
      setBridgeFileForTests(''); // '' simulates a missing bridge file (standalone ai_toolbox)
    }
    const relay = readBaselineTurnUsage(NOW, GATE_LIMIT);
    if (relay !== null && isRelayBaselineUsable(relay, GATE_LIMIT, NOW) && Number.isFinite(relay.measuredUsed) && relay.measuredUsed > 0) {
      return relay.measuredUsed;
    }
    return null;
  }

  it('fresh relay reading wins the baseline override', () => {
    expect(gateBaseline(NOW - 5000)).toBe(21500);
  });

  it('previous-turn payload (stamped before this turn start) still wins — it IS the newest measurement', () => {
    expect(gateBaseline(TURN_START - 5000)).toBe(21500);
  });

  it('cross-scope payload (previous turn\'s pci) still wins — pci is per-turn, the baseline tier drops scope equality', () => {
    expect(gateBaseline(NOW - 5000, true, 'pci:previous-turn-scope')).toBe(21500);
  });

  it('stale relay beyond the freshness window is rejected', () => {
    expect(gateBaseline(NOW - 31 * 60 * 1000)).toBeNull();
  });

  it('schema-blind relay figure is rejected (under-reports the real prompt)', () => {
    expect(gateBaseline(NOW - 5000, false)).toBeNull();
  });

  it('no relay file keeps the raw recount baseline (standalone byte-identical)', () => {
    expect(gateBaseline(null)).toBeNull();
  });
});

describe('ctxZipperRelay — valid readings', () => {
  it('reads a fresh measured figure with schema markers', () => {
    const file = writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 45210, limit: 131072, stampMs: NOW - 5000, at: new Date(NOW).toISOString(), schemaIncluded: true, toolCount: 9 });
    setBridgeFileForTests(file);
    const reading: ExactTurnUsage | null = readExactTurnUsage(HISTORY_HASH, NOW);
    expect(reading).not.toBeNull();
    expect(reading?.measuredUsed).toBe(45210);
    expect(reading?.limit).toBe(131072);
    expect(reading?.schemaIncluded).toBe(true);
  });

  it('treats an absent schema marker as included (no definitions were offered)', () => {
    const file = writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 8000, limit: 32768, stampMs: NOW - 1000 });
    setBridgeFileForTests(file);
    expect(readExactTurnUsage(HISTORY_HASH, NOW)?.schemaIncluded).toBe(true);
  });

  it('passes the schema-blind flag through so callers can mark the figure advisory', () => {
    const file = writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 8000, limit: 32768, stampMs: NOW - 1000, schemaIncluded: false, toolCount: 4 });
    setBridgeFileForTests(file);
    expect(readExactTurnUsage(HISTORY_HASH, NOW)?.schemaIncluded).toBe(false);
  });

  it('accepts a stamp just inside the future-skew allowance and rejects beyond it', () => {
    const skewOk = writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 100, limit: 1000, stampMs: NOW + 30_000 });
    setBridgeFileForTests(skewOk);
    expect(readExactTurnUsage(HISTORY_HASH, NOW)).not.toBeNull();

    const skewBad = writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 100, limit: 1000, stampMs: NOW + 10 * 60_000 });
    setBridgeFileForTests(skewBad);
    resetCtxZipperRelayCachesForTests(); // discovery is reset; file reads themselves are never memoized
    expect(readExactTurnUsage(HISTORY_HASH, NOW)).toBeNull();
  });
});

describe('ctxZipperRelay — safety contract: everything off-contract reads as absent', () => {
  it.each([
    ['stale stamp (freshness window passed)', { v: 1, historyHash: HISTORY_HASH, measuredUsed: 5000, limit: 32768, stampMs: NOW - 45 * 60_000 }],
    ['unknown wire version', { v: 2, measuredUsed: 5000, limit: 32768, stampMs: NOW }],
    ['negative used', { v: 1, historyHash: HISTORY_HASH, measuredUsed: -5, limit: 32768, stampMs: NOW }],
    ['NaN-ish string used', { v: 1, historyHash: HISTORY_HASH, measuredUsed: 'lots', limit: 32768, stampMs: NOW }],
    ['zero limit', { v: 1, historyHash: HISTORY_HASH, measuredUsed: 5000, limit: 0, stampMs: NOW }],
    ['missing stamp', { v: 1, historyHash: HISTORY_HASH, measuredUsed: 5000, limit: 32768 }],
    ['garbage JSON', '{not json at all'],
    ['empty object', {}],
  ])('rejects %s → null (estimation cascade unchanged)', (_label, payload) => {
    setBridgeFileForTests(writeRelay(payload));
    expect(readExactTurnUsage(HISTORY_HASH, NOW)).toBeNull();
  });

  it('reads absent when the pinned file does not exist', () => {
    setBridgeFileForTests(path.join(tmpDir, 'does-not-exist.json'));
    expect(readExactTurnUsage(HISTORY_HASH, NOW)).toBeNull();
  });

  it('stays absent under Jest without an explicit override — even if ctx-zipper is installed for real', () => {
    // Hermetic default: no setBridgeFileForTests() chosen → the real home folder is NEVER consulted.
    setBridgeFileForTests(null);
    resetCtxZipperRelayCachesForTests();
    expect(readExactTurnUsage(HISTORY_HASH, NOW)).toBeNull();
  });

  it('sees an atomic in-window replacement immediately', () => {
    const file = writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 1234, limit: 8192, stampMs: NOW - 500 });
    setBridgeFileForTests(file);
    expect(readExactTurnUsage(HISTORY_HASH, NOW)?.measuredUsed).toBe(1234);

    writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 9999, limit: 8192, stampMs: NOW - 500 });
    expect(readExactTurnUsage(HISTORY_HASH, NOW)?.measuredUsed).toBe(9999);
  });

  it('rejects a same-scope reading measured for a different model window', () => {
    setBridgeFileForTests(writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 1234, limit: 8192, stampMs: NOW - 500 }));
    expect(readExactTurnUsage(HISTORY_HASH, NOW, 16384)).toBeNull();
    expect(readExactTurnUsage(HISTORY_HASH, NOW, 8192)?.measuredUsed).toBe(1234);
    expect(readExactTurnUsage('', NOW, 8192)).toBeNull();
  });

  it('rejects unscoped legacy payloads and another turn’s history', () => {
    setBridgeFileForTests(writeRelay({ v: 1, measuredUsed: 1234, limit: 8192, stampMs: NOW - 500 }));
    expect(readExactTurnUsage(HISTORY_HASH, NOW)).toBeNull();

    setBridgeFileForTests(writeRelay({ v: 1, historyHash: 'history-b', measuredUsed: 1234, limit: 8192, stampMs: NOW - 500 }));
    expect(readExactTurnUsage(HISTORY_HASH, NOW)).toBeNull();
  });

  it('rejects a pre-turn stamp even when the scope matches', () => {
    const file = writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: 1234, limit: 8192, stampMs: NOW - 1000 });
    setBridgeFileForTests(file);
    expect(readExactTurnUsage(HISTORY_HASH, NOW, undefined, NOW - 500)).toBeNull();
    expect(readExactTurnUsage(HISTORY_HASH, NOW, undefined, NOW - 1000)?.measuredUsed).toBe(1234);
    expect(readExactTurnUsage(HISTORY_HASH, NOW, undefined, NOW - 2000)?.measuredUsed).toBe(1234);
  });

  it('applies the same turn-start boundary when selecting the footer base', () => {
    const relay: ExactTurnUsage = {
      historyHash: HISTORY_HASH,
      measuredUsed: 1234,
      limit: 8192,
      schemaIncluded: true,
      stampMs: NOW - 1000,
    };
    expect(pickFooterBaseTokens(relay, 8192, 100, HISTORY_HASH, NOW - 500)).toBe(100);
    expect(pickFooterBaseTokens(relay, 8192, 100, HISTORY_HASH, NOW - 1000)).toBe(1234);
  });
});
describe('ctxZipperRelay — zipper-effective selection (28.12)', () => {
  const makeRelay = (overrides: Partial<ExactTurnUsage> = {}): ExactTurnUsage => ({
    historyHash: HISTORY_HASH,
    measuredUsed: 32480,
    limit: 131072,
    schemaIncluded: true,
    stampMs: NOW - 1000,
    ...overrides,
  });

  it('isRelayEffective accepts a same-scope, schema-included reading at the turn-start boundary', () => {
    expect(isRelayEffective(makeRelay(), 131072, HISTORY_HASH, NOW - 1000)).toBe(true);
    expect(isRelayEffective(makeRelay(), 131072, HISTORY_HASH)).toBe(true);
  });

  it.each([
    ['null relay', null, 131072, HISTORY_HASH, NOW - 2000],
    ['different history', makeRelay({ historyHash: 'history-b' }), 131072, HISTORY_HASH, NOW - 2000],
    ['different model window', makeRelay(), 65536, HISTORY_HASH, NOW - 2000],
    ['schema-blind reading', makeRelay({ schemaIncluded: false }), 131072, HISTORY_HASH, NOW - 2000],
    ['pre-turn stamp', makeRelay(), 131072, HISTORY_HASH, NOW - 500],
  ])('isRelayEffective rejects %s', (_label, relay, limit, historyHash, notBeforeMs) => {
    expect(isRelayEffective(relay, limit, historyHash, notBeforeMs)).toBe(false);
  });

  it('pickZipperEffectiveGuardInputs uses the measured count and suppresses the gross delta when effective', () => {
    expect(pickZipperEffectiveGuardInputs(makeRelay(), 131072, 100000, 114023, HISTORY_HASH, NOW - 2000)).toEqual({
      effectiveTokens: 32480,
      deltaTokens: 0,
      zipperEffective: true,
    });
  });

  it.each([
    ['null relay', null, 131072, HISTORY_HASH, NOW - 2000],
    ['different history', makeRelay({ historyHash: 'history-b' }), 131072, HISTORY_HASH, NOW - 2000],
    ['different model window', makeRelay(), 65536, HISTORY_HASH, NOW - 2000],
    ['schema-blind reading', makeRelay({ schemaIncluded: false }), 131072, HISTORY_HASH, NOW - 2000],
    ['pre-turn stamp', makeRelay(), 131072, HISTORY_HASH, NOW - 500],
  ])('pickZipperEffectiveGuardInputs returns baseline + gross delta unchanged for %s', (_label, relay, limit, historyHash, notBeforeMs) => {
    expect(pickZipperEffectiveGuardInputs(relay, limit, 100000, 114023, historyHash, notBeforeMs)).toEqual({
      effectiveTokens: 100000,
      deltaTokens: 114023,
      zipperEffective: false,
    });
  });
});describe('ctxZipperRelay — isRelayEffective enforces freshness itself (review fix 28.12)', () => {
  it('rejects a relay older than the freshness window even when scope/limit/schema all match', () => {
    const stale = reading(NOW - 31 * 60 * 1000); // 31 min old > 30 min window
    expect(isRelayEffective(stale, 32768, HISTORY_HASH, 0, NOW)).toBe(false);
  });

  it('accepts a relay exactly inside the freshness window', () => {
    const fresh = reading(NOW - 29 * 60 * 1000);
    expect(isRelayEffective(fresh, 32768, HISTORY_HASH, 0, NOW)).toBe(true);
  });

  it('rejects a far-future stamp beyond the clock-skew allowance', () => {
    const future = reading(NOW + 120 * 1000); // 2 min ahead > 60 s skew allowance
    expect(isRelayEffective(future, 32768, HISTORY_HASH, 0, NOW)).toBe(false);
  });

  it('pickZipperEffectiveGuardInputs falls back to baseline for a stale relay (no suppression)', () => {
    const stale = reading(NOW - 45 * 60 * 1000);
    const inputs = pickZipperEffectiveGuardInputs(stale, 32768, 5000, 800, HISTORY_HASH, 0);
    expect(inputs.zipperEffective).toBe(false);
    expect(inputs.effectiveTokens).toBe(5000);
    expect(inputs.deltaTokens).toBe(800);
  });
});