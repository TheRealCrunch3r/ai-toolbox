/**
 * REVIEW FIX (2026-12-16) — FINDING 1 + FINDING 2 regression pins for src/stateManager.ts
 *
 * FINDING 1 (deleted keys resurrected): delete()/clear() remove a key from RAM and schedule a 500ms debounced
 * flush; the old key still exists on disk. getAllKeys() inside that window triggers _rebuildKeysCache(), whose
 * merge re-inserts disk keys missing from RAM — the deleted key came back and the pending flush wrote it back.
 * Fix: a tombstone set of recently-deleted keys; the merge skips tombstoned keys; tombstones clear when a
 * flush completes (debounced timer or forceSave) and on forceLoad().
 *
 * FINDING 2 (unbounded sizeValueCache): the cache keyed by full JSON strings grew without bound. Fix: FIFO cap
 * (500 entries) + wholesale clear in clear()/forceLoad()/importState().
 *
 * Harness: same temp-dir + workingDir-mock pattern as tests/stateManagerRace.test.ts (real msgpack I/O in os.tmpdir()).
 */

import * as path from 'path';
import * as os from 'os';
import { encode, decode } from '@msgpack/msgpack';

let TMP_DIR: string;
(globalThis as any).__TEST_TMP_DIR = '';

jest.mock('../src/workingDir', () => ({
  getWorkingDir: jest.fn(() => (globalThis as any).__TEST_TMP_DIR),
  setWorkingDir: jest.fn(),
  resetWorkingDir: jest.fn(),
  resolvePath: jest.fn((p: string) => path.join((globalThis as any).__TEST_TMP_DIR, p)),
}));

import { StateManager } from '../src/stateManager';
import { DEFAULT_CONFIG } from '../src/config';

/** Create a msgpack buffer encoding N dummy entries */
function makeMemoryFile(keys: string[]): Buffer {
  const entries = keys.map((key, i) => ({
    key,
    value: `stored_value_${i}`,
    timestamp: Date.now() - (keys.length - i) * 1000,
  }));
  return encode(entries);
}

/** Read and decode a msgpack file from disk using the REAL fs module (empty file → no records) */
async function readMemoryFile(filePath: string): Promise<Array<{ key: string }>> {
  const actual = jest.requireActual('fs/promises');
  const buf = await actual.readFile(filePath);
  if (buf.length === 0) return []; // a fully-emptied store encodes to zero bytes
  return decode(buf) as Array<{ key: string }>;
}

/** Get the memory file path for the mocked temp working dir (same resolution as stateManager) */
function getMemoryPath(workingDir: string): string {
  const projectName = path.basename(workingDir).toLowerCase().replace(/[^a-z0-9]/g, '_');
  return path.join(workingDir, '.session_context', `.${projectName}_memory.msgpack`);
}

