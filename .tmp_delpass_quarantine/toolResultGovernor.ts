/**
 * toolResultGovernor — Compaction-Arc AB v2, step P2a (A2 Governor; plan_1795804661633, owner GO 28.11):
 * post-execution, shape-preserving output cap for tool results on the wrapper path.
 *
 * What this module is / is NOT:
 * - IS a fourth consumer of the wrapper's shared turn projection (after CTX-FOOTER ≥50%, tier-2 forced save
 *   ~90% and FIX-B pre-emptive compression 90%): it caps how many tokens THIS TURN'S tool outputs may occupy,
 *   measured against `liveLimit − reserve` with reserve = max(8_000 tok, 25% of the limit) (mode 'auto').
 * - IS post-execution by design (TOOL-RUNS-ALWAYS semantics, owner ruling): unlike budgetGuard M1's pre-call
 *   gate, the Governor never blocks or defers a tool call — the implementation always runs; only its output
 *   may be capped before it is returned to the host.
 * - IS pure and hermetically testable: no I/O, no config reads beyond an injected PluginConfig-shaped object,
 *   NO module state at all (statelessness is a tested invariant — see resetGovernorForTests). It never mutates
 *   shared turn state; the caller (P2b wrapper hook) owns calling TokenStatsManager.recordToolResult exactly once
 *   per result AFTER returning the governed payload — the Governor's pre-return budget read and that post-return
 *   record are different moments by construction, so no double count is possible.
 * - FAIL-OPEN like its siblings: mode 'off', unpublished limit, exhausted-budget edge cases and ANY unexpected
 *   exception degrade to "return the payload unchanged or a cheap shape skeleton" — a governor must never break an
 *   otherwise valid tool result; legacy behavior stays reachable without a code revert.
 * - Density math NEVER duplicates: pricing is `estimateTokensFromCharsOfClass(chars, 'highEntropy')`, the inverse
 *   tokens→chars uses `getHighEntropyCharsPerToken()` — the same single source of truth budgetGuard M2 consumes.
 */

import type { PluginConfig } from './config.js';
import { TokenStatsManager, estimateTokensFromCharsOfClass, getHighEntropyCharsPerToken } from './tokenStatsManager.js';

// ==================== Governor modes & 'auto' cap math ====================

/** Governor operating mode (P2b menu field `contextGuardGovernorMode`, default 'enforce'). */
export type ToolResultGovernorMode = 'off' | 'advise' | 'enforce';

/** Smaller of the two auto-reserve terms: absolute floor so even a huge window keeps a usable output margin. */
export const AUTO_CAP_RESERVE_FLOOR_TOKENS = 8_000;

/** Larger-of-terms percentage reserve (owner ruling "25"): reserve = max(8k tok, limit×25%). */
export const AUTO_CAP_RESERVE_PCT = 25;

/** 'auto' turn cap in tool-output tokens: liveLimit − reserve. ≤0 → governor silent (cap would fit nothing). */
export function autoCapTokens(limitTokens: number): number {
  if (!Number.isFinite(limitTokens) || limitTokens <= 0) return 0;
  const reserve = Math.max(AUTO_CAP_RESERVE_FLOOR_TOKENS, limitTokens * (AUTO_CAP_RESERVE_PCT / 100));
  return Math.max(0, Math.floor(limitTokens - reserve));
}

/** Typed field view over the two P2b governor schema keys (P2b — 28.11): the zod defaults make them REQUIRED on PluginConfig, so partial views —
 * which tests inject and callers may pass selectively — are typed via Partial<Pick<...>> of the REAL schema type instead of the pre-P2b Record-cast
 * seam this replaces (the P2a header note documented that forward dependency; it is now resolved). */
export type GovernorConfigView = Partial<Pick<PluginConfig, 'contextGuardGovernorMode' | 'contextGuardToolResultCap'>>;

/** Resolve the governor mode from config with 'enforce' as fallback for absent/undefined (zod default). Explicit out-of-schema string garbage →
 * conservative 'off' rather than surprise-capping on corrupted data; untyped non-string garbage is treated as absent. */
export function resolveGovernorMode(config?: PluginConfig | GovernorConfigView | null): ToolResultGovernorMode {
  const v = config?.contextGuardGovernorMode as unknown; // read past the schema type: typed data holds only literals/undefined, partial views may carry out-of-schema garbage
  if (v === 'off' || v === 'advise' || v === 'enforce') return v;
  if (typeof v !== 'string') return 'enforce'; // absent/undefined → zod default
  return v.length > 0 ? 'off' : 'enforce'; // non-canonical string (corrupted data) → conservative off, empty string → default
}

/** Fixed per-turn cap in tokens for mode 'fixed' (P2b field `contextGuardToolResultCap`); default ≈130k chars at the applied high-entropy density. */
export const FIXED_CAP_DEFAULT_TOKENS = 48_000;

export function resolveFixedCapTokens(config?: PluginConfig | GovernorConfigView | null): number {
  const v = config?.contextGuardToolResultCap;
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : FIXED_CAP_DEFAULT_TOKENS;
}

// ==================== Shared turn budget & in-band notice ====================

/** Injectable live-turn seam (tests): the SAME shared projection source budgetGuard M2 / the wrapper consume. */
export interface GovernorTurnState {
  /** TokenStatsManager.getMaxContextTokens() — 0 = no limit published yet this turn → governor silent. */
  maxContextTokens: number;
  /** TokenStatsManager.getMidLoopDeltaTokens() — tool output already recorded this turn (EXCLUDES the payload now being evaluated). */
  midLoopDeltaTokens: number;
}

/** Production seam: live wrapper turn state (read-only — the Governor never writes here). */
function productionGovernorState(): GovernorTurnState {
  return {
    maxContextTokens: TokenStatsManager.getMaxContextTokens(),
    midLoopDeltaTokens: TokenStatsManager.getMidLoopDeltaTokens(),
  };
}

/** Compact constant marker for leaves elided when the turn budget is ALREADY exhausted (no per-leaf numbers — one cheap line, shape preserved). */
export const GOVERNOR_ELIDED_MARKER = '[governor: this turn\'s tool-output token budget was already exhausted by earlier results — content elided; re-run in controlled steps]';

/** In-band notice appended to a capped string leaf — self-describing (WHAT/WHY/HOW), fail-loud house rule. NO-RETRY semantics by design: it
 * explains how to get the rest in controlled steps, but nothing is stored and nothing is retried or auto-expanded; this line is the whole channel. */
export function buildGovernorMarkerLine(toolName: string, keptChars: number, originalChars: number, estTokensOriginal: number): string {
  return (
    `\n[Tool result governor] OUTPUT CAPPED — kept ${keptChars.toLocaleString('en-US')} of ~${originalChars.toLocaleString('en-US')} chars ` +
    `(~${estTokensOriginal.toLocaleString('en-US')} estimated tokens before capping) to keep this turn's tool output inside its context budget. ` +
    'The tool ran to completion; nothing was stored and nothing is retried automatically — re-run with a narrower scope if you need more ' +
    '(smaller chunk_size/max_chunks, fewer results, tighter filters). End of governor marker.'
  );
}

// ==================== Shape-preserving deep walk ====================

/** Character accounting for the walker: `remainingChars` is the allowance left for STRING LEAVES ONLY — structural JSON overhead (keys/braces)
 * is subtracted once up front, so kept-leaf + per-truncation marker sizes alone determine whether we stop. `poolChars` remembers the pool's
 * ORIGINAL size (28.11 fair-share fix): capped leaves may claim at most max(512, 10% of pool) each — see walkValue — while the exhaustion
 * branch still keys off `remainingChars`, so an empty/already-spent pool elides exactly like before. */
interface WalkBudget {
  remainingChars: number;
  /** Original (pre-walk) size of the shared string-leaf pool in chars — read-only reference for per-leaf fair-share caps. */
  poolChars: number;
  capped: boolean;
}

/** Payload char count as token pricing will see it — mirrors measurePayloadChars in tokenStatsManager.ts (string / JSON array items / JSON
 * object). That helper is private there; this mirror keeps cap math and recorded deltas consistent. SYNC POINT: if measurePayloadChars'
 * semantics change, change both in one dated edit (P5 sweep may lift the original to a shared export if a third copy appears). */
function payloadCharsOf(value: unknown): number {
  if (typeof value === 'string') return value.length;
  if (Array.isArray(value)) {
    let sum = 0;
    for (const item of value) sum += typeof item === 'string' ? item.length : safeJsonLen(item);
    return sum;
  }
  return safeJsonLen(value);
}

function safeJsonLen(v: unknown): number {
  try {
    const s = JSON.stringify(v);
    return s ? s.length : 0;
  } catch {
    return String(v).length; // non-serializable (circular refs) — over-measuring is the fail-open direction
  }
}

/** Sum of string-leaf lengths in a payload's JSON tree (arrays/objects included recursively); used to pre-deduct structural overhead. */
function stringLeafCharsOf(value: unknown): number {
  if (typeof value === 'string') return value.length;
  if (Array.isArray(value)) {
    let sum = 0;
    for (const item of value) sum += stringLeafCharsOf(item);
    return sum;
  }
  if (value !== null && typeof value === 'object') {
    let sum = 0;
    for (const v of Object.values(value as Record<string, unknown>)) sum += stringLeafCharsOf(v);
    return sum;
  }
  return 0; // number | boolean | null — zero chars in the JSON tree's leaf accounting
}

/** Deep-walk returning a new value with the SAME shape (same keys, same array lengths): only non-empty string leaves may shrink; empty strings
 * and scalars are zero-cost and NEVER touched — even under full budget exhaustion. Containers always recurse into their items/keys: elision
 * replaces LEAVES, it never flattens a container itself. */
function walkValue(value: unknown, budget: WalkBudget, noticeFactory: (kept: number) => string): unknown {
  if (typeof value === 'string' && value.length === 0) return ''; // zero cost — always passes through untouched
  if (budget.remainingChars <= GOVERNOR_ELIDED_MARKER.length) return elideAllLeaves(value); // exhausted — keep shape, cheap constant marker per non-empty string leaf
  if (typeof value === 'string') {
    // FAIR POOL SHARE: the walk's `remainingChars` is a SHARED turn pool for ALL string leaves — an uncapped first leaf would
    // spend the whole pool and push every later sibling straight into the elided-marker exhaustion branch above (28.11 deep-walk
    // failure pair: object/nested.log + array items 2..4 lost their head). Cap each capped leaf's room at the larger of a small
    // constant (512 chars) or 10% of the ORIGINAL pool size, so N large leaves share the pool instead of first-come-first-served.
    const pool = budget.poolChars > 0 ? budget.poolChars : Math.max(budget.remainingChars, 0);
    const maxShare = Math.max(512, Math.floor(pool * 0.1));
    const room = Math.min(value.length, Math.min(budget.remainingChars, maxShare));
    if (value.length > room) {
      budget.capped = true;
      const notice = noticeFactory(room);
      const keep = Math.max(0, room - notice.length);
      budget.remainingChars -= keep + notice.length;
      return value.slice(0, keep) + notice;
    }
    budget.remainingChars -= value.length;
    return value;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = new Array(value.length); // length IS the shape — never dropped or appended items
    for (let i = 0; i < value.length; i++) out[i] = walkValue(value[i], budget, noticeFactory);
    return out;
  }
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {}; // same keys, insertion order preserved
    for (const k of Object.keys(rec)) out[k] = walkValue(rec[k], budget, noticeFactory);
    return out;
  }
  return value; // number | boolean | null | undefined — zero chars, never touched
}

/** Budget-exhausted transform: containers RECURSE and keep their full shape (same keys/lengths); non-empty string leaves become the cheap
 * constant marker; scalars, null and empty strings pass through by value — elision never flattens a container into a leaf. */
function elideAllLeaves(value: unknown): unknown {
  if (typeof value === 'string') return value.length === 0 ? '' : GOVERNOR_ELIDED_MARKER;
  if (Array.isArray(value)) return value.map((item) => elideAllLeaves(item)); // recursive — mixed arrays keep non-string items verbatim
  if (value !== null && typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(rec)) out[k] = elideAllLeaves(rec[k]); // recursive — nested containers survive intact
    return out;
  }
  return value;
}

// ==================== Public entry point ====================

export interface GovernToolResultInput {
  /** The raw tool result payload about to be returned to the host (string | JSON-serializable structure). */
  payload: unknown;
  /** Human label for log/marker lines, e.g. "run_powershell". */
  toolName?: string;
}

export interface GovernToolResultOptions {
  /** Full PluginConfig, or a typed partial view carrying only the governor fields (GovernorConfigView — P2b 28.11). */
  config?: PluginConfig | GovernorConfigView | null;
  /** Injectable (tests): defaults to the live TokenStatsManager turn state via productionGovernorState(). */
  getState?: () => GovernorTurnState;
}

/** Outcome of one governor evaluation — `payload` is ALWAYS safe to return to the host (possibly transformed). */
export interface GovernToolResultOutcome {
  payload: unknown;
  /** true when the payload was transformed. 'advise' and 'enforce' transform identically — the mode difference is caller-side reporting only. */
  governed: boolean;
  mode: ToolResultGovernorMode;
  /** Turn-level tool-output cap in tokens used for this decision ('auto': limit−reserve). */
  turnCapTokens?: number;
  /** Remaining budget BEFORE this payload, in tokens (turnCap − midLoopDelta). */
  remainingTurnTokens?: number;
  /** Estimated tokens of the ORIGINAL payload (high-entropy class — same pricing the recorded delta uses). */
  estimatedOriginalTokens?: number;
}

/**
 * Govern one tool result: cap its token footprint to this turn's remaining tool-output budget while preserving its shape.
 *
 * Decision order (every failure degrades fail-open):
 * 1. mode 'off' → untouched.
 * 2. limit not published yet this turn (maxContextTokens ≤ 0) → untouched (no false-positive flood; same rule as budgetGuard M1/M2).
 * 3. original payload already fits the remaining budget (token estimate, high-entropy class) → untouched.
 * 4. otherwise: shape-preserving transform — string leaves truncate head-biased with the in-band marker (or the cheap elided marker when the
 *    turn budget was already exhausted by earlier results); object keys and array lengths are preserved exactly; numbers/booleans/null pass through.
 */
export function governToolResult(input: GovernToolResultInput, options: GovernToolResultOptions = {}): GovernToolResultOutcome {
  const mode = resolveGovernorMode(options.config);
  if (mode === 'off') return { payload: input.payload, governed: false, mode };

  try {
    const state = (options.getState ?? productionGovernorState)();
    const limitTokens = Number.isFinite(state.maxContextTokens) ? Math.max(0, state.maxContextTokens) : 0;
    if (!(limitTokens > 0)) return { payload: input.payload, governed: false, mode }; // silent before the first preprocess() publishes a limit

    const turnCapTokens = autoCapTokens(limitTokens);
    const usedDelta = Number.isFinite(state.midLoopDeltaTokens) ? Math.max(0, state.midLoopDeltaTokens) : 0;
    if (turnCapTokens <= usedDelta && !options.getState) {
      // FAIL-LOUD only on the PRODUCTION path: an injected test state reaching exhaustion is a deliberate test setup and must stay quiet.
      console.warn(
        `[ToolResultGovernor] FAIL-LOUD: ${input.toolName ?? 'tool'} returned after this turn's tool-output budget was already exhausted ` +
        `(turn cap ${turnCapTokens.toLocaleString('en-US')} tok, earlier results ≈ ${usedDelta.toLocaleString('en-US')} tok of limit ` +
        `${limitTokens.toLocaleString('en-US')}) — returning a shape-preserving elided skeleton. Re-run in controlled steps; start reads smaller next turn.`,
      );
    }

    const originalChars = payloadCharsOf(input.payload);
    const estimatedOriginalTokens = estimateTokensFromCharsOfClass(originalChars, 'highEntropy');
    const remainingTurnTokens = Math.max(0, turnCapTokens - usedDelta);
    if (estimatedOriginalTokens <= remainingTurnTokens) {
      return { payload: input.payload, governed: false, mode, turnCapTokens, remainingTurnTokens, estimatedOriginalTokens }; // fits — untouched
    }

    // Budget for string leaves in CHARS at the exact applied high-entropy density; subtract structural JSON overhead up front (keys/braces are
    // constant between original and governed forms) so leaf allocations alone bound the final size.
    const density = getHighEntropyCharsPerToken();
    // Payloads with ZERO cap-able content (scalars/null — their JSON text is a few chars of estimator noise, no string leaves to shrink): passing
    // them through untouched is the only honest outcome; declaring `governed: true` for an unmodified value would be misleading telemetry.
    if (stringLeafCharsOf(input.payload) === 0) {
      return { payload: input.payload, governed: false, mode, turnCapTokens, remainingTurnTokens, estimatedOriginalTokens };
    }

    // 28.11 fair-share fix: this pool is SHARED across all string leaves — walkValue caps each capped leaf's room at max(512, 10% of the
    // pool) so one big leaf cannot starve its siblings into the elided-marker exhaustion branch; total kept still stays ≤ remainingTurnTokens.
    const allowedLeafChars = Math.max(0, Math.floor(remainingTurnTokens * density)) - (originalChars - stringLeafCharsOf(input.payload));
    if (allowedLeafChars <= 0) {
      // Nothing fits: return a shape skeleton with the cheap elided marker per leaf (bounded by the payload's own structure).
      const skeleton = walkValue(input.payload, { remainingChars: 0, poolChars: 0, capped: true }, () => GOVERNOR_ELIDED_MARKER); // empty pool ⇒ exhaustion branch elides as before
      console.log(
        `[ToolResultGovernor] [${mode.toUpperCase()}] ${input.toolName ?? 'tool'} output: NO budget left this turn (turn cap ` +
        `${turnCapTokens.toLocaleString('en-US')} tok, earlier results ≈ ${usedDelta.toLocaleString('en-US')} tok) — shape skeleton with elided marker returned`,
      );
      return { payload: skeleton, governed: true, mode, turnCapTokens, remainingTurnTokens: 0, estimatedOriginalTokens };
    }

    const budget: WalkBudget = { remainingChars: allowedLeafChars, poolChars: allowedLeafChars, capped: false }; // poolChars freezes the share cap for walkValue (28.11)
    const noticeFactory = (kept: number): string => buildGovernorMarkerLine(input.toolName ?? 'tool', kept, originalChars, estimatedOriginalTokens);
    const governedPayload = walkValue(input.payload, budget, noticeFactory);
    if (!budget.capped) {
      // Every leaf fit its room even though the whole-payload estimate crossed the edge (JSON scaffolding chars only) — return untouched.
      return { payload: input.payload, governed: false, mode, turnCapTokens, remainingTurnTokens, estimatedOriginalTokens };
    }

    const governedChars = payloadCharsOf(governedPayload);
    const estimatedGovernedTokens = estimateTokensFromCharsOfClass(governedChars, 'highEntropy');
    console.log(
      `[ToolResultGovernor] [${mode.toUpperCase()}] ${input.toolName ?? 'tool'} output capped: ~${originalChars.toLocaleString('en-US')} chars ` +
      `(~${estimatedOriginalTokens.toLocaleString('en-US')} est tok) → ~${governedChars.toLocaleString('en-US')} chars (~${estimatedGovernedTokens.toLocaleString('en-US')} est tok), ` +
      `shape preserved, in-band marker attached — turn cap ${turnCapTokens.toLocaleString('en-US')} tok (limit ${limitTokens.toLocaleString('en-US')}, ` +
      `reserve ${Math.round(limitTokens - turnCapTokens).toLocaleString('en-US')} = max(8k, 25%)), earlier results ≈ ${usedDelta.toLocaleString('en-US')} tok`,
    );
    return { payload: governedPayload, governed: true, mode, turnCapTokens, remainingTurnTokens, estimatedOriginalTokens };
  } catch (err) {
    // FAIL-OPEN last line of defense: ANY unexpected error returns the original payload untouched.
    console.error(`[ToolResultGovernor] FAIL-LOUD: internal error governing ${input.toolName ?? 'tool'} (${String(err)}) — returning ORIGINAL payload unchanged`);
    return { payload: input.payload, governed: false, mode };
  }
}

/** Test hook: the Governor is stateless BY DESIGN — this documents and pins that contract (nothing to clear, nothing to leak between turns). */
export function resetGovernorForTests(): void {
  /* intentionally empty — statelessness IS the invariant */
}
