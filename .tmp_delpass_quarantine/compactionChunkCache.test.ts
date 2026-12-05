/**
 * A5 CHUNK SUMMARY CACHE — LRU disk cache unit pins (Compaction-Arc AB v2, P4a; 30.11).
 * Conventions (see compactionStorage.test.ts / bakScanRecursive.test.ts): real fs fixtures under os.tmpdir(),
 * setWorkingDir(tmp) BEFORE any call that resolves getWorkingDir(), resetWorkingDir() in afterEach — the repo's
 * own state is never touched. All assertions run against ISOLATED instances (makeIsolated) so the process-wide
 * singleton stays identity-less and can never leak between suites.
 */

import { createHash } from 'node:crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';
import { compactionChunkCacheForTests, DEFAULT_CHUNK_CACHE_MAX_ENTRIES, DEFAULT_CHUNK_CACHE_MAX_BYTES } from '../src/compactionChunkCache';

const key = (n: number): string => createHash('sha256').update(`a4-cache-key-${n}`).digest('hex');

describe('compactionChunkCache (A5 in-loop compaction LRU cache)', () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-a4chunkcache-'));
    expect(setWorkingDir(tmp)).toBe(true);
  });

  afterEach(() => {
    resetWorkingDir(); // established convention — never leak CWD state between tests
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const chunksRel = path.join('.ai_toolbox', 'compaction', 'chunks');

  test('defaults pin (owner sizing): maxEntries=32, maxBytes=8MiB per identity', () => {
    expect(DEFAULT_CHUNK_CACHE_MAX_ENTRIES).toBe(32);
    expect(DEFAULT_CHUNK_CACHE_MAX_BYTES).toBe(8 * 1024 * 1024);
  });

  test('I1 — new session identity empties the cache: cross-identity read impossible, old dir removed from disk', async () => {
    const c = compactionChunkCacheForTests.makeIsolated();
    c.setIdentityForTests('identA');
    expect(await c.put(key(1), 'summary-A')).toEqual(expect.objectContaining({ created: true }));
    expect(await c.get(key(1))).toBe('summary-A'); // hit under the minted identity
    expect(fs.existsSync(path.join(tmp, chunksRel, 'identA', `${key(1)}.chunk.json`))).toBe(true);

    const nextId = await c.resetToSession(); // A4.3 boundary hook — mints + empties
    expect(nextId).toMatch(/^[0-9a-f]+-[0-9a-f]{8}$/);
    expect(c.snapshotForTests()).toEqual({ size: 0, totalBytes: 0, keysInLruOrder: [] });
    expect(await c.get(key(1))).toBeNull(); // same key, NEW identity → miss by construction
    expect(fs.existsSync(path.join(tmp, chunksRel, 'identA'))).toBe(false); // old identity dir gone from disk
  });

  test('I2 — LRU count bound: recency refresh moves entries to the MRU end; oldest leaves memory AND disk', async () => {
    const c = compactionChunkCacheForTests.makeIsolated({ maxEntries: 3, maxBytes: 1_000_000 });
    c.setIdentityForTests('identB');
    await c.put(key(1), 'A');
    await c.put(key(2), 'B');
    await c.put(key(3), 'C');
    expect(c.snapshotForTests().keysInLruOrder).toEqual([key(1), key(2), key(3)]);

    expect(await c.get(key(1))).toBe('A'); // touch → A becomes MRU: order B, C, A

    const putD = await c.put(key(4), 'D');
    expect(putD?.evicted).toEqual([key(2)]); // oldest (B) evicted — A survived its read
    expect(c.snapshotForTests().keysInLruOrder).toEqual([key(3), key(1), key(4)]);

    const dir = path.join(tmp, chunksRel, 'identB');
    expect(fs.existsSync(path.join(dir, `${key(2)}.chunk.json`))).toBe(false); // disk follows the index
    for (const k of [key(3), key(1), key(4)]) {
      expect(fs.existsSync(path.join(dir, `${k}.chunk.json`))).toBe(true);
    }
  });

  test('I3 — LRU byte bound: oversized entries are rejected (null, nothing on disk) and multi-entry overflow evicts the oldest', async () => {
    const c = compactionChunkCacheForTests.makeIsolated({ maxEntries: 10, maxBytes: 2048 });
    c.setIdentityForTests('identC');

    // Three entries each individually admitted (raw text < maxBytes); on-disk payload = text + 17 B JSON framing.
    await c.put(key(1), 'x'.repeat(700)); // ≈ 717 B
    await c.put(key(2), 'y'.repeat(900)); // + ≈ 917 B ⇒ total ≈ 1634 — still under budget, NO premature eviction
    expect(c.snapshotForTests().size).toBe(2);

    const oversized = 'z'.repeat(3_500); // raw text ALONE exceeds maxBytes → rejected before any write
    expect(await c.put(key(8), oversized)).toBeNull();
    expect(fs.existsSync(path.join(tmp, chunksRel, 'identC', `${key(8)}.chunk.json`))).toBe(false);

    const third = await c.put(key(3), 'w'.repeat(700)); // + ≈ 717 B ⇒ total ≈ 2351 > 2048 → evict the oldest (key 1)
    expect(third?.evicted).toEqual([key(1)]);
    expect(c.totalBytes).toBeLessThanOrEqual(2048); // survivors' on-disk bytes are back under budget
    expect(await c.get(key(1))).toBeNull(); // evicted by the byte budget, not just by count
    expect(fs.existsSync(path.join(tmp, chunksRel, 'identC', `${key(1)}.chunk.json`))).toBe(false);
    expect(await c.get(key(2))).not.toBeNull(); // survivors intact (memory index + disk in lockstep)
  });

  test('I4a — idempotent re-store of deterministic content: same key+text → created:false, entry intact', async () => {
    const c = compactionChunkCacheForTests.makeIsolated();
    c.setIdentityForTests('identD');
    expect((await c.put(key(9), 'deterministic'))!.created).toBe(true);
    const second = await c.put(key(9), 'deterministic'); // deterministic re-summarization of an identical chunk
    expect(second?.created).toBe(false);
    expect(await c.get(key(9))).toBe('deterministic');
    expect(c.size).toBe(1); // instance getter (the singleton export object wraps it as a function — do not mix the two surfaces)
  });

  test('I4b — FAIL-LOUD on index drift: tampered file at the same key refuses overwrite (no silent serve of wrong history)', async () => {
    const c = compactionChunkCacheForTests.makeIsolated();
    c.setIdentityForTests('identE');
    expect((await c.put(key(5), 'original'))!.created).toBe(true);

    // External tampering: same key, different bytes (simulates a failed identity-dir cleanup or manual edit).
    const file = path.join(tmp, chunksRel, 'identE', `${key(5)}.chunk.json`);
    fs.writeFileSync(file, '{"v":1,"ts":0,"text":"TAMPERED"}\n', { encoding: 'utf8' });

    await expect(c.put(key(5), 'original')).rejects.toThrow('FAIL-LOUD'); // refuses to serve/overwrite divergent bytes
  });

  test('I4c — corrupt entry is a MISS (never throws from get) and the key can be rewritten once the file is removed', async () => {
    const c = compactionChunkCacheForTests.makeIsolated();
    c.setIdentityForTests('identF');
    expect((await c.put(key(7), 'good'))!.created).toBe(true);

    const file = path.join(tmp, chunksRel, 'identF', `${key(7)}.chunk.json`);
    fs.writeFileSync(file, '{not-json', { encoding: 'utf8' }); // corrupt on disk only
    expect(await c.get(key(7))).toBeNull(); // miss + warn — the loop path simply re-summarizes

    fs.unlinkSync(file); // documented recovery: manual removal of the corrupt entry (FAIL-LOUD contract)
    expect((await c.put(key(7), 'rewritten'))!.created).toBe(true);
    expect(await c.get(key(7))).toBe('rewritten');
  });

  test('invalid inputs are refused deterministically: bad key / bad identity throw, no disk side effect', async () => {
    const c = compactionChunkCacheForTests.makeIsolated();
    c.setIdentityForTests('identG');
    await expect(c.put('nothex64', 'x')).rejects.toThrow('FAIL-LOUD');
    expect(() => c.setIdentityForTests('../evil')).toThrow('FAIL-LOUD');
    expect(fs.existsSync(path.join(tmp, chunksRel))).toBe(false); // nothing materialized before a valid put
  });
});
