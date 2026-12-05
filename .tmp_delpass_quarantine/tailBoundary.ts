/**
 * P3a (Compaction-Arc AB v2 — 28.11): token-budgeted keepRecentTail boundary for ContextGuard compression.
 *
 * Replaces the fixed message-COUNT tail (`keepLast = 10` in compressHistory) with a token-BUDGETED tail:
 * the most recent messages are kept while their estimated token mass fits the budget, so dense tool-result
 * conversations (one giant result ≈ many tokens) do not leave a multi-megabyte verbatim tail behind after
 * compression — and sparse prose conversations are not over-trimmed. Owner rulings 28.11 (GO on A/B/C):
 *   - default budget = max(16k, tokenLimit × 25%)  (A; mirrors the Governor 'auto' reserve shape from P2a)
 *   - optional config override `contextGuardTailBudgetTokens`            (B; menu entry deferred to P3b/optional)
 *   - user-turn snap window ≤ 3 messages                                 (C)
 *
 * Boundary-safety contract:
 * - The kept tail is ALWAYS a suffix of the input, so every tool-call request inside the tail keeps its
 *   result messages automatically.
 * - SAFE-ROUND CUT (HARD): if the message that becomes LAST in the compressed span still owns an open
 *   tool-call round whose results start at/after the boundary, the boundary moves FORWARD past that round —
 *   a cut NEVER lands between a request and its results.
 * - USER-TURN PREFERENCE (SOFT): after safety, the boundary snaps FORWARD to the next role === 'user'
 *   message within a 3-message window; no user turn inside the window → safe position stands. Snapping only
 *   moves the cut toward the tail end, never against it.
 *
 * Fallback: when no usable budget can be resolved (no override AND absent/invalid token limit) the legacy
 * count-based `keepLast = 10` boundary applies BYTE-FOR-BYTE — pre-P3a behavior on every degenerate input.
 *
 * Density math NEVER duplicates: per-message estimates use estimateTokensFromCharsOfClass('highEntropy') — the
 * same single source of truth budgetGuard M2 / the tool-result Governor consume (P2a precedent). This module is
 * PURE (no SDK, no I/O) and jest-testable without mocks — extraction pattern like promptPreprocessor's notice builder.
 */

import { estimateTokensFromCharsOfClass } from './tokenStatsManager.js';
import type { PluginConfig } from './config.js';

// ==================== Budget constants & resolution ====================

/** Absolute floor for the default tail budget in tokens (owner ruling A, 28.11). */
export const TAIL_BUDGET_FLOOR_TOKENS = 16_000;

/** Default budget percentage of the effective token limit — same 25% shape as the Governor 'auto' reserve (P2a). */
export const TAIL_BUDGET_PCT_OF_LIMIT = 25;

/** Maximum number of messages the soft user-turn snap may walk forward before keeping the safe position. */
export const TAIL_USER_SNAP_WINDOW = 3;

/** Typed field view over the optional P3a config key (B-approval): Partial so tests/partial views can inject it. */
export type TailBudgetConfigView = Pick<Partial<PluginConfig>, 'contextGuardTailBudgetTokens'> & { contextGuardTailBudgetTokens?: number };

/**
 * Resolve the tail budget in tokens: explicit override first, then max(floor, limit×25%). Returns -1 when neither
 * input is usable — callers then fall back to the legacy count-based tail (byte-for-byte pre-P3a behavior).
 */
export function resolveTailBudgetTokens(budgetOverride?: number | null, tokenLimit?: number): number {
  if (typeof budgetOverride === 'number' && Number.isFinite(budgetOverride) && budgetOverride > 0) return Math.floor(budgetOverride);
  if (typeof tokenLimit === 'number' && Number.isFinite(tokenLimit) && tokenLimit > 0) {
    return Math.max(TAIL_BUDGET_FLOOR_TOKENS, Math.floor(tokenLimit * (TAIL_BUDGET_PCT_OF_LIMIT / 100)));
  }
  return -1;
}

// ==================== Structural message views (ContextMessage carries an index signature) ====================

// Messages arrive in whatever shape host/preprocessor history holds — raw SDK objects (with methods), sanitized
// plain objects, or test stubs. All access goes through `unknown` + typeof narrowing so pairing detection never
// throws on garbage and callers may pass any object array without a cast seam.

/** Number of tool calls a message OWNS (request side). Array fields first, then the raw-history method seam. */
function ownedRequestCount(m: unknown): number {
  if (typeof m !== 'object' || m === null) return 0;
  const rec = m as Record<string, unknown>;
  const arr = rec.toolCallRequests;
  if (Array.isArray(arr)) return arr.length;
  try {
    const f = rec.getToolCallRequests;
    const v = typeof f === 'function' ? (f as () => unknown)() : undefined;
    if (Array.isArray(v)) return v.length;
  } catch { /* method seam threw → treat as no owned requests */ }
  return 0;
}

/** Best-effort character mass of a message's payload for density pricing. Strings direct, raw-history getText()
 * seam next, anything else stringified (functions stringify to '' — acceptable under-count inside a BUDGET walk). */
function messageChars(m: unknown): number {
  if (typeof m !== 'object' || m === null) return 0;
  const c = (m as Record<string, unknown>).content;
  if (typeof c === 'string') return c.length;
  if (c && typeof c === 'object' && typeof (c as { getText?: unknown }).getText === 'function') {
    try {
      const t = (c as { getText: () => unknown }).getText();
      if (typeof t === 'string') return t.length;
    } catch { /* fall through */ }
  }
  if (c == null) return 0;
  try {
    const s = JSON.stringify(c);
    return typeof s === 'string' ? s.length : 0;
  } catch { return 0; }
}

/** Role of a garbage-tolerant message view (undefined for non-object entries). */
function roleOf(m: unknown): string | undefined {
  return typeof m === 'object' && m !== null ? ((m as Record<string, unknown>).role as string | undefined) : undefined;
}

/** Estimated token mass of one message — high-entropy pricing, the conservative class (same as the Governor). */
function messageTokens(m: unknown): number {
  const n = ownedRequestCount(m);
  // Small per-request constant for the call structure itself (name/args envelope) beyond content text.
  return Math.max(0, Math.round(estimateTokensFromCharsOfClass(messageChars(m), 'highEntropy'))) + n * 16;
}

// ==================== Boundary computation ====================

export interface SafeTailBoundary {
  /** Index of the FIRST kept message: tail = messages.slice(start), compressed span = messages[0..start). */
  start: number;
  /** Number of verbatim-kept tail messages. */
  keptCount: number;
  /** True when the safe-round cut moved the boundary forward (a split round was detected and repaired). */
  adjustedForRound: boolean;
  /** True when the soft user-turn preference snapped the boundary to a role==='user' message. */
  snapToUserTurn: boolean;
  /** 'budget' = token-budgeted path, 'legacy' = count-based fallback (byte-for-byte pre-P3a). */
  source: 'budget' | 'legacy';
}

/** Legacy keepLast count — exported so every call site shares ONE constant instead of re-literals. */
export const TAIL_LEGACY_KEEP_LAST = 10;

/**
 * Compute the safe, token-budgeted tail boundary for a compression pass. PURE + deterministic: identical inputs →
 * identical outputs (no clock, no randomness, no I/O). See module header for the safety contract.
 */
export function computeSafeTailBoundary(messages: readonly unknown[], opts?: {
  /** Explicit budget override in tokens (config `contextGuardTailBudgetTokens`); absent/invalid → default formula. */
  budgetOverride?: number | null;
  /** Effective token limit (for the max(16k, 25%) default formula). */
  tokenLimit?: number | null;
}): SafeTailBoundary {
  const n = messages.length;
  const legacy: SafeTailBoundary = { start: Math.max(0, n - TAIL_LEGACY_KEEP_LAST), keptCount: Math.min(n, TAIL_LEGACY_KEEP_LAST), adjustedForRound: false, snapToUserTurn: false, source: 'legacy' };

  const budget = resolveTailBudgetTokens(opts?.budgetOverride ?? undefined, opts?.tokenLimit ?? undefined);
  if (!(budget > 0)) return legacy; // unresolved → byte-for-byte pre-P3a behavior

  if (n <= TAIL_LEGACY_KEEP_LAST) {
    // Nothing to trim below the legacy floor — keep everything (mirrors compressHistory's no-op guard shape).
    return { start: 0, keptCount: n, adjustedForRound: false, snapToUserTurn: false, source: 'budget' };
  }

  // Walk backward from the end accumulating estimates until adding another message would exceed the budget.
  // `start` always indexes the FIRST KEPT message (tail is a SUFFIX → every request inside it keeps its results);
  // when the loop stops, messages[start-1] (if any) is the LAST COMPRESSED one — the only candidate split point.
  let start = n - 1; // tail never trims below the final message, even if it alone exceeds the budget
  let running = Math.max(0, messageTokens(messages[n - 1]));
  while (start > 0) {
    const next = running + Math.max(0, messageTokens(messages[start - 1]));
    if (next > budget) break; // messages[start-1] stays COMPRESSED — candidate split point for the safe-round check below
    running = next;
    start -= 1;
  }

  let adjustedForRound = false;
  // SAFE-ROUND CUT (HARD): if the message that becomes LAST in the compressed span still owns tool-call requests,
  // its result messages begin at/after the boundary — a split round. Extend the cut forward past that request's
  // whole non-user run (request + all following results up to the next user turn / end). One request can only be
  // split by THE boundary, so a single adjustment suffices; rounds are contiguous (request then results) and an
  // intervening 'user' role terminates any such group.
  if (start > 0 && ownedRequestCount(messages[start - 1]) > 0) {
    let runEnd = start - 1;
    while (runEnd < n && roleOf(messages[runEnd]) !== 'user') runEnd += 1;
    start = Math.min(runEnd, n);
    adjustedForRound = true;
  }

  // USER-TURN PREFERENCE (soft): snap forward to the next user turn within TAIL_USER_SNAP_WINDOW messages.
  let snapToUserTurn = false;
  if (!adjustedForRound && start > 0) {
    for (let d = 1; d <= TAIL_USER_SNAP_WINDOW && start + d < n; d += 1) {
      const idx = start + d;
      if (roleOf(messages[idx]) === 'user') {
        start = idx;
        snapToUserTurn = true;
        break;
      }
    }
  }

  // Degenerate guard (Q3 correction, owner ruling 28.11): the ONLY degenerate outcome is a boundary at or past
  // the end — i.e. adjustments consumed the ENTIRE history, leaving an empty compressed span (nothing to
  // summarize). The pre-Q3 clamp `Math.min(start, n - TAIL_LEGACY_KEEP_LAST)` wrongly re-triggered legacy
  // keepLast=10 whenever the BUDGET WALK itself kept fewer than 10 messages, which defeated P3a's contract in
  // exactly its target case: dense tool conversations where a small token budget must trim BELOW ten trailing
  // messages (the header promise "no multi-megabyte verbatim tail"). With the corrected guard, budgets are free
  // to keep <10; safe-round / user-snap results of ≥1 stay authoritative. Precedence: P3a purpose ("replaces
  // fixed keepLast=10") + this very comment's stated intent (n - 10 is not derivable from any owner ruling).
  if (start >= n) return legacy;

  return { start, keptCount: n - start, adjustedForRound, snapToUserTurn, source: 'budget' };
}


// ==================== A4 shared seams (Compaction-Arc AB v2 — P4a, 29.11) ====================
// Re-export the two pairing/density primitives so contextGuardLoopCompaction's chunker prices and pairs
// messages with EXACTLY this module's single source of truth (P3a precedent: no second divergent literal).
// Additive exports only — zero behavior change for existing importers.

/** A4 seam: number of tool calls a message OWNS (request side) — the same pairing primitive computeSafeTailBoundary uses for its SAFE-ROUND CUT. */
export function ownedRequestCountOf(m: unknown): number {
  return ownedRequestCount(m);
}

/** A4 seam: estimated token mass of one message (high-entropy density + per-request constant) — the same single source of truth budgetGuard M2 / the Governor consume. */
export function estimateMessageTokensA4(m: unknown): number {
  return messageTokens(m);
}
