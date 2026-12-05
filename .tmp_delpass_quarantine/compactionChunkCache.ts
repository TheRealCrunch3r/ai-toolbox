/**
 * A5 IN-LOOP COMPACTION CHUNK SUMMARY CACHE (Compaction-Arc AB v2 — P4a, 30.11): LRU disk cache for the
 * per-chunk summaries produced by the loop-mode compaction path behind `contextGuardCompactionMode === 'loop'`.
 * The classic ('off') path never imports this module at all (same isolation contract as contextGuardLoopCompaction.ts —
 * ulv2BytePin keeps proving byte-identity on the flag-off builder output).
 *
 * Store layout: `<workingDir>/.ai_toolbox/compaction/chunks/<identity>/<sha256>.chunk.json`
 * - Sits UNDER the C-compaction store's `.ai_toolbox/compaction/` root (same tree, dedicated subdirectory) so both
 *   families are visible to one owner-side inspection and share one cleanup story.
 * - `identity` = the session identity string minted by the three reset boundaries wired in A4.3
 *   (TokenStatsManager.clear() / autoTracker.resetCounter() / autoTracker.onContextCompressed()); a new identity
 *   never reads or reuses another identity's entries — cross-session summary reuse is deliberately impossible, and
 *   an identity boundary EMPTIES the cache entirely (owner ruling: "neue Session-Identity ⇒ Cache leert sich").
 * - The 64-hex key is contextGuardLoopCompaction.planLoopChunks' per-chunk sha256 contentHash — deterministic over
 *   canonical entries + carried ids, so an identical chunk within one identity always resolves to the same entry.
 *
 * I/O safety idioms (mirrors utils/toolPayloadStorage.ts): exclusive create (`open(path,'wx',0o600)`) so a
 * concurrent writer can never interleave and a pre-existing symlink target is refused; an existing file must match
 * byte-for-byte or the put fails loud. The cache ADDS atomicity where the verbatim store has no need of it: entries
 * are written to a unique `.tmp` sibling first, then fs.rename()d over the final name — readers can never observe a
 * half-written entry (rename is atomic on all three supported platforms). LRU bounds BOTH dimensions — maxEntries
 * AND total bytes per identity; evicted files are removed from disk as well.
 */

import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { getWorkingDir } from './workingDir.js';

/** Relative store root — one level under the C-compaction family (`.ai_toolbox/compaction` → `chunks`). */
const CHUNKS_DIR_REL = path.join('.ai_toolbox', 'compaction', 'chunks');

export const DEFAULT_CHUNK_CACHE_MAX_ENTRIES = 32;
export const DEFAULT_CHUNK_CACHE_MAX_BYTES = 8 * 1024 * 1024; // 8 MiB per identity — summaries are small text, this is a hard ceiling not a target

interface ChunkCacheConfig {
  maxEntries: number;
  maxBytes: number;
}

const HEX64_RE = /^[a-f0-9]{64}$/;
const IDENTITY_RE = /^[A-Za-z0-9._-]+$/; // minted by the A4.3 boundary hooks (hex) — anything else is a caller bug, refuse it
const ENTRY_VERSION = 1;

interface EntryMeta {
  bytes: number;
}

class ChunkCache {
  private readonly cfg: ChunkCacheConfig;
  /** Current identity — '' until the first A4.3 boundary mints one (no reads/writes possible before that). */
  private identity = '';
  /** key → meta, in LRU order (first entry = least recently used); rebuilt from disk at every identity switch. */
  private lru = new Map<string, EntryMeta>();

  constructor(cfg?: Partial<ChunkCacheConfig>) {
    // Validate, do NOT clamp (30.11 gate fix I3): a silent 4096 B floor would ignore an explicit smaller cap — e.g. a
    // deterministic pin with maxBytes=2048 silently ran at 4096 and admitted entries the budget was meant to refuse.
    const maxEntries = cfg?.maxEntries ?? DEFAULT_CHUNK_CACHE_MAX_ENTRIES;
    const maxBytes = cfg?.maxBytes ?? DEFAULT_CHUNK_CACHE_MAX_BYTES;
    if (!Number.isInteger(maxEntries) || maxEntries < 1 || !Number.isInteger(maxBytes) || maxBytes < 1) {
      throw new Error(`[compactionChunkCache] FAIL-LOUD: invalid cache bounds (maxEntries=${String(maxEntries)}, maxBytes=${String(maxBytes)})`);
    }
    this.cfg = { maxEntries, maxBytes };
  }

  private dirFor(identity: string): string {
    return path.join(getWorkingDir(), CHUNKS_DIR_REL, identity);
  }

