/**
 * CTX-ZIPPER MEASUREMENT-RELAY READER (13.12, owner directive) — companion-plugin bridge consumer side.
 *
 * WHEN ai-toolbox-ctx-zipper is installed it publishes its EXACT measured window figures every reply-loop
 * round to a stamped JSON relay file (writer contract pinned in the ctx-zipper repo's src/measurementRelay.ts).
 * This module reads that figure so contextGuard.countTokens() can publish MEASURED counts through
 * TokenStatsManager — which is what budgetGuard's projections and every other guard consumer read. No
 * measurement here, no duplication of math: this file only locates, parses, validates, and freshness-gates.
 *
 * SAFETY CONTRACT (the whole point): stale relay / missing file / unreadable JSON / unknown wire version ⇒
 * null ⇒ callers run their existing estimation cascade UNCHANGED. The bridge may only ever improve counts,
 * never remove them — solo operation without ctx-zipper stays byte-identical legacy behavior.
 *
 * PLACEMENT: the writer derives its directory from ONE rulebook (ctx-zipper archive.ts stateDir("")), which
 * means two candidate locations on disk; both are probed here, plugin data dir first:
 *   1. <home>/.lmstudio/extensions/data/<owner>/ai-toolbox-ctx-zipper/ai-toolbox-measurement-relay.json (installed)
 *   2. <home>/.lmstudio/ai-toolbox-measurement-relay.json (`lms dev` stateDir fallback)
 * The owner dir is discovered by the same plugins-tree scan ctxZipperDetector uses — there is no official
 * cross-plugin API in @lmstudio/sdk, so a filesystem probe IS the discovery (memoized per process).
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/** Wire filename pinned by both repos — must match ctx-zipper's MEASUREMENT_RELAY_FILE exactly. */
const RELAY_FILE = 'ai-toolbox-measurement-relay.json';
/** Installed plugin directory name under any owner dir (same target the detector probes). */
const CTX_ZIPPER_PLUGIN_NAME = 'ai-toolbox-ctx-zipper';
/** Wire-format version this reader accepts; anything else reads as absent, never as data. */
const RELAY_FORMAT_VERSION = 1;

/**
 * Freshness window: ctx-zipper rewrites the relay at every message boundary, but a figure from the previous
 * round still describes THIS conversation's window contents accurately (nothing changed between rounds except
 * what ai_toolbox tracks separately as its own mid-loop delta). Idle chats may therefore legitimately carry
 * hours-old stamps — the gate exists to reject figures from OTHER conversations or dead installs, not to race
 * every write. Beyond this window a chat switch or config change makes the number untrustworthy → estimate.
 */
const FRESH_WINDOW_MS = 30 * 60 * 1000;

/** Clock-skew allowance for stamps slightly ahead of now (same machine, but be honest about edge cases). */
const STAMP_SKEW_MS = 60 * 1000;

/** Read memoization window — guards may consult the bridge several times per turn; one disk read suffices. */
const READ_CACHE_MS = 5 * 1000;

/** A validated, fresh exact-count reading from the companion plugin's measurement relay. */
export interface ExactTurnUsage {
  /** Measured prompt tokens in use (post-compaction where compaction ran — what was actually sent). */
  measuredUsed: number;
  /** Model context window limit the figure was measured against. */
  limit: number;
  /** false = schema-blind figure (template refused tool definitions) → advisory, under-reports the real prompt. */
  schemaIncluded: boolean;
  /** Epoch ms of the writer's stamp — provenance for log lines. */
  stampMs: number;
}

/** Test seam: explicit relay file path ('' = simulate missing); undefined restores location discovery. */
let fileOverride: string | null = null;
/** Memoized read result (hits AND misses) so repeated guard calls cost at most one disk read per window. */
let cachedRead: { atMs: number; value: ExactTurnUsage | null } | null = null;

/** Discovered owner dirs under the plugins tree, memoized — same probe as ctxZipperDetector, own cache. */
let discoveredOwnerDirs: string[] | null = null;

function candidateRelayFiles(): string[] {
  if (fileOverride !== null) return [fileOverride];
  const home = homedir();
  const candidates: string[] = [];
  if (discoveredOwnerDirs === null) {
    discoveredOwnerDirs = [];
    try {
      const pluginsRoot = join(home, '.lmstudio', 'extensions', 'plugins');
      for (const owner of readdirSync(pluginsRoot)) {
        if (existsSync(join(pluginsRoot, owner, CTX_ZIPPER_PLUGIN_NAME, 'manifest.json'))) {
          discoveredOwnerDirs.push(owner);
        }
      }
    } catch {
      // No plugins dir / unreadable layout — the dev-mode candidate below still applies; empty = absent.
    }
  }
  for (const owner of discoveredOwnerDirs) {
    candidates.push(join(home, '.lmstudio', 'extensions', 'data', owner, CTX_ZIPPER_PLUGIN_NAME, RELAY_FILE));
  }
  candidates.push(join(home, '.lmstudio', RELAY_FILE)); // lms dev fallback (ctx-zipper stateDir("") dev-guard)
  return candidates;
}