describe('StateManager FINDING 1 — deleted keys must not resurrect across the debounce window', () => {
  beforeEach(() => {
    TMP_DIR = path.join(os.tmpdir(), `sm_tomb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    (globalThis as any).__TEST_TMP_DIR = TMP_DIR;
  });

  afterEach(async () => {
    const actualFs = jest.requireActual('fs/promises');
    try { await actualFs.rm(TMP_DIR, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
  });

  it('delete() + getAllKeys() inside the debounce window does NOT re-insert the disk key', async () => {
    const actualFs = jest.requireActual('fs/promises');
    await actualFs.mkdir(path.join(TMP_DIR, '.session_context'), { recursive: true });
    const memPath = getMemoryPath(TMP_DIR);
    await actualFs.writeFile(memPath, makeMemoryFile(['gone_soon', 'keeper']));

    const sm = new StateManager({ ...DEFAULT_CONFIG });
    await new Promise(r => setTimeout(r, 150)); // let the constructor load settle

    sm.delete('gone_soon'); // RAM drop + 500ms debounced flush scheduled; disk still holds the key

    const keys = await sm.getAllKeys(); // forces _rebuildKeysCache() merge INSIDE the window
    expect(keys).not.toContain('gone_soon'); // pre-fix: the merge re-added it from disk
    expect(keys).toContain('keeper');
    expect(sm.get('gone_soon')).toBeUndefined();

    // After the debounced flush completes, disk must reflect the deletion — and the tombstones must be gone
    // so later legitimate merges are not blocked.
    await new Promise(r => setTimeout(r, 900));
    const diskKeys = (await readMemoryFile(memPath)).map(e => e.key);
    expect(diskKeys).not.toContain('gone_soon');
    expect(diskKeys).toContain('keeper');
    expect((sm as unknown as { deletedKeyTombstones: Set<string> }).deletedKeyTombstones.size).toBe(0);
  });

  it('clear() + getAllKeys() inside the debounce window does NOT resurrect seeded disk keys', async () => {
    const actualFs = jest.requireActual('fs/promises');
    await actualFs.mkdir(path.join(TMP_DIR, '.session_context'), { recursive: true });
    const memPath = getMemoryPath(TMP_DIR);
    await actualFs.writeFile(memPath, makeMemoryFile(['disk_a', 'disk_b']));

    const sm = new StateManager({ ...DEFAULT_CONFIG });
    await new Promise(r => setTimeout(r, 150));

    sm.clear(); // tombstones both disk keys; 500ms flush pending
    const keys = await sm.getAllKeys();
    expect(keys).toEqual([]); // pre-fix: merge reloaded disk_a/disk_b from disk
    expect((sm as unknown as { state: Map<string, unknown> }).state.size).toBe(0);

    await new Promise(r => setTimeout(r, 900));
    const diskKeys = (await readMemoryFile(memPath)).map(e => e.key);
    expect(diskKeys).not.toContain('disk_a');
    expect(diskKeys).not.toContain('disk_b');
  });

  it('forceSave() clears the tombstones (forced flush = disk reflects RAM)', async () => {
    const actualFs = jest.requireActual('fs/promises');
    await actualFs.mkdir(path.join(TMP_DIR, '.session_context'), { recursive: true });
    await actualFs.writeFile(getMemoryPath(TMP_DIR), makeMemoryFile(['temp_key']));

    const sm = new StateManager({ ...DEFAULT_CONFIG });
    await new Promise(r => setTimeout(r, 150));

    sm.delete('temp_key');
    await sm.forceSave();
    expect((sm as unknown as { deletedKeyTombstones: Set<string> }).deletedKeyTombstones.size).toBe(0);

    const diskKeys = (await readMemoryFile(getMemoryPath(TMP_DIR))).map(e => e.key);
    expect(diskKeys).not.toContain('temp_key');
  });
});

describe('StateManager FINDING 2 — sizeValueCache is bounded', () => {
  beforeEach(() => {
    TMP_DIR = path.join(os.tmpdir(), `sm_sizecache_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    (globalThis as any).__TEST_TMP_DIR = TMP_DIR;
  });

  afterEach(async () => {
    const actualFs = jest.requireActual('fs/promises');
    try { await actualFs.rm(TMP_DIR, { recursive: true, force: true }); } catch { /* best-effort cleanup */ }
  });

  it('measuring many distinct object values keeps the cache at the cap (no unbounded growth)', () => {
    const sm = new StateManager({ ...DEFAULT_CONFIG });
    const CAP = 500; // StateManager.SIZE_VALUE_CACHE_MAX_ENTRIES

    // 600 distinct small object values — every one lands in the object cache path of getSizeOfValue().
    for (let i = 0; i < 600; i += 1) {
      sm.set(`obj_${i}`, { payload: `value_number_${i}`, tag: i % 7 });
    }

    const cache = (sm as unknown as { sizeValueCache: Map<string, number> }).sizeValueCache;
    expect(cache.size).toBeLessThanOrEqual(CAP); // pre-fix: 600+ entries, unbounded forever
    expect(cache.size).toBeGreaterThan(0); // the cache is still doing its job
  });

  it('clear() and importState() drop the cache wholesale', () => {
    const sm = new StateManager({ ...DEFAULT_CONFIG });
    for (let i = 0; i < 20; i += 1) {
      sm.set(`obj_${i}`, { payload: `value_number_${i}` });
    }
    const cache = (sm as unknown as { sizeValueCache: Map<string, number> }).sizeValueCache;
    expect(cache.size).toBeGreaterThan(0);

    sm.clear();
    expect(cache.size).toBe(0);

    // importState clears first, then re-caches ONLY the imported values — import a single foreign entry:
    // the cache must hold exactly that one entry, never the pre-import set (pre-fix: old 20 + 1).
    sm.importState(JSON.stringify([{ key: 'imported_only', value: { foreign: true }, timestamp: Date.now() }]));
    expect(cache.size).toBe(1);
    expect(cache.has(JSON.stringify({ foreign: true }))).toBe(true);
  });
});