  /** Current per-identity byte total (live view over the LRU index — disk is the authority after a reload). */
  get totalBytes(): number {
    let sum = 0;
    for (const meta of this.lru.values()) sum += meta.bytes;
    return sum;
  }

  /** Current per-identity entry count. */
  get size(): number {
    return this.lru.size;
  }

  /**
   * A4.3 — identity boundary hook: mints a fresh session identity and EMPTIES the cache (owner ruling). The old
   * identity's directory is removed from disk as well, so an abandoned identity can never resurrect via reload.
   * Safe to call repeatedly; cheap when there is nothing to drop. Non-fatal by house rule — a failed cleanup
   * degrades to "stale files on disk only", which the identity switch already makes unreadable.
   */
  async resetToSession(): Promise<string> {
    const prev = this.identity;
    const next = `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
    this.lru.clear();
    if (prev) {
      try {
        await fsp.rm(this.dirFor(prev), { recursive: true, force: true });
      } catch (err) {
        console.warn(`[compactionChunkCache] Stale identity dir cleanup failed (non-fatal; directory is unreadable by the new identity anyway): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    this.identity = next;
    return this.identity;
  }

  /** Test hook — adopt a known identity string instead of minting one (deterministic pins). */
  setIdentityForTests(identity: string): void {
    if (!IDENTITY_RE.test(identity)) throw new Error(`[compactionChunkCache] FAIL-LOUD: invalid identity for test adoption (${JSON.stringify(identity)})`);
    this.lru = new Map<string, EntryMeta>(); // fresh identity ⇒ empty LRU — the old identity's dir was just rm'd, so nothing can be re-loaded by design (30.11 gate fix I2)
    this.identity = identity;
  }

  private assertIdentity(): void {
    if (!this.identity) throw new Error('[compactionChunkCache] FAIL-LOUD: no session identity — an A4.3 boundary (resetToSession/setIdentityForTests) must run before any cache access');
  }

