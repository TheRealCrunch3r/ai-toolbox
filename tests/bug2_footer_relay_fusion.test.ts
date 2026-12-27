/**
 * BUG 2 FIX (27.12, owner GO — D3): hermetic suite for the ctx_footer numerator fusion gate
 * (pickFooterBaseTokens in src/utils/ctxZipperRelay.ts). Pinned surfaces:
 *   - fresh relay + matching limit + schemaIncluded → measured base fused (BUGREPORT-ctx-footer scenario)
 *   - null relay (solo operation / stale / garbage) → estimation baseline, byte-identical legacy
 *   - limit mismatch → baseline (never mix model windows)
 *   - schemaIncluded:false → baseline (schema-blind figures under-report; footer has no flag channel, D1)
 *   - composed: wire payload → readExactTurnUsage → seam, and hermetic-absent bridge → legacy baseline
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  type ExactTurnUsage,
  pickFooterBaseTokens,
  readExactTurnUsage,
  resetCtxZipperRelayCachesForTests,
  setBridgeFileForTests,
} from '../src/utils/ctxZipperRelay.js';

let tmpDir: string;

const NOW = Date.now();
const HISTORY_HASH = 'history-a';
const LIMIT = 120800; // the incident's model window
const BASELINE = 184800; // pre-compaction estimation baseline (incident figure)
const MEASURED = 52900; // post-compaction measured figure (incident: footer said 153%, wire was 43.8%)

function relay(overrides: Partial<ExactTurnUsage> = {}): ExactTurnUsage {
  return { historyHash: HISTORY_HASH, measuredUsed: MEASURED, limit: LIMIT, schemaIncluded: true, stampMs: NOW - 5000, ...overrides };
}

function writeRelay(payload: unknown): string {
  const file = path.join(tmpDir, 'relay.json');
  fs.writeFileSync(file, typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
  return file;
}

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-toolbox-bug2-'));
  resetCtxZipperRelayCachesForTests();
});

afterEach(() => {
  setBridgeFileForTests(null); // clears override → Jest hermetic default (absent) for the next suite file read
  resetCtxZipperRelayCachesForTests();
});

describe('pickFooterBaseTokens — ctx_footer numerator fusion gate (BUG 2 FIX, D3)', () => {
  it('fuses the measured base when the stamp is fresh, the limit matches and schemas were included', () => {
    expect(pickFooterBaseTokens(relay(), LIMIT, BASELINE, HISTORY_HASH)).toBe(MEASURED);
  });

  it('falls back to the estimation baseline when the relay is null (solo operation / stale / garbage)', () => {
    expect(pickFooterBaseTokens(null, LIMIT, BASELINE, HISTORY_HASH)).toBe(BASELINE);
  });

  it('never mixes model windows: a relay measured against a different limit falls back to the baseline', () => {
    expect(pickFooterBaseTokens(relay({ limit: 131072 }), LIMIT, BASELINE, HISTORY_HASH)).toBe(BASELINE);
  });

  it('skips fusion for schema-blind figures (schemaIncluded:false) — the footer has no flag channel (D1)', () => {
    expect(pickFooterBaseTokens(relay({ schemaIncluded: false }), LIMIT, BASELINE, HISTORY_HASH)).toBe(BASELINE);
  });

  it('falls back when the relay belongs to a different history', () => {
    expect(pickFooterBaseTokens(relay({ historyHash: 'history-b' }), LIMIT, BASELINE, HISTORY_HASH)).toBe(BASELINE);
  });

  it('composed: a wire payload flows through readExactTurnUsage into the fused base', () => {
    setBridgeFileForTests(writeRelay({ v: 1, historyHash: HISTORY_HASH, measuredUsed: MEASURED, limit: LIMIT, stampMs: NOW - 5000, schemaIncluded: true }));
    const reading = readExactTurnUsage(HISTORY_HASH, NOW, LIMIT);
    expect(pickFooterBaseTokens(reading, LIMIT, BASELINE, HISTORY_HASH)).toBe(MEASURED);
  });

  it('composed: an absent bridge (hermetic Jest default) keeps the legacy baseline', () => {
    setBridgeFileForTests(null);
    expect(pickFooterBaseTokens(readExactTurnUsage(HISTORY_HASH, NOW), LIMIT, BASELINE, HISTORY_HASH)).toBe(BASELINE);
  });
});