/**
 * CTX-ZIPPER MEASUREMENT-RELAY READER (13.12, owner directive) — companion-plugin bridge consumer side.
 *
 * WHEN ai-toolbox-ctx-zipper is installed it publishes its existing turn-start measured window figure to a
 * stamped JSON relay file (writer contract pinned in the ctx-zipper repo's src/measurementRelay.ts).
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
 * Freshness window: the writer publishes the measurement that shaped the current reply, before its tool
 * rounds. ai_toolbox adds only the tool-payload delta recorded after that measurement. The processing/history scope,
 * and the turn-start gate prevent cross-turn reuse; the freshness gate rejects old installs and dead writes.
 * Beyond this window a chat switch or config change makes the number untrustworthy → estimate.
 */
const FRESH_WINDOW_MS = 30 * 60 * 1000;

/** Clock-skew allowance for stamps slightly ahead of now (same machine, but be honest about edge cases). */
const STAMP_SKEW_MS = 60 * 1000;

/** A validated, fresh exact-count reading from the companion plugin's measurement relay. */
export interface ExactTurnUsage {
  /** Processing scope or history snapshot; required to prevent cross-turn reuse. */
  historyHash: string;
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
function parseRelay(raw: string, nowMs: number, historyHash: string, notBeforeMs: number): ExactTurnUsage | null {
  try {
    const payload = JSON.parse(raw) as Record<string, unknown>;
    if (payload.v !== RELAY_FORMAT_VERSION) return null;
    // Old unscoped payloads and another turn's payload read as absent so callers use their estimate.
    if (typeof payload.historyHash !== 'string' || payload.historyHash !== historyHash) return null;
    const measuredUsed = payload.measuredUsed;
    const limit = payload.limit;
    const stampMs = payload.stampMs;
    if (typeof measuredUsed !== 'number' || !Number.isFinite(measuredUsed) || measuredUsed < 0) return null;
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return null;
    if (typeof stampMs !== 'number' || !Number.isFinite(stampMs)) return null;
    // A relay from before this preprocessing turn is never current, even if its scope is reused.
    if (notBeforeMs > 0 && stampMs < notBeforeMs) return null;
    if (nowMs - stampMs > FRESH_WINDOW_MS) return null; // stale: another conversation, dead install, or long idle drift
    if (stampMs - nowMs > STAMP_SKEW_MS) return null; // stamped "in the future" beyond skew = corrupt clock data
    return {
      historyHash,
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
 * hot path. Reads are deliberately uncached so an atomic replacement is visible immediately; `expectedLimit`
 * optionally prevents a same-scope relay measured for another model window from winning the candidate probe.
 */
/**
 * Hermetic-test default (house precedent, cf. dataDir.ts JEST_WORKER_ID fallback): under Jest WITHOUT an
 * explicit setBridgeFileForTests() choice the bridge reads as ABSENT — suites never consult the developer's
 * real home folder even when ctx-zipper is installed there. Production runs always probe for real; only the
 * test runtime is pinned to legacy-identical behavior unless a suite opts in deliberately.
 */
const JEST_RUNTIME = typeof process !== 'undefined' && process.env.JEST_WORKER_ID !== undefined;

export function readExactTurnUsage(
  historyHash: string,
  nowMs: number = Date.now(),
  expectedLimit?: number,
  notBeforeMs: number = 0,
): ExactTurnUsage | null {
  if (historyHash.length === 0) return null;
  if (fileOverride === null && JEST_RUNTIME) {
    // Opt-in required under Jest → estimation cascade stays byte-identical in every suite.
    return null;
  }
  let value: ExactTurnUsage | null = null;
  // Do not memoize hits or misses: an atomic in-window replacement must be visible on the next read.
  for (const file of candidateRelayFiles()) {
    try {
      if (!existsSync(file)) continue;
      const parsed = parseRelay(readFileSync(file, 'utf8'), nowMs, historyHash, notBeforeMs);
      if (parsed !== null && (expectedLimit === undefined || parsed.limit === expectedLimit)) {
        value = parsed;
        break; // first valid, fresh, same-scope, same-window candidate wins
      }
    } catch {
      // Unreadable candidate: try the next location; absence anywhere is the safe default below.
    }
  }
  return value;
}

/** Test hook (house convention): pin the relay file for hermetic suites; '' simulates a missing bridge. */
export function setBridgeFileForTests(file?: string | null): void {
  fileOverride = typeof file === 'string' ? file : null;
}

/** Test hook: clear discovery so the next read probes fresh state. Reads themselves are uncached. */
export function resetCtxZipperRelayCachesForTests(): void {
  discoveredOwnerDirs = null;
}

/**
 * The single "zipper-effective" predicate — the ONLY criteria by which a relay
 * measurement may suppress a gross-count decision. Version and window are already
 * enforced upstream by readExactTurnUsage (null when off-contract); this adds the
 * gates a directly-handed relay could otherwise slip through: same current history
 * scope, same current model window, schema-included (schema-blind figures
 * under-report), stamped at/after this turn's start, AND freshness/clock-skew
 * against nowMs using the same constants as parseRelay — defense in depth, so a
 * stale or far-future-stamped relay never passes even if a caller bypasses the
 * reader. Install presence alone is NOT effective — a dead or stale zipper falls
 * through to the caller's legacy estimation path.
 */
export function isRelayEffective(
  relay: ExactTurnUsage | null,
  limit: number,
  historyHash: string,
  notBeforeMs: number = 0,
  nowMs: number = Date.now(),
): boolean {
  return relay !== null &&
    relay.historyHash === historyHash &&
    relay.limit === limit &&
    relay.schemaIncluded &&
    relay.stampMs >= notBeforeMs &&
    nowMs - relay.stampMs <= FRESH_WINDOW_MS && // stale beyond the window ⇒ not effective (review fix 28.12)
    relay.stampMs - nowMs <= STAMP_SKEW_MS; // "future" stamp beyond skew ⇒ corrupt clock data
}

/**
 * CTX-BASELINE cross-scope reader (29.12, owner GO — live proof): processingContextIdentifier is
 * PER-TURN (three consecutive turns of one conversation carried three different pci values), so a
 * same-scope relay can NEVER exist at preprocess time — the current turn's round has not stamped yet,
 * and the previous turn's payload carries the previous pci. The strict readExactTurnUsage pair is
 * correct for IN-TURN projections; the baseline's job is to adopt the NEWEST measurement, so this
 * tier drops ONLY the scope-equality gate. Everything else in the contract still applies: wire
 * version, finite/positive figures, 30-min freshness, clock-skew cap. The payload's own historyHash
 * is kept for provenance logging (never required to match the caller's scope).
 */
function parseRelayAnyScope(raw: string, nowMs: number): ExactTurnUsage | null {
  try {
    const payload = JSON.parse(raw) as Record<string, unknown>;
    if (payload.v !== RELAY_FORMAT_VERSION) return null;
    if (typeof payload.historyHash !== 'string' || payload.historyHash.trim() === '') return null;
    const measuredUsed = payload.measuredUsed;
    const limit = payload.limit;
    const stampMs = payload.stampMs;
    if (typeof measuredUsed !== 'number' || !Number.isFinite(measuredUsed) || measuredUsed < 0) return null;
    if (typeof limit !== 'number' || !Number.isFinite(limit) || limit <= 0) return null;
    if (typeof stampMs !== 'number' || !Number.isFinite(stampMs)) return null;
    if (nowMs - stampMs > FRESH_WINDOW_MS) return null; // stale: dead install, long idle drift, another era
    if (stampMs - nowMs > STAMP_SKEW_MS) return null; // stamped "in the future" beyond skew = corrupt clock data
    return {
      historyHash: payload.historyHash,
      measuredUsed,
      limit,
      schemaIncluded: payload.schemaIncluded !== false, // same convention as parseRelay: absent marker = included
      stampMs,
    };
  } catch {
    return null; // garbage JSON / partial write — treat as absent
  }
}

/**
 * Baseline-tier read: newest fresh payload measured against `expectedLimit`, REGARDLESS of which
 * turn's scope stamped it. Same discovery, same Jest-hermetic default, same uncached-read discipline
 * as readExactTurnUsage. Returns null when absent/stale/off-contract ⇒ caller keeps its recount.
 */
export function readBaselineTurnUsage(
  nowMs: number = Date.now(),
  expectedLimit?: number,
): ExactTurnUsage | null {
  if (fileOverride === null && JEST_RUNTIME) {
    return null; // opt-in required under Jest → suites never consult the developer's real home folder
  }
  for (const file of candidateRelayFiles()) {
    try {
      if (!existsSync(file)) continue;
      const parsed = parseRelayAnyScope(readFileSync(file, 'utf8'), nowMs);
      if (parsed !== null && (expectedLimit === undefined || parsed.limit === expectedLimit)) {
        return parsed; // first valid, fresh, same-window candidate wins
      }
    } catch {
      // Unreadable candidate: try the next location; absence anywhere is the safe default.
    }
  }
  return null;
}

/**
 * Baseline-tier effectiveness predicate — the scope-equality relaxation of isRelayEffective for the
 * CTX-BASELINE gate ONLY. In-turn projections (ctx_footer, guard inputs) MUST keep using
 * isRelayEffective with its strict historyHash match; this predicate exists solely because the
 * baseline consumes a previous turn's measurement by design. Freshness/skew reuse the same
 * constants as parseRelay — defense in depth, so a stale or far-future-stamped relay never passes.
 */
export function isRelayBaselineUsable(
  relay: ExactTurnUsage | null,
  limit: number,
  nowMs: number = Date.now(),
): boolean {
  return relay !== null &&
    relay.limit === limit &&
    relay.schemaIncluded &&
    nowMs - relay.stampMs <= FRESH_WINDOW_MS &&
    relay.stampMs - nowMs <= STAMP_SKEW_MS;
}

/**
 * BUG 2 FIX seam (27.12, owner GO — option A): pure selection of the ctx_footer projection base.
 * Fuse the relay's measured window figure ONLY when it was measured against the CURRENT model window
 * (relay.limit === limit — never mix windows) AND included tool schemas (schemaIncluded — schema-blind
 * figures under-report and the footer has no flag channel; D1: skip fusion). Freshness is already
 * enforced upstream by readExactTurnUsage (null when stale/absent/garbage), and the history hash must
 * match the current raw turn. Otherwise fall back to the estimation baseline — byte-identical legacy
 * behavior for solo operation (no ctx-zipper) or a different turn.
 */
export function pickFooterBaseTokens(
  relay: ExactTurnUsage | null,
  limit: number,
  baseline: number,
  historyHash: string,
  notBeforeMs: number = 0,
): number {
  // Explicit null check narrows relay for the compiler — isRelayEffective already
  // rejects null, so behavior is identical; the non-null assertion is simply gone.
  if (relay !== null && isRelayEffective(relay, limit, historyHash, notBeforeMs)) {
    return relay.measuredUsed;
  }
  return baseline;
}

/**
 * Guard-input selection for the mid-loop checkpoint (AutoTracker.guardMidLoopThreshold
 * via toolsProvider). When the zipper is effective, the relay figure is the post-offload
 * measurement of what the model actually receives, so the gross mid-loop delta — raw
 * tool-result payloads booked BEFORE the zipper's PredictionLoopHandler offloads them
 * in place — must not be added on top of it: that double-count is the reported
 * ContextGuard-overcount bug (214,003 reported vs 32,480 sent). When the zipper is
 * absent or unproven, baseline + gross delta is returned unchanged, i.e. standalone
 * behavior is byte-identical. Pure selection only — freshness stays in readExactTurnUsage.
 */
export interface ZipperEffectiveGuardInputs {
  /** Base for the guard: relay.measuredUsed when effective, otherwise the estimation baseline. */
  effectiveTokens: number;
  /** Delta to add to effectiveTokens: 0 when effective (offloaded in place), else the gross delta. */
  deltaTokens: number;
  zipperEffective: boolean;
}

export function pickZipperEffectiveGuardInputs(
  relay: ExactTurnUsage | null,
  limit: number,
  baseline: number,
  deltaTokens: number,
  historyHash: string,
  notBeforeMs: number = 0,
): ZipperEffectiveGuardInputs {
  // Explicit null check narrows relay for the compiler — isRelayEffective already
  // rejects null, so behavior is identical; the non-null assertion is simply gone.
  if (relay !== null && isRelayEffective(relay, limit, historyHash, notBeforeMs)) {
    return { effectiveTokens: relay.measuredUsed, deltaTokens: 0, zipperEffective: true };
  }
  return { effectiveTokens: baseline, deltaTokens, zipperEffective: false };
}
/**
 * PHANTOM-DELTA FIX (30.12, BUGREPORT phantom-delta-inflation) — ctx-zipper toolOffload
 * threshold in CHARACTERS: results above it are replaced in place by a hashed-file pointer
 * preview and never reach the model (documented in toolsProvider's CTX-ZIPPER DEFER comment,
 * 11.12). Kept as a named constant here so every projection consumer prices "would this
 * payload even arrive?" with ONE number.
 */
export const ZIPPER_OFFLOAD_CHAR_THRESHOLD = 8192;

/** Result of fuseProjection — the single fused projection every consumer shares. */
export interface FusedProjection {
  /** Used tokens to price against: relay.measuredUsed when the zipper is effective, else baseline + gross delta. */
  usedTokens: number;
  /** Token estimate for the payload being priced: 0 when the zipper is effective AND the payload exceeds the offload threshold (it becomes a pointer preview, never reaching the model). */
  payloadTokens: number;
  /** true when a fresh, scope-/limit-/schema-matched relay measurement drove usedTokens. */
  zipperEffective: boolean;
}

/**
 * PHANTOM-DELTA FIX (30.12) — the ONE fusion rule shared by every projection consumer
 * (ctx_footer, M1 advisory, M2 spill, and through them M3 auto-persist): when a fresh relay
 * measurement proves the zipper already shrank what reaches the model, the gross pre-offload
 * mid-loop delta must NOT be added on top of it (the 28.12 pickZipperEffectiveGuardInputs
 * rule, extended), and a payload larger than the zipper's offload threshold prices as 0
 * because it never reaches the model either. Relay absent/unproven => baseline + gross delta +
 * payload estimate — byte-identical legacy behavior (solo operation unchanged).
 *
 * Pure selection only — freshness/scope/limit/schema gates stay inside isRelayEffective.
 */
export function fuseProjection(args: {
  relay: ExactTurnUsage | null;
  limit: number;
  baselineTokens: number;
  midLoopDeltaTokens: number;
  payloadChars: number;
  estimatePayloadTokens: (chars: number) => number;
  historyHash: string;
  notBeforeMs?: number;
}): FusedProjection {
  const { relay, limit, baselineTokens, midLoopDeltaTokens, payloadChars, estimatePayloadTokens, historyHash } = args;
  const notBeforeMs = args.notBeforeMs ?? 0;
  if (relay !== null && isRelayEffective(relay, limit, historyHash, notBeforeMs)) {
    const offloaded = payloadChars > ZIPPER_OFFLOAD_CHAR_THRESHOLD;
    return {
      usedTokens: relay.measuredUsed,
      payloadTokens: offloaded ? 0 : estimatePayloadTokens(payloadChars),
      zipperEffective: true,
    };
  }
  return {
    usedTokens: baselineTokens + midLoopDeltaTokens,
    payloadTokens: estimatePayloadTokens(payloadChars),
    zipperEffective: false,
  };
}