/** Validate + freshness-gate one parsed payload. Anything off-contract resolves to null — never a guess. */
function parseRelay(raw: string, nowMs: number): ExactTurnUsage | null {
  try {
    const payload = JSON.parse(raw) as Record<string, unknown>;
    if (payload.v !== RELAY_FORMAT_VERSION) return null;
    const measuredUsed = payload.measuredUsed;
    const limit = payload.limit;
    const stampMs = payload.stampMs;
    if (typeof measuredUsed !== 'number' || !Number.isFinite(measuredUsed) || measuredUsed < 0) return null;
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return null;
    if (typeof stampMs !== 'number' || !Number.isFinite(stampMs)) return null;
    if (nowMs - stampMs > FRESH_WINDOW_MS) return null; // stale: another conversation, dead install, or long idle drift
    if (stampMs - nowMs > STAMP_SKEW_MS) return null; // stamped "in the future" beyond skew = corrupt clock data
    return {
      measuredUsed,
      limit,
      schemaIncluded: payload.schemaIncluded !== false, // absent marker = no definitions were offered; only explicit false is blind
      stampMs,
    };
  } catch {
    return null; // garbage JSON / partial write — treat as absent
  }
}

/**
 * Read the companion plugin's exact measured count, or null when unavailable/stale/unreadable (→ caller keeps
 * its estimation routine). Synchronous by design: every consumer (countTokens, guard projections) sits on a
 * hot path, and a memoized <200-byte read is cheaper than any async hop.
 */
/**
 * Hermetic-test default (house precedent, cf. dataDir.ts JEST_WORKER_ID fallback): under Jest WITHOUT an
 * explicit setBridgeFileForTests() choice the bridge reads as ABSENT — suites never consult the developer's
 * real home folder even when ctx-zipper is installed there. Production runs always probe for real; only the
 * test runtime is pinned to legacy-identical behavior unless a suite opts in deliberately.
 */
const JEST_RUNTIME = typeof process !== 'undefined' && process.env.JEST_WORKER_ID !== undefined;

export function readExactTurnUsage(nowMs: number = Date.now()): ExactTurnUsage | null {
  if (cachedRead !== null && nowMs - cachedRead.atMs <= READ_CACHE_MS) return cachedRead.value;
  if (fileOverride === null && JEST_RUNTIME) {
    cachedRead = { atMs: nowMs, value: null }; // opt-in required under Jest → estimation cascade stays byte-identical in every suite
    return null;
  }
  let value: ExactTurnUsage | null = null;
  for (const file of candidateRelayFiles()) {
    try {
      if (!existsSync(file)) continue;
      const parsed = parseRelay(readFileSync(file, 'utf8'), nowMs);
      if (parsed !== null) {
        value = parsed;
        break; // first valid + fresh candidate wins — data dir is the installed-mode authority, dev fallback second
      }
    } catch {
      // Unreadable candidate: try the next location; absence anywhere is the safe default below.
    }
  }
  cachedRead = { atMs: nowMs, value };
  return value;
}

/** Test hook (house convention): pin the relay file for hermetic suites; '' simulates a missing bridge. */
export function setBridgeFileForTests(file?: string | null): void {
  fileOverride = typeof file === 'string' ? file : null;
  cachedRead = null;
}

/** Test hook: clear discovery + memoization so the next read probes fresh state. */
export function resetCtxZipperRelayCachesForTests(): void {
  discoveredOwnerDirs = null;
  cachedRead = null;
}

/**
 * BUG 2 FIX seam (27.12, owner GO — option A): pure selection of the ctx_footer projection base.
 * Fuse the relay's measured window figure ONLY when it was measured against the CURRENT model window
 * (relay.limit === limit — never mix windows) AND included tool schemas (schemaIncluded — schema-blind
 * figures under-report and the footer has no flag channel; D1: skip fusion). Freshness is already
 * enforced upstream by readExactTurnUsage (null when stale/absent/garbage). Otherwise fall back to the
 * estimation baseline — byte-identical legacy behavior for solo operation (no ctx-zipper).
 */
export function pickFooterBaseTokens(relay: ExactTurnUsage | null, limit: number, baseline: number): number {
  return relay !== null && relay.limit === limit && relay.schemaIncluded ? relay.measuredUsed : baseline;
}