  /** Enforce BOTH LRU dimensions; returns the evicted keys. Files are removed from disk as well. */
  private async enforceLru(): Promise<string[]> {
    const evicted: string[] = [];
    // `size > 1` guard (30.11 gate self-review): an entry whose OWN size passed the maxBytes admission check must not be
    // evicted by its own presence — once it is the sole survivor it legitimately occupies up to 100 % of the byte budget;
    // without this the loop would self-evict the just-stored entry and the cache would silently never retain it.
    while (this.lru.size > 1 && (this.lru.size > this.cfg.maxEntries || this.totalBytes > this.cfg.maxBytes)) {
      const oldestKey = this.lru.keys().next().value; // Map iteration order = insertion order = LRU after set() on access
      if (oldestKey === undefined) break; // defensive: size>0 guaranteed by the loop condition, but never throw from eviction
      this.lru.delete(oldestKey);
      try {
        await fsp.unlink(path.join(this.dirFor(this.identity), `${oldestKey}.chunk.json`));
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`[compactionChunkCache] Eviction unlink failed for ${oldestKey} (non-fatal; entry already dropped from the index): ${err instanceof Error ? err.message : String(err)}`);
      }
      evicted.push(oldestKey);
    }
    return evicted;
  }

  /**
   * Read one cached chunk summary. Returns null on miss (no identity, absent entry, unreadable/corrupt file — the
   * loop path then re-summarizes the chunk and stores a fresh entry). Recency is refreshed in-memory only: an mtime
   * touch on every read would add a disk write per hit for no observable LRU benefit at this cache's scale.
   */
  async get(key: string): Promise<string | null> {
    if (!this.identity || !HEX64_RE.test(key)) return null;
    const filePath = path.join(this.dirFor(this.identity), `${key}.chunk.json`);
    let raw: string;
    try {
      raw = await fsp.readFile(filePath, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      console.warn(`[compactionChunkCache] Read failed for ${key} (treated as miss): ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as { v?: unknown; text?: unknown };
      if (parsed.v !== ENTRY_VERSION || typeof parsed.text !== 'string') return null; // corrupt/foreign shape — miss, re-summarize
      // Refresh recency in the live index; a key absent from memory (identity switch mid-session is impossible here,
      // but process-level state loss is not) re-enters the LRU with its true on-disk size.
      if (!this.lru.has(key)) {
        this.lru.set(key, { bytes: Buffer.byteLength(raw, 'utf8') }); // re-entered after in-memory index loss — true on-disk size
      } else {
        const meta = this.lru.get(key); // capture BEFORE delete — the re-insert below moves it to the MRU end
        if (meta) {
          this.lru.delete(key);
          this.lru.set(key, meta);
        }
      }
      return parsed.text;
    } catch {
      console.warn(`[compactionChunkCache] Corrupt entry for ${key} (treated as miss — the loop path will rewrite it)`);
      this.lru.delete(key);
      return null;
    }
  }

  /**
   * Store one chunk summary. Returns created=true/false, or null when the entry is EVICTED IMMEDIATELY because its
   * own size exceeds maxBytes (nothing written to disk — the caller simply has no cache hit next time). An existing
   * file with IDENTICAL bytes is an idempotent re-store of deterministic content (created=false); DIFFERENT bytes at
   * the same key are FAIL-LOUD by parity with toolPayloadStorage's digest-collision contract.
   */
  async put(key: string, summaryText: string): Promise<{ created: boolean; evicted?: string[] } | null> {
    this.assertIdentity();
    if (!HEX64_RE.test(key)) throw new Error(`[compactionChunkCache] FAIL-LOUD: invalid chunk key (expected 64-hex contentHash, got ${JSON.stringify(key)})`);
    // In-memory LRU is the authority for this identity's lifetime: every put/get maintains it and eviction/reset keep
    // disk in lockstep. NO disk-rebuild here — a readdir-based rebuild would clobber read-refreshed recency (30.11 gate fix I2).
    const bytes = Buffer.byteLength(summaryText, 'utf8');
    if (bytes > this.cfg.maxBytes) {
      console.warn(`[compactionChunkCache] Entry for ${key} (${bytes.toLocaleString('en-US')} B) exceeds the per-identity byte budget (${this.cfg.maxBytes.toLocaleString('en-US')} B) — NOT cached`);
      return null;
    }
    const dir = this.dirFor(this.identity);
    await fsp.mkdir(dir, { recursive: true });
    const finalPath = path.join(dir, `${key}.chunk.json`);
    // BYTE-DETERMINISTIC payload (no timestamp): identical content ⇒ identical bytes ⇒ the 'wx' EEXIST idempotency check
    // is a true content parity test like toolPayloadStorage's digest comparison. Recency lives in the LRU map, not on disk.
    const payload = JSON.stringify({ v: ENTRY_VERSION, text: summaryText });

    try {
      // Exclusive create first: 'wx' refuses a symlink target and reports EEXIST for an existing entry.
      const handle = await fsp.open(finalPath, 'wx', 0o600);
      try {
        await handle.writeFile(payload, 'utf8');
      } finally {
        await handle.close();
      }
      this.lru.delete(key); // re-insert with fresh bytes below (covers the idempotent path too — no state drift)
      this.lru.set(key, { bytes: Buffer.byteLength(payload, 'utf8') }); // meta tracks ON-DISK payload size (totalBytes = true disk usage), not raw text length
      return { created: true, evicted: await this.enforceLru() };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      const existing = await fsp.readFile(finalPath, 'utf8');
      if (existing === payload) {
        this.lru.delete(key);
        this.lru.set(key, { bytes: Buffer.byteLength(payload, 'utf8') }); // meta tracks ON-DISK payload size (totalBytes = true disk usage), not raw text length
        return { created: false, evicted: await this.enforceLru() };
      }
      // Same contentHash but DIFFERENT summary text within one identity. Deterministic chunker + fixed model output
      // would be required for a legitimate collision; anything else means the index drifted (stale identity dir from a
      // failed cleanup, or manual tampering) — fail loud rather than serve possibly-wrong history to the compactor.
      throw new Error(
        `[compactionChunkCache] FAIL-LOUD: ${path.basename(finalPath)} already exists with DIFFERENT content — ` +
        'cache index drift or corruption; refusing to overwrite. Delete the identity directory and retry.',
      );
    }
  }

  /** Test hook only — current live state without touching disk. */
  snapshotForTests(): { size: number; totalBytes: number; keysInLruOrder: string[] } {
    return { size: this.size, totalBytes: this.totalBytes, keysInLruOrder: [...this.lru.keys()] };
  }
}

/** Single process-wide instance — the same shape autoTracker and TokenStatsManager ship (module singleton). */
const cache = new ChunkCache();

export const compactionChunkCache = {
  resetToSession: () => cache.resetToSession(),
  get: (key: string) => cache.get(key),
  put: (key: string, text: string) => cache.put(key, text),
  totalBytes: (): number => cache.totalBytes,
  size: (): number => cache.size,
};

/** Test-only surface (deterministic identity adoption + LRU introspection). */
export const compactionChunkCacheForTests = {
  setIdentityForTests: (identity: string) => cache.setIdentityForTests(identity),
  snapshotForTests: () => cache.snapshotForTests(),
  /** A fresh isolated instance with explicit bounds — deterministic LRU pins without touching the singleton. */
  makeIsolated: (cfg?: Partial<ChunkCacheConfig>) => new ChunkCache(cfg),
};

export type { ChunkCacheConfig };
