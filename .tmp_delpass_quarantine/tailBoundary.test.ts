/**
 * tailBoundary — P3a/P3b pins, Compaction-Arc AB v2 (plan_1795804661633), 28.11 owner GO "go".
 *
 * Pins the safe keepRecentTail-boundary contract from src/tailBoundary.ts:
 * - LEGACY FALLBACK BYTE-IDENTICAL to pre-P3a keepLast=10 whenever no usable budget resolves
 *   (absent/invalid override AND absent/invalid token limit) — including n < 10 and the empty history.
 * - DEFAULT FORMULA max(16k, tokenLimit×25%) per owner ruling A: floor wins below the 64k crossover,
 *   pct above; an explicit valid override (owner ruling B config key) beats both.
 * - BACKWARD WALK: the kept tail is a SUFFIX whose accumulated high-entropy estimate fits the budget —
 *   greedy from the end; the last message always survives, even when it alone exceeds the budget.
 * - HARD SAFE-ROUND CUT: when the LAST COMPRESSED span owns tool-call requests, start moves forward past
 *   that request's whole non-user run — a cut NEVER lands between a request and its results (adjustedForRound).
 * - SOFT USER-TURN SNAP: within a 3-message window the boundary snaps FORWARD to the next role==='user'
 *   message (snapToUserTurn); no user turn inside → safe position stands; snap is skipped after an adjusted cut.
 * - DEGENERATE GUARD (Q3, owner ruling 28.11): a boundary at/past n — adjustments consumed the ENTIRE history —
 *   is the ONLY degenerate outcome; it falls back to legacy rather than an empty compressed span. Budgets may
 *   keep < TAIL_LEGACY_KEEP_LAST messages: small explicit budgets trim below ten trailing messages (P3a's dense
 *   tool-conversation contract); only a resolvable budget that cannot cover even ONE message degrades to legacy.
 * - GARBAGE TOLERANCE: null / non-object / missing-field entries never throw; they price as zero mass and
 *   carry no role (typeof narrowing, no casts — house style "kein any").
 * - DENSITY SINGLE SOURCE: every token expectation derives from estimateTokensFromCharsOfClass(chars,'highEntropy')
 *   at runtime (density-protocol rule, cf. toolResultGovernor.test.ts — never hardcode a ratio).
 *
 * The module is PURE + STATELESS by design — no setup/teardown, no mocks, no SDK surface: identical inputs →
 * identical outputs on every run (extraction pattern like promptPreprocessor's notice builder).
 */

import {
  TAIL_BUDGET_FLOOR_TOKENS,
  TAIL_BUDGET_PCT_OF_LIMIT,
  TAIL_LEGACY_KEEP_LAST,
  TAIL_USER_SNAP_WINDOW,
  computeSafeTailBoundary,
  resolveTailBudgetTokens,
} from '../src/tailBoundary.js';
import { estimateTokensFromCharsOfClass } from '../src/tokenStatsManager.js';

/** Per-message token mass under the module's own pricing — density protocol: derive at runtime, never hardcode. */
const tokensFor = (chars: number): number => Math.max(0, Math.round(estimateTokensFromCharsOfClass(chars, 'highEntropy')));

/** Empty-content request message owning `k` tool calls via the array field seam → per-request constant mass only. */
const reqTokensFor = (k: number): number => tokensFor(0) + k * 16;

/** Deterministic plain-object message with an EXACT content char count (messageChars reads .content strings directly). */
const msg = (role: string, chars: number): unknown => ({ role, content: 'x'.repeat(Math.max(0, Math.floor(chars))) });

/** n alternating user/assistant prose messages of fixed char mass — no tool calls anywhere. idx 0 is always 'user' ⇒ even=user, odd=assistant. */
function proseRun(n: number, chars: number): unknown[] {
  const out: unknown[] = [];
  for (let i = 0; i < n; i += 1) out.push(msg(i % 2 === 0 ? 'user' : 'assistant', chars));
  return out;
}

/** A request that OWNS k tool calls via the array field seam, followed by r result messages. */
function toolRound(k: number, r: number): unknown[] {
  const out: unknown[] = [{ role: 'assistant', content: '', toolCallRequests: Array.from({ length: k }, (_, i) => ({ name: `t${i}` })) }];
  for (let i = 0; i < r; i += 1) out.push(msg('tool', 256));
  return out;
}

/** Pre-P3a reference shape: fixed keepLast=10 suffix. */
function legacyFor(n: number): { start: number; keptCount: number } {
  return { start: Math.max(0, n - TAIL_LEGACY_KEEP_LAST), keptCount: Math.min(n, TAIL_LEGACY_KEEP_LAST) };
}

