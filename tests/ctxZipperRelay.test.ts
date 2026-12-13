/**
 * EXACT-COUNT BRIDGE (13.12) — hermetic suite for src/utils/ctxZipperRelay.ts, the consumer side of the
 * measurement-relay channel published by companion plugin ai-toolbox-ctx-zipper. Pinned surfaces:
 *   - valid fresh payload → ExactTurnUsage with schema marker passthrough (absent marker = included)
 *   - explicit schemaIncluded:false survives as advisory flag
 *   - stale stamp (> FRESH_WINDOW), future stamp beyond skew, unknown wire version v≠1, garbage JSON,
 *     negative/NaN used, zero limit → null (estimation cascade stays byte-identical — the safety contract)
 *   - Jest hermetic default: with no override chosen the bridge reads ABSENT even on machines where
 *     ctx-zipper is really installed (suites never touch the developer's home folder)
 *   - read memoization within READ_CACHE_MS; setBridgeFileForTests/reset hooks re-arm state deterministically
 */

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  type ExactTurnUsage,
  readExactTurnUsage,
  resetCtxZipperRelayCachesForTests,
  setBridgeFileForTests,
} from '../src/utils/ctxZipperRelay.js';

let tmpDir: string;

function writeRelay(payload: unknown): string {
  const file = path.join(tmpDir, 'relay.json');
  fs.writeFileSync(file, typeof payload === 'string' ? payload : JSON.stringify(payload), 'utf8');
  return file;
}

const NOW = Date.now();

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-toolbox-relay-'));
  resetCtxZipperRelayCachesForTests();
});

afterEach(() => {
  setBridgeFileForTests(null); // clears override → Jest hermetic default (absent) for the next suite file read
  resetCtxZipperRelayCachesForTests();
});

describe('ctxZipperRelay — valid readings', () => {
  it('reads a fresh measured figure with schema markers', () => {
    const file = writeRelay({ v: 1, measuredUsed: 45210, limit: 131072, stampMs: NOW - 5000, at: new Date(NOW).toISOString(), schemaIncluded: true, toolCount: 9 });
    setBridgeFileForTests(file);
    const reading: ExactTurnUsage | null = readExactTurnUsage(NOW);
    expect(reading).not.toBeNull();
    expect(reading?.measuredUsed).toBe(45210);
    expect(reading?.limit).toBe(131072);
    expect(reading?.schemaIncluded).toBe(true);
  });

  it('treats an absent schema marker as included (no definitions were offered)', () => {
    const file = writeRelay({ v: 1, measuredUsed: 8000, limit: 32768, stampMs: NOW - 1000 });
    setBridgeFileForTests(file);
    expect(readExactTurnUsage(NOW)?.schemaIncluded).toBe(true);
  });

  it('passes the schema-blind flag through so callers can mark the figure advisory', () => {
    const file = writeRelay({ v: 1, measuredUsed: 8000, limit: 32768, stampMs: NOW - 1000, schemaIncluded: false, toolCount: 4 });
    setBridgeFileForTests(file);
    expect(readExactTurnUsage(NOW)?.schemaIncluded).toBe(false);
  });

  it('accepts a stamp just inside the future-skew allowance and rejects beyond it', () => {
    const skewOk = writeRelay({ v: 1, measuredUsed: 100, limit: 1000, stampMs: NOW + 30_000 });
    setBridgeFileForTests(skewOk);
    expect(readExactTurnUsage(NOW)).not.toBeNull();

    const skewBad = writeRelay({ v: 1, measuredUsed: 100, limit: 1000, stampMs: NOW + 10 * 60_000 });
    setBridgeFileForTests(skewBad);
    resetCtxZipperRelayCachesForTests(); // clear memoization so the new file is actually re-read
    expect(readExactTurnUsage(NOW)).toBeNull();
  });
});

describe('ctxZipperRelay — safety contract: everything off-contract reads as absent', () => {
  it.each([
    ['stale stamp (freshness window passed)', { v: 1, measuredUsed: 5000, limit: 32768, stampMs: NOW - 45 * 60_000 }],
    ['unknown wire version', { v: 2, measuredUsed: 5000, limit: 32768, stampMs: NOW }],
    ['negative used', { v: 1, measuredUsed: -5, limit: 32768, stampMs: NOW }],
    ['NaN-ish string used', { v: 1, measuredUsed: 'lots', limit: 32768, stampMs: NOW }],
    ['zero limit', { v: 1, measuredUsed: 5000, limit: 0, stampMs: NOW }],
    ['missing stamp', { v: 1, measuredUsed: 5000, limit: 32768 }],
    ['garbage JSON', '{not json at all'],
    ['empty object', {}],
  ])('rejects %s → null (estimation cascade unchanged)', (_label, payload) => {
    setBridgeFileForTests(writeRelay(payload));
    expect(readExactTurnUsage(NOW)).toBeNull();
  });

  it('reads absent when the pinned file does not exist', () => {
    setBridgeFileForTests(path.join(tmpDir, 'does-not-exist.json'));
    expect(readExactTurnUsage(NOW)).toBeNull();
  });

  it('stays absent under Jest without an explicit override — even if ctx-zipper is installed for real', () => {
    // Hermetic default: no setBridgeFileForTests() chosen → the real home folder is NEVER consulted.
    setBridgeFileForTests(null);
    resetCtxZipperRelayCachesForTests();
    expect(readExactTurnUsage(NOW)).toBeNull();
  });

  it('memoizes within the read window and re-reads after caches are reset', () => {
    const file = writeRelay({ v: 1, measuredUsed: 1234, limit: 8192, stampMs: NOW - 500 });
    setBridgeFileForTests(file);
    expect(readExactTurnUsage(NOW)?.measuredUsed).toBe(1234);

    // Overwrite the file WITHIN the memo window — cached hit must win (one disk read per turn at most)…
    writeRelay({ v: 1, measuredUsed: 9999, limit: 8192, stampMs: NOW - 500 });
    expect(readExactTurnUsage(NOW)?.measuredUsed).toBe(1234);

    // …and a cache reset makes the next read see the new figure.
    resetCtxZipperRelayCachesForTests();
    expect(readExactTurnUsage(NOW)?.measuredUsed).toBe(9999);
  });
});