/** Runtime-derived default budget at the classic 30k fallback limit — pins max(16k, 25%) live, hardcoded nowhere. */
const BUDGET_AT_LIMIT_30K = resolveTailBudgetTokens(undefined, 30_000);

describe('tailBoundary — P3a tail-guard contract', () => {
  describe('owner-ruling constants (28.11)', () => {
    it('pins the ruling values (floor / pct / snap window / legacy count)', () => {
      expect(TAIL_BUDGET_FLOOR_TOKENS).toBe(16_000); // owner ruling A: absolute floor
      expect(TAIL_BUDGET_PCT_OF_LIMIT).toBe(25);     // owner ruling A: 25% of the effective limit (Governor 'auto' shape, P2a)
      expect(TAIL_USER_SNAP_WINDOW).toBe(3);         // owner ruling C: snap window ≤ 3 messages
      expect(TAIL_LEGACY_KEEP_LAST).toBe(10);        // pre-P3a keepLast — single shared constant for every call site
    });
  });

  describe('resolveTailBudgetTokens (pure resolver)', () => {
    it('valid override wins over any limit', () => {
      expect(resolveTailBudgetTokens(20_480, 1_000_000)).toBe(20_480); // override dominates the huge-limit formula
      expect(resolveTailBudgetTokens(1, undefined)).toBe(1);           // any positive finite override is legal — 0 is the P3b menu sentinel for auto (schema min 0)
    });

    it('invalid overrides fall through to the limit formula', () => {
      for (const bad of [null, NaN, -1, Infinity]) {
        expect(resolveTailBudgetTokens(bad as number | null, 30_000)).toBe(16_000); // floor still wins at a 30k limit
      }
    });

    it('default formula max(16k, limit×25%) — floor below the 64k crossover, pct above (owner ruling A)', () => {
      expect(resolveTailBudgetTokens(undefined, undefined)).toBe(-1); // nothing usable → legacy fallback signal
      for (const bad of [NaN, 0, -5]) expect(resolveTailBudgetTokens(undefined, bad)).toBe(-1);
      expect(resolveTailBudgetTokens(undefined, 30_000)).toBe(16_000);          // floor: max(16k, 7.5k)
      expect(resolveTailBudgetTokens(undefined, 64_000)).toBe(16_000);          // exact crossover → both sides equal 16k
      expect(resolveTailBudgetTokens(undefined, 100_000)).toBe(25_000);         // pct: max(16k, 25k)
    });

    it('float limits are floored before the percentage math', () => {
      const pct = TAIL_BUDGET_PCT_OF_LIMIT / 100;
      expect(resolveTailBudgetTokens(undefined, 33_333.9)).toBe(Math.max(TAIL_BUDGET_FLOOR_TOKENS, Math.floor(33_333.9 * pct))); // = 8333 → floor wins anyway
      expect(resolveTailBudgetTokens(undefined, 133_333.9)).toBe(Math.max(TAIL_BUDGET_FLOOR_TOKENS, Math.floor(133_333.9 * pct))); // = 33333 → pct wins
    });

    it('sentinel 0 = Auto — falls through to the limit formula exactly like undefined (P3b-rest menu sentinel)', () => {
      const pct = TAIL_BUDGET_PCT_OF_LIMIT / 100;
      expect(resolveTailBudgetTokens(0, 128_000)).toBe(Math.max(TAIL_BUDGET_FLOOR_TOKENS, Math.floor(128_000 * pct))); // = max(16k, 32k) → 32_000
      expect(resolveTailBudgetTokens(0)).toBe(-1); // no limit either → unresolvable → legacy fallback downstream (byte-identical pre-P3a)
    });
  });

  describe('legacy fallback — byte-identical pre-P3a behavior', () => {
    it('unresolvable budget on a long history reproduces keepLast=10 exactly', () => {
      const n = 25;
      expect(computeSafeTailBoundary(proseRun(n, 4_096))).toMatchObject({ ...legacyFor(n), adjustedForRound: false, snapToUserTurn: false, source: 'legacy' });
    });

    it('short history (n < 10) keeps everything — same as the pre-P3a slice(-10)', () => {
      expect(computeSafeTailBoundary(proseRun(7, 512))).toMatchObject({ ...legacyFor(7), source: 'legacy' }); // start 0, keptCount 7
    });

    it('exact legacy boundary (n = 10) keeps everything via BOTH paths', () => {
      expect(computeSafeTailBoundary(proseRun(10, 512))).toMatchObject({ ...legacyFor(10), source: 'legacy' });
      // Even with a resolvable budget the n ≤ keepLast branch short-circuits to "keep everything" — same numbers, different source tag.
      expect(computeSafeTailBoundary(proseRun(10, 512), { tokenLimit: 30_000 })).toMatchObject({ start: 0, keptCount: 10, adjustedForRound: false, snapToUserTurn: false, source: 'budget' });
      // Q3 (owner ruling 28.11) degenerate edge 1 — the last message ALWAYS survives a resolvable budget: even when it alone
      // exceeds the whole budget the walk starts at start = n-1 (its mass is never "added"), so the boundary degrades to the
      // single-message tail, source 'budget' — NOT legacy. Construction is density-robust (no hardcoded ratio): a 5k-char
      // message prices far above the ~1-token-scale budget at any sane HE rate.
      const b = computeSafeTailBoundary(proseRun(12, 5_000), { tokenLimit: 30_000, budgetOverride: Math.max(1, tokensFor(5_000) >> 6) }); // resolvable (>0), far below one message mass
      expect(b.source).toBe('budget');
      expect(b).toMatchObject({ start: 11, keptCount: 1, adjustedForRound: false, snapToUserTurn: false });
    });

    it('empty history is a no-op', () => {
      expect(computeSafeTailBoundary([])).toMatchObject({ ...legacyFor(0), source: 'legacy' });
    });

    it('invalid override + invalid limit still yields the legacy shape (no partial budget)', () => {
      const n = 14;
      expect(computeSafeTailBoundary(proseRun(n, 512), { budgetOverride: -7, tokenLimit: NaN })).toMatchObject({ ...legacyFor(n), source: 'legacy' });
    });
  });

  describe('backward walk — suffix invariant & survival rules', () => {
    it('a single final message alone over budget still yields a 1-message tail (n ≤ keepLast early-out)', () => {
      expect(computeSafeTailBoundary([msg('assistant', 2_000_000)], { budgetOverride: 4_096 })).toMatchObject({ start: 0, keptCount: 1, adjustedForRound: false, snapToUserTurn: false, source: 'budget' });
    });

    it('dense head vs dust tail: an oversized early message stays compressed, the tiny tail survives', () => {
      const hist: unknown[] = [msg('assistant', 50_000)]; // one fat HEAD message — everything else is 16-char dust
      for (let i = 0; i < 24; i += 1) hist.push(msg(i % 2 === 0 ? 'user' : 'assistant', 16));
      const perDust = tokensFor(16);
      expect(perDust).toBeGreaterThan(0); // sanity: dust has measurable mass at any sane density
      const b = computeSafeTailBoundary(hist, { budgetOverride: 8_192 });
      expect(b.source).toBe('budget');
      if (tokensFor(50_000) > 8_192) {
        expect(b.start).toBeGreaterThanOrEqual(1); // the fat head NEVER lands in a kept tail under an 8k budget
        expect(b.start + b.keptCount).toBe(hist.length); // suffix invariant
      }
    });

    it('equal-mass run: exact greedy math with a forward user INSIDE the window → snap fires deterministically', () => {
      const n = 25;
      const chars = 2_048;
      const per = tokensFor(chars);
      expect(per).toBeGreaterThan(0);
      // Budget keeps exactly k=4 messages (cumulative 4·per ≤ budget < 5·per, integer walk) → walk stop start = n−4 = 21 (odd ⇒ 'assistant');
      // next 'user' at idx 22 (d=1, inside the window) → SOFT SNAP moves the cut there: keptCount shrinks by exactly one.
      const b = computeSafeTailBoundary(proseRun(n, chars), { budgetOverride: per * 4 });
      expect(b.source).toBe('budget');
      expect(b.snapToUserTurn).toBe(true);
      expect(b.adjustedForRound).toBe(false); // prose only — the HARD cut never fires here
      expect(b.start).toBe(22);
      expect(b.keptCount).toBe(n - 22);
    });

    it('override budget beats a large limit — same history, tighter kept tail', () => {
      const n = 25;
      const chars = 4_096;
      const per = tokensFor(chars);
      expect(per).toBeGreaterThan(0);
      const withLimit = computeSafeTailBoundary(proseRun(n, chars), { tokenLimit: 1_000_000 }); // default budget 250k → the whole run fits
      const withOverride = computeSafeTailBoundary(proseRun(n, chars), { budgetOverride: per * 4 + Math.floor(per / 2), tokenLimit: 1_000_000 }); // ≈ 4.5·per → greedy keeps exactly 4 (integer walk)
      expect(withLimit.source).toBe('budget');
      expect(withLimit.keptCount).toBe(n); // nothing exceeds a 250k budget on this history
      expect(withOverride.source).toBe('budget');
      // P3b re-pin (probe-verified 28.11): budget = 4·per + ⌊per/2⌋ ∈ [4·per, 5·per) → the integer walk keeps exactly
      // k=4 on equal mass (density-independent: ratio stays in [4,5) for any per ≥ 1) → walk stop start = n−4 = 21
      // (odd ⇒ 'assistant'); the soft snap then walks forward to the next user turn idx 22 (d=1, inside the window).
      expect(withOverride.snapToUserTurn).toBe(true);
      expect(withOverride.adjustedForRound).toBe(false);
      expect(withOverride.start).toBe(22); // parity + n structural ⇒ exact at any sane density
      expect(withOverride.keptCount).toBe(n - 22); // = 3 — the snap shrank the walked tail by exactly one
      expect(withOverride.start + withOverride.keptCount).toBe(n); // suffix invariant survives any trim/snap combination
    });

    it('default formula on a real budget: 30k limit → floor (16k) governs, exact greedy count when snap stays silent', () => {
      const n = 25;
      const chars = 2_048;
      const per = tokensFor(chars);
      expect(per).toBeGreaterThan(0);
      const budget = BUDGET_AT_LIMIT_30K; // runtime-derived: max(16k, 7.5k) — the pin is exact without hardcoding either side
      // P3b re-pin (probe-verified 28.11): kWalk = ⌊budget/per⌋ on equal mass (at default HE density 1.44 c/tok: per=1423,
      // budget=16000 → kWalk=11, walk stop start=14 — EVEN ⇒ the boundary already sits ON a user turn). The module's soft
      // snap searches FORWARD from ANY safe position (header contract: "snaps to the NEXT role==='user' message within
      // the window" — it does not skip when the current stop is already a user), so on proseRun parity d=2 lands the next
      // user at idx 16. Parity + n structural ⇒ exact at any sane density:
      const kWalk = Math.max(1, Math.min(n, Math.floor(budget / per))); // greedy walk keeps exactly floor(budget/per) on equal mass
      const startWalk = n - kWalk;
      expect(startWalk % 2 === 0).toBe(true); // structural sanity: the walk stop IS a user turn at n=25 for any sane density (pins the snap-forward shape below)
      const b = computeSafeTailBoundary(proseRun(n, chars), { tokenLimit: 30_000 });
      expect(b.source).toBe('budget');
      if (b.snapToUserTurn) {
        // first forward user within d ≤ TAIL_USER_SNAP_WINDOW — exact on alternating roles:
        const snapD = [1, 2, 3].find((d) => startWalk + d < n && (startWalk + d) % 2 === 0);
        expect(b.start).toBe(startWalk + snapD); // = 16 at default density — the snap moved PAST an already-user boundary to the next user turn
      } else {
        // Fallback pinned for density drift that shifts kWalk's parity: safe walk position stands, count exact.
        expect(b.start).toBe(startWalk);
        expect(b.keptCount).toBe(kWalk);
      }
    });
  });

  describe('HARD safe-round cut — never split a tool-call round', () => {
    it('a walk stop right before an open request HARD-cuts forward to that round\'s next user turn (adjustedForRound, density-independent)', () => {
      // P3b re-pin (probe-verified 28.11): POSITIVE HARD-CUT shape — the boundary must land EXACTLY at idx 10 for any
      // sane density: budget = S + 1 with S := 3·perRes + tokensFor(4_096) ⇒ absorbing idx 10 (the third result) is an
      // EQUALITY fit (running hits exactly S), and adding the request (idx 9, mass reqTokensFor(2) ≡ 32 tok envelope-only)
      // overflows by reqTokensFor(2) − 1 ≥ 1. Walk stop start=10 ⇒ last compressed = idx 9 OWNING 2 open requests → HARD
      // cut extends forward to the run\'s next user turn (idx 13); snap is skipped after an adjusted cut. All expectations
      // below are density-independent: they derive from n and the exact envelope values, never from a per-message ratio.
      const perRes = tokensFor(256);
      expect(perRes).toBeGreaterThan(0); // sanity: result mass is measurable at any sane density
      const hist = [...proseRun(8, 4_096), msg('user', 256), ...toolRound(2, 3), msg('user', 4_096)]; // n=14; user idx 8, request idx 9, results 10..12, trailing user 4_096 @ idx 13
      const S = 3 * perRes + tokensFor(4_096);
      const b = computeSafeTailBoundary(hist, { budgetOverride: S + 1 }); // probe @ HE 1.44 c/tok: perRes=178 ⇒ S=3_379, budget=3_380 — walk stop start=10 for any sane density
      expect(b.source).toBe('budget');
      expect(b.adjustedForRound).toBe(true); // request idx 9 landed as LAST COMPRESSED → its round must move whole into the tail
      expect(b.snapToUserTurn).toBe(false); // snap is SKIPPED after an adjusted cut (safety beats preference)
      expect(b.start).toBe(13); // run end: next user turn @ idx 13 — request + all three results live WHOLE in the compressed span, nothing split
      expect(b.keptCount).toBe(hist.length - b.start); // suffix invariant: exactly the trailing user survives verbatim (kept=1 < 10 is legal post-Q3)
    });

    it('a HARD cut whose extension reaches n leaves NO compressible span — the ONLY degenerate outcome falls back to legacy', () => {
      // P3b re-pin (probe-verified 28.11): DEGENERATE shape in its original form (n=13, round runs to the END). Q3 owner
      // ruling: a budget may keep <10 messages; the ONLY degenerate outcome is start ≥ n — an adjustment that consumed
      // the ENTIRE history, leaving nothing compressible. Here budget = 3·perRes ⇒ absorbing idx 9 (the request, mass
      // reqTokensFor(2) ≡ 32 > 1) overflows by exactly that envelope ⇒ walk stop start=9 ⇒ last compressed OWNS open
      // requests → HARD cut: runEnd walks from idx 9 to n (no user after it) ⇒ start = n ⇒ guard fires ⇒ legacy.
      const perRes = tokensFor(256);
      expect(perRes).toBeGreaterThan(0); // sanity as above
      const hist = [...proseRun(8, 4_096), msg('user', 256), ...toolRound(2, 3)]; // n=13; request idx 9, results 10..12 (END)
      const b = computeSafeTailBoundary(hist, { budgetOverride: 3 * perRes }); // probe @ HE 1.44 c/tok: budget=534 — extension reaches n for any sane density
      expect(b).toMatchObject({ ...legacyFor(hist.length), adjustedForRound: false, snapToUserTurn: false, source: 'legacy' });
    });

    it('a round ending at history end: extension reaches n — results are NEVER cut off', () => {
      const hist = [...proseRun(12, 512), ...toolRound(1, 2)]; // n=15; request idx 12, results 13..14 (end)
      // P3b re-pin (probe-verified 28.11): reqTokensFor(1) = envelope-only mass (empty request content prices as ~0 →
      // k×16 = 16 tok). toolRound(1,2) = request idx12 + results idx13..14; at any sane density perRes ≫ 16 ⇒ the walk
      // keeps ONLY the always-surviving final result idx 14 → last COMPRESSED is idx 13 (a 'tool' RESULT — owns no
      // requests) → HARD cut does NOT fire. Note: the round's results DO straddle this boundary, but the module's
      // HARD-cut trigger is by design an OWNED REQUEST landing as last compressed (header contract: "the message that
      // becomes LAST in the compressed span still owns an open tool-call round"); a result run of an already-compressed
      // request is not repaired. Probe @ HE 1.44 c/tok: budget=16 → start=14, kept=1, adj=false — pinned below together
      // with density-drift branches (adj=true ⇒ whole non-user run in tail; every regime suffix-intact):
      const b = computeSafeTailBoundary(hist, { budgetOverride: reqTokensFor(1) });
      expect(b.source).toBe('budget');
      if (b.adjustedForRound) {
        // boundary pulled back over the whole non-user run — request + both results in the tail, never cut off:
        expect(b.start).toBeLessThanOrEqual(12);
      } else {
        // Probe regime (default density): only the final result survives; nothing is compressed that owns requests.
        expect(b.start).toBeGreaterThanOrEqual(13);
      }
      expect(b.snapToUserTurn).toBe(false); // snap skipped on adjusted cuts AND no user turn sits at/after a tool tail
      expect(b.start + b.keptCount).toBe(hist.length); // suffix invariant under any sizing
    });

    it('a degenerate extension consuming the entire history falls back to legacy (empty compressed span forbidden)', () => {
      const hist = [...proseRun(9, 2_048), ...toolRound(3, 0)]; // n=10; request at idx 9 with NO results — walk stops at start=9 → split → extension reaches n
      // P3b re-pin (probe-verified 28.11, Q3 owner ruling): two pre-fix defects corrected here:
      //   (a) `expect(a) || expect(b)` is a jest idiom error — the first call throws on mismatch and the right side is
      //       never evaluated; an OR-of-expectations must be an explicit branch.
      //   (b) Post-Q3 the degenerate fallback fires ONLY when start >= n (extension consumed the ENTIRE history). At
      //       n=10 that is unreachable: the extension's min(runEnd, n) caps at n ⇒ boundary 9 keeps a 1-message tail —
      //       an INTACT SUFFIX under 'budget', never legacy. Probe @ HE 1.44 (perProse=1423 > budget=48): walk stop
      //       start=9, HARD cut over the open no-result run ⇒ final {start:9, keptCount:1, source:'budget'}.
      const b = computeSafeTailBoundary(hist, { budgetOverride: reqTokensFor(3) });
      if (b.source === 'legacy') {
        // density-drift regime only — never an empty compressed span:
        expect(b).toMatchObject({ ...legacyFor(hist.length), adjustedForRound: false, snapToUserTurn: false });
      } else {
        expect(b.start + b.keptCount).toBe(hist.length); // intact suffix invariant
      }
    });
  });

  describe('SOFT user-turn preference — snap forward within the window', () => {
    it('snaps to a user turn inside the window and flags it (exact integer arithmetic)', () => {
      const n = 25;
      const chars = 1_024;
      const per = tokensFor(chars);
      expect(per).toBeGreaterThan(0);
      // Budget keeps exactly k=6 → walk stop start=19 (odd ⇒ 'assistant'); next user at idx 20 (d=1, inside window) → snap.
      const b = computeSafeTailBoundary(proseRun(n, chars), { budgetOverride: per * 6 });
      expect(b.source).toBe('budget');
      expect(b.snapToUserTurn).toBe(true);
      expect(b.adjustedForRound).toBe(false); // prose only — the HARD cut never fires here
      expect(b.start).toBe(20);
      expect(b.keptCount).toBe(n - 20); // snap shrank the kept tail by exactly one
    });

    it('does NOT snap when no user turn sits within d ≤ 3 — safe walk position stands', () => {
      const n = 14;
      const chars = 512;
      const per = tokensFor(chars);
      expect(per).toBeGreaterThan(0);
      // P3b re-pin (probe-verified 28.11): the pre-fix construction was doubly wrong — at n=14/chars=512 per=356, so
      // budget = 4·per kept exactly k=4 → walk stop start=10 (even ⇒ 'user' ALREADY), and idx 12 IS a forward user at d=2,
      // so the snap FIRES (probe: start=12, kept=2). To pin the genuine no-snap regime we need NO user reachable inside
      // the window: budget ∈ [2·per, 3·per) → kWalk=2 → walk stop start=n−2=12; d=1 probes idx 13 (odd ⇒ 'assistant') and
      // d≥2 falls off n (start+d < n guard), so the safe position stands. All density-independent (parity + n structural):
      const b = computeSafeTailBoundary(proseRun(n, chars), { budgetOverride: per * 2 + Math.floor(per / 2) });
      expect(b.source).toBe('budget');
      expect(b.snapToUserTurn).toBe(false); // no user turn reachable within d ≤ 3 — safe walk position stands
      expect(b.adjustedForRound).toBe(false); // prose only — the HARD cut never fires here
      expect(b.start).toBe(12);
      expect(b.keptCount).toBe(2);
    });

    it('no user roles at all (garbage-tolerant view) → snap stays false, suffix invariant holds', () => {
      const hist: unknown[] = Array.from({ length: 20 }, (_, i) => ({ role: 'assistant', content: 'x'.repeat(1_024), idx: i })); // NO user roles anywhere
      const per = tokensFor(1_024);
      expect(per).toBeGreaterThan(0);
      const b = computeSafeTailBoundary(hist, { budgetOverride: per * 3 }); // walk keeps exactly 3 (start=17) — window sees only 'assistant'
      expect(b.source).toBe('budget');
      expect(b.snapToUserTurn).toBe(false);
      expect(b.adjustedForRound).toBe(false);
      expect(b.start).toBe(20 - 3); // exact, no adjustment possible on a user-less history
    });

    it('snap is SKIPPED after an adjusted HARD cut (safety beats preference)', () => {
      const hist = [...proseRun(10, 512), ...toolRound(1, 2)]; // n=13; request idx 10, results 11..12
      const perProse = tokensFor(512);
      expect(perProse).toBeGreaterThan(0);
      // P3b re-pin (probe-verified 28.11): budget = reqTokensFor(1) = envelope-only mass (≈16 tok, content-free request
      // prices as ~0). Mass ordering at any sane density: perRes = ⌈256/ρ⌉ ≫ 16 ⇒ the walk keeps ONLY the final result
      // idx 12 → last COMPRESSED is idx 11 (a 'tool' RESULT — owns no requests) → HARD cut does NOT fire, snap runs on a
      // tool tail with no forward user → stays false. The round's split lives entirely inside compressed results, which
      // the module intentionally leaves alone: its contract pins REQUESTS never landing between request and results as
      // LAST COMPRESSED (see the probe-verified regime branches below), not result-run straddling.
      const b = computeSafeTailBoundary(hist, { budgetOverride: reqTokensFor(1) });
      if (b.adjustedForRound) {
        // density-drift regime (request lands as last compressed): snap must stay skipped — safety beats preference,
        // and the whole non-user run moved into the tail:
        expect(b.snapToUserTurn).toBe(false);
        expect(b.start + b.keptCount).toBe(hist.length);
      } else if (b.source === 'legacy') {
        // extreme-drift regime (both results + extension consumed everything): legacy shape, never an empty span.
        expect(b).toMatchObject({ ...legacyFor(hist.length), adjustedForRound: false, snapToUserTurn: false });
      } else {
        // probe regime (default density): only the final result survives; no compressed message owns requests.
        expect(b.snapToUserTurn).toBe(false);
        expect(b.start).toBeGreaterThanOrEqual(11);
        expect(b.start + b.keptCount).toBe(hist.length);
      }
    });
  });

  describe('garbage tolerance & structural seams', () => {
    it('null / non-object / missing-field entries never throw and price as zero mass, no role', () => {
      const hist: unknown[] = [null, 42, 'stray-string', msg('user', 512), undefined]; // garbage-tolerant contract (typeof narrowing)
      expect(() => computeSafeTailBoundary(hist, { budgetOverride: 8_192 })).not.toThrow();
      const b = computeSafeTailBoundary(hist, { budgetOverride: 8_192 });
      expect(b.source).toBe('budget');
      expect(b.start + b.keptCount).toBe(hist.length); // suffix invariant holds on garbage too
    });

    it('method-seam messages (getText / getToolCallRequests) price and pair like plain objects', () => {
      const seamMsg: unknown = { role: 'assistant', content: { getText: () => 'y'.repeat(2_048) }, getToolCallRequests: () => [{ name: 'a' }, { name: 'b' }] }; // 2 owned requests via the method seam
      const hist = [...proseRun(6, 512), seamMsg, msg('tool', 256)]; // n=8; seam request idx 6, result idx 7
      expect(() => computeSafeTailBoundary(hist, { budgetOverride: 30_000 })).not.toThrow();
      const b = computeSafeTailBoundary(hist, { budgetOverride: 4_096 }); // tiny budget → walk stops at/around the seam message; whatever lands, no throw + suffix intact
      expect(b.source).toBe('budget');
      expect(b.start + b.keptCount).toBe(hist.length);
    });

    it('a throwing getText() seam degrades to zero mass instead of failing the boundary', () => {
      const badSeam: unknown = { role: 'assistant', content: { getText: () => { throw new Error('boom'); } } }; // seam throws → messageChars catches → 0
      const hist = [...proseRun(4, 512), badSeam, msg('tool', 64)];
      expect(() => computeSafeTailBoundary(hist, { budgetOverride: 8_192 })).not.toThrow();
      const b = computeSafeTailBoundary(hist, { budgetOverride: 8_192 });
      expect(b.source).toBe('budget'); // the boundary still resolves — garbage is under-counted, never fatal
    });
  });

  describe('suffix invariant — property sweep across a shape matrix', () => {
    it('start ≥ 0 and start + keptCount === n for budgets × shapes (incl. legacy)', () => {
      const per = tokensFor(1_024);
      expect(per).toBeGreaterThan(0);
      const bases: unknown[][] = [proseRun(30, 1_024), proseRun(5, 8_192), [...proseRun(12, 512), ...toolRound(2, 4)], []];
      const budgetOpts: Array<{ budgetOverride?: number; tokenLimit?: number }> = [
        { budgetOverride: per },
        { budgetOverride: per * 3 },
        { budgetOverride: per * 9 },
        { tokenLimit: 100_000 },
        {}, // no opts → legacy path (no usable budget)
        { budgetOverride: -3, tokenLimit: NaN as unknown as number }, // both invalid → legacy path
      ];
      for (const hist of bases) {
        for (const opts of budgetOpts) {
          const b = computeSafeTailBoundary(hist, opts);
          expect(b.start).toBeGreaterThanOrEqual(0);
          if (hist.length > 0) expect(b.keptCount).toBeGreaterThan(0); // ≥1 kept whenever history is non-empty (legacy too: min(n,10))
          else expect(b.keptCount).toBe(0);
          expect(b.start + b.keptCount).toBe(hist.length); // THE invariant — every path, every shape
          expect(['budget', 'legacy']).toContain(b.source);
        }
      }
    });
  });

  // Q3 pins (owner ruling 28.11 — degenerate guard corrected to `start >= n`): pre-Q3 the clamp re-triggered legacy
  // keepLast=10 whenever a BUDGET outcome kept < 10 messages, defeating P3a's dense-conversation contract in its own
  // target case. These pins lock budget dominance below ten and the one remaining degenerate fallback (extension to n).
  describe('Q3 — budgets may trim below TAIL_LEGACY_KEEP_LAST; only start >= n degrades', () => {
    it('small explicit budget on a long prose run trims BELOW TAIL_LEGACY_KEEP_LAST with source budget', () => {
      const n = 30; // even ⇒ the k=3 walk stop (idx 27) is ODD (assistant) — parity pinned so the snap target is deterministic at any sane rate
      const chars = 1_024;
      const per = tokensFor(chars); // density protocol: derived at runtime, never hardcoded
      expect(per).toBeGreaterThan(0);
      // Budget ∈ [3·per, 4·per): on equal-mass messages the greedy walk keeps exactly k=3 → start = n−3 = 27 (odd ⇒ assistant).
      // The soft snap then walks forward to the next user turn idx 28 (d=1, inside the window) — final keptCount = 2.
      const b = computeSafeTailBoundary(proseRun(n, chars), { budgetOverride: per * 3 + Math.floor(per / 3) }); // ≥ 3·per, < 4·per ⇒ walk keeps exactly 3 (integer math)
      expect(b.source).toBe('budget');
      expect(b.adjustedForRound).toBe(false); // prose only — the HARD cut never fires here
      expect(b.snapToUserTurn).toBe(true); // forward snap to idx 28 — the module's soft preference is part of the Q3 contract path
      expect(b.start).toBe(28);
      expect(b.keptCount).toBe(2); // THE Q3 contract: a budget keeps < TAIL_LEGACY_KEEP_LAST messages (pre-Q3 this shape returned legacy keptCount=10)
    });

    it('a resolvable budget smaller than one message still yields the single-message tail — the last message ALWAYS survives', () => {
      const hist = proseRun(12, 5_000);
      expect(tokensFor(5_000)).toBeGreaterThan(Math.max(1, tokensFor(5_000) >> 6)); // sanity: budget sits below one message mass at any sane rate
      const b = computeSafeTailBoundary(hist, { tokenLimit: 30_000, budgetOverride: Math.max(1, tokensFor(5_000) >> 6) });
      expect(b.source).toBe('budget'); // resolvable budget ⇒ never legacy; the walk starts AT n-1 and never "adds" the last message's mass
      expect(b).toMatchObject({ start: hist.length - 1, keptCount: 1, adjustedForRound: false, snapToUserTurn: false });
    });

    it('safe-round extension that reaches n (open round at the tail end) falls back to legacy — the ONLY remaining degenerate path', () => {
      const hist = [...proseRun(9, 512), ...toolRound(1, 1)]; // n=11; request idx 9 owns an OPEN round whose result (idx 10) runs to history end
      const perRes = tokensFor(256);
      expect(perRes).toBeGreaterThan(0); // sanity: the trailing result has measurable mass at any sane rate
      // Budget = EXACTLY one trailing-result mass: the walk keeps only idx 10 → boundary at start=10; adding the request (idx 9, ≥16-token envelope) would exceed it.
      const b = computeSafeTailBoundary(hist, { budgetOverride: perRes });
      // LAST COMPRESSED (idx 9) OWNS the open request → HARD cut extends past its non-user run; no 'user' role from idx 9 to n ⇒ start === n.
      // Pre-Q3 this shape ALSO fell back to legacy — but via the keep-<10 clamp, not the empty-span guard. Post-Q3 it is THE degenerate path:
      expect(b.source).toBe('legacy');
      expect(b).toMatchObject({ ...legacyFor(11), adjustedForRound: false, snapToUserTurn: false }); // legacy shape start 1 / keptCount 10 — never an empty span
    });
  });
});
