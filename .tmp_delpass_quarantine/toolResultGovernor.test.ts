/**
 * toolResultGovernor — P2a (A2 Governor) test pins, Compaction-Arc AB v2 (plan_1795804661633), 28.11 owner GO "mache damit weiter".
 *
 * Pins the Governor contract from src/toolResultGovernor.ts:
 * - 'auto' cap math: turnCap = liveLimit − max(8_000, limit×25%) (owner ruling "max(8k, 25%)").
 * - SHARED TURN BUDGET: remaining = turnCap − midLoopDelta — later results in the same turn see less room.
 * - SHAPE PRESERVATION: object keys and array lengths survive capping exactly; only string leaves shrink (head-biased).
 * - IN-BAND NOTICE / NO-RETRY: capped string leaves carry the self-describing governor marker; nothing stored, nothing retried.
 * - TOOL-RUNS-ALWAYS: no blocking surface exists at all — every outcome returns a payload safe to hand back to the host (post-execution cap only).
 * - FAIL-OPEN / SILENCE: mode 'off' short-circuits before any budget math; unpublished limit ⇒ untouched; exhausted budget ⇒ cheap elided skeleton.
 * - DENSITY SINGLE SOURCE: all expectations derive from getHighEntropyCharsPerToken() at runtime (density-protocol rule — never hardcode 1.44).
 *
 * The module is STATELESS by design — no setup/teardown beyond per-test injected state; resetGovernorForTests pins that contract too.
 */

import {
  AUTO_CAP_RESERVE_FLOOR_TOKENS,
  AUTO_CAP_RESERVE_PCT,
  FIXED_CAP_DEFAULT_TOKENS,
  GOVERNOR_ELIDED_MARKER,
  autoCapTokens,
  buildGovernorMarkerLine,
  governToolResult,
  resolveFixedCapTokens,
  resolveGovernorMode,
  resetGovernorForTests,
  type GovernorConfigView,
  type GovernToolResultOptions,
  type GovernorTurnState,
} from '../src/toolResultGovernor.js';
import { getAgenticCharsPerToken, estimateTokensFromCharsOfClass, getHighEntropyCharsPerToken, setAgenticCharsPerToken } from '../src/tokenStatsManager.js';

/** Fixed turn state for hermetic decisions: limit 100k → reserve max(8k, 25k)=25k → cap 75k tokens (the 'auto' ruling on a normal window). */
const LIMIT_100K = 100_000;
const CAP_75K = autoCapTokens(LIMIT_100K);

/** P2b (28.11): tests inject typed partial views over the REAL schema keys — replaces the ad-hoc structural type from P2a. */
type TestConfig = GovernorConfigView;

function withState(state: GovernorTurnState, config?: TestConfig): GovernToolResultOptions {
  return { getState: () => state, config };
}

describe('toolResultGovernor — P2a governor contract', () => {
  const density = getHighEntropyCharsPerToken(); // runtime-derived (density protocol) — default applied high-entropy pricing at menu default

  it('pins the constant rulings (8k floor / 25% pct / fixed default)', () => {
    expect(AUTO_CAP_RESERVE_FLOOR_TOKENS).toBe(8_000);
    expect(AUTO_CAP_RESERVE_PCT).toBe(25);
    expect(FIXED_CAP_DEFAULT_TOKENS).toBe(48_000);
  });

  it('resetGovernorForTests is a no-op pinning the statelessness contract (no module state may exist to leak between turns)', () => {
    expect(() => resetGovernorForTests()).not.toThrow();
    // Two consecutive identical evaluations must give identical outcomes — proof there is no hidden accumulator.
    const opts = withState({ maxContextTokens: LIMIT_100K, midLoopDeltaTokens: 0 });
    const a = governToolResult({ payload: 'x'.repeat(20_000), toolName: 't' }, opts);
    const b = governToolResult({ payload: 'x'.repeat(20_000), toolName: 't' }, opts);
    expect(a.governed).toBe(b.governed);
    expect(a.payload).toEqual(b.payload);
  });

  describe('autoCapTokens — reserve = max(8k, limit×25%)', () => {
    it('floor dominates below the tie point (limit < 32k)', () => {
      // 20k: 25% = 5k < 8k ⇒ cap = 12k
      expect(autoCapTokens(20_000)).toBe(12_000);
    });

    it('tie point at exactly 32k (both terms 8k)', () => {
      expect(autoCapTokens(32_000)).toBe(24_000);
    });

    it('percentage dominates above the tie point', () => {
      // 100k: 25% = 25k > 8k ⇒ cap = 75k ; 1M ⇒ cap = 900k (no floor effect)
      expect(autoCapTokens(100_000)).toBe(CAP_75K);
      expect(autoCapTokens(1_000_000)).toBe(750_000);
    });

    it('is silent for non-positive / non-finite limits (fail-open: cap 0 ⇒ governor never fires)', () => {
      expect(autoCapTokens(0)).toBe(0);
      expect(autoCapTokens(-1_000)).toBe(0);
      expect(autoCapTokens(NaN)).toBe(0);
      expect(autoCapTokens(Number.POSITIVE_INFINITY)).toBe(0);
    });
  });

  describe('mode & fixed-cap resolution (legacy-safe fallbacks)', () => {
    it("absent config → 'enforce' default; valid modes pass through", () => {
      expect(resolveGovernorMode(undefined)).toBe('enforce');
      expect(resolveGovernorMode(null)).toBe('enforce');
      expect(resolveGovernorMode({})).toBe('enforce');
      expect(resolveGovernorMode({ contextGuardGovernorMode: 'off' })).toBe('off');
      expect(resolveGovernorMode({ contextGuardGovernorMode: 'advise' })).toBe('advise');
      expect(resolveGovernorMode({ contextGuardGovernorMode: 'enforce' })).toBe('enforce');
    });

    it("corrupted explicit garbage → conservative 'off' (never surprise-cap on bad data)", () => {
      expect(resolveGovernorMode({ contextGuardGovernorMode: 'bogus-string' })).toBe('off');
      expect(resolveGovernorMode({ contextGuardGovernorMode: 42 })).toBe('enforce'); // non-string → treated as absent (zod default)
    });

    it('resolveFixedCapTokens honors positive finite numbers and falls back to the 48k default', () => {
      expect(resolveFixedCapTokens({ contextGuardToolResultCap: 10_000 })).toBe(10_000);
      expect(resolveFixedCapTokens(undefined)).toBe(FIXED_CAP_DEFAULT_TOKENS);
      expect(resolveFixedCapTokens({ contextGuardToolResultCap: 'oops' })).toBe(FIXED_CAP_DEFAULT_TOKENS);
      expect(resolveFixedCapTokens({ contextGuardToolResultCap: -5 })).toBe(FIXED_CAP_DEFAULT_TOKENS);
    });
  });

  describe('governToolResult — fail-open & silence invariants', () => {
    it("mode 'off' short-circuits BEFORE any budget math (even an exhausted state passes through untouched)", () => {
      const opts = withState({ maxContextTokens: LIMIT_100K, midLoopDeltaTokens: CAP_75K + 999_999 }, { contextGuardGovernorMode: 'off' });
      const big = 'z'.repeat(400_000);
      const out = governToolResult({ payload: big, toolName: 't' }, opts);
      expect(out.governed).toBe(false);
      expect(out.payload).toBe(big); // identity — zero copies, zero math
    });

    it('unpublished limit (maxContextTokens=0) → untouched even with a giant payload (no false-positive flood before first preprocess())', () => {
      const opts = withState({ maxContextTokens: 0, midLoopDeltaTokens: 0 });
      const big = 'z'.repeat(400_000);
      const out = governToolResult({ payload: big, toolName: 't' }, opts);
      expect(out.governed).toBe(false);
      expect(out.payload).toBe(big);
    });

    it('payload that fits the remaining budget → identity untouched (no marker, no copy)', () => {
      const small = 'fits'.repeat(100); // 400 chars ≈ 278 est tokens << 75k cap
      const opts = withState({ maxContextTokens: LIMIT_100K, midLoopDeltaTokens: 1000 });
      const out = governToolResult({ payload: small, toolName: 't' }, opts);
      expect(out.governed).toBe(false);
      expect(out.payload).toBe(small);
      expect(out.estimatedOriginalTokens).toBe(estimateTokensFromCharsOfClass(small.length, 'highEntropy'));
    });

    it('an injected getState reaching exhaustion stays SILENT (test setup must not emit production FAIL-LOUD lines)', () => {
      const spy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        // delta ≥ cap ⇒ exhausted — but via injection the warn path is skipped by design.
        governToolResult({ payload: 'w'.repeat(50_000), toolName: 't' }, withState({ maxContextTokens: LIMIT_100K, midLoopDeltaTokens: CAP_75K }));
        expect(spy).not.toHaveBeenCalled();
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('governToolResult — string capping (shape + marker + budget pin)', () => {
    it('capped flat string: head preserved, marker attached, governed size within the remaining token budget', () => {
      const original = 'H'.repeat(20_000) + 'TAIL'; // 20k chars ≈ 13.9k est tokens > 75k? no — pick limit where cap < est below
      // Use limit 20k ⇒ cap 12k tok; original ≈ ceil(20006/1.44)=13_893 tok > 12k ⇒ must cap.
      const opts = withState({ maxContextTokens: 20_000, midLoopDeltaTokens: 0 });
      const out = governToolResult({ payload: original, toolName: 'run_powershell' }, opts);

      expect(out.governed).toBe(true);
      expect(typeof out.payload).toBe('string'); // shape preserved at the leaf type level
      const p = out.payload as string;
      expect(p.startsWith(original.slice(0, 50))).toBe(true); // head-biased keep (28.11 fair share: a single capped leaf claims up to max(512, 10% of pool) ⇒ here kept ≈ 1_728 − notice.length ≈ ~1.1k chars ≫ 50)
      expect(p.endsWith('End of governor marker.')).toBe(true);
      // NOTE: the tool label rides in the console.log line (log/marker channel split — markers stay generic so their length is input-stable); pin the WHAT/WHY/HOW wording instead.
      expect(out.turnCapTokens).toBe(12_000);
      // THE budget pin: governed payload must fit the turn's remaining cap at the same pricing class its delta will be recorded with.
      expect(estimateTokensFromCharsOfClass(p.length, 'highEntropy')).toBeLessThanOrEqual(12_000);
    });

    it('marker line is self-describing (WHAT/WHY/HOW + no-retry wording) and bounded in size', () => {
      const m = buildGovernorMarkerLine('read_file_chunked', 5_000, 90_000, 62_501);
      expect(m).toContain('OUTPUT CAPPED');
      expect(m).toContain('5,000 of ~90,000 chars'); // toLocaleString formatting — locale-pinned (en-US) numbers
      expect(m).toContain('nothing is retried automatically'); // NO-RETRY semantics are part of the in-band contract
      expect(m).toContain('End of governor marker.');
      expect(m.length).toBeLessThan(700); // bounded self-size — must stay cheap relative to any cap it reserves against
    });

    it('empty string payload is never "capped" into a bare marker (zero-length input stays zero-length, even under exhaustion)', () => {
      const opts = withState({ maxContextTokens: 20_000, midLoopDeltaTokens: 19_999 * density + 1 }); // delta > cap ⇒ exhausted; est('')=0 ≤ remaining(=0) still fits
      // est of '' is 0 ≤ remaining ⇒ untouched by the fits-check even under pressure.
      const out = governToolResult({ payload: '', toolName: 't' }, opts);
      expect(out.governed).toBe(false);
      expect(out.payload).toBe('');
    });
  });

  describe('governToolResult — deep walk shape preservation (objects/arrays)', () => {
    it('object result: every key survives, numbers untouched, only long string leaves shrink with markers', () => {
      const stdout = 'S'.repeat(60_000); // ≈ 41.7k est tokens > 12k cap (limit 20k)
      const payload = {
        stdout,
        stderr: '',
        exitCode: 0,
        durationMs: 1234.5,
        ok: true,
        nested: { log: 'L'.repeat(60_000), count: 7 },
      };
      const opts = withState({ maxContextTokens: 20_000, midLoopDeltaTokens: 0 });
      const out = governToolResult({ payload, toolName: 'execute_command' }, opts);

      expect(out.governed).toBe(true);
      const p = out.payload as typeof payload;
      // KEY SHAPE — same keys at both levels, insertion order preserved
      expect(Object.keys(p)).toEqual(['stdout', 'stderr', 'exitCode', 'durationMs', 'ok', 'nested']);
      expect(Object.keys(p.nested)).toEqual(['log', 'count']);
      // non-string leaves byte-identical
      expect(p.stderr).toBe('');
      expect(p.exitCode).toBe(0);
      expect(p.durationMs).toBe(1234.5);
      expect(p.ok).toBe(true);
      expect(p.nested.count).toBe(7);
      // string leaves: capped, marker attached, head preserved (28.11 test-bug fix: each leaf keeps ITS OWN head — the loop previously
      // asserted 'S'×10 on BOTH strings while nested.log is built from 'L'.repeat(60_000), making iteration 2 unsatisfiable by construction)
      for (const [s, head] of [[p.stdout as string, 'S'], [p.nested.log as string, 'L']] as const) {
        expect(s.length).toBeLessThan(60_000);
        expect(s.startsWith(head.repeat(10))).toBe(true);
        expect(s.endsWith('End of governor marker.')).toBe(true);
      }
      // whole governed payload fits the turn cap at its recorded pricing class
      const jsonLen = JSON.stringify(out.payload).length;
      expect(estimateTokensFromCharsOfClass(jsonLen, 'highEntropy')).toBeLessThanOrEqual(12_000 + 512); // small scaffold tolerance (≤ a few hundred chars of keys/braces)
    });

    it('array result: length preserved exactly, items individually capped — never dropped or appended', () => {
      const items = Array.from({ length: 3 }, (_, i) => `ITEM-${i}-`.padEnd(20_000, 'x')); // 3× 20k chars — each exceeds the fair share (max(512, 10% of pool)) ⇒ items 2..4 cap to their share with markers while item 1 keeps its full 20k (28.11)
      const payload = ['HEADER-STRING'.repeat(1_500), ...items]; // first item ≈ 19.5k chars alone > cap share
      const opts = withState({ maxContextTokens: 20_000, midLoopDeltaTokens: 0 });
      const out = governToolResult({ payload, toolName: 'list_directory' }, opts);

      expect(out.governed).toBe(true);
      const p = out.payload as unknown[];
      expect(Array.isArray(p)).toBe(true);
      expect(p.length).toBe(4); // SAME length — the count contract is part of the shape
      for (const s of p) {
        expect(typeof s).toBe('string');
        const str = s as string;
        expect(str.endsWith('End of governor marker.')).toBe(true);
      }
      // combined governed size within budget (+scaffold tolerance: 4 brackets/commas)
      let totalChars = 0;
      for (const s of p) totalChars += (s as string).length;
      expect(estimateTokensFromCharsOfClass(totalChars, 'highEntropy')).toBeLessThanOrEqual(12_000 + 64);
    });

    it('contrast case: at the 100k limit (cap 75k) a ~41.7k-token result still FITS untouched — only the small-cap window below proves capping', () => {
      const src = 'a'.repeat(60_000);
      const first = governToolResult({ payload: src, toolName: 't' }, withState({ maxContextTokens: LIMIT_100K, midLoopDeltaTokens: 0 }));
      expect(first.governed).toBe(false); // 41.7k est tok ≤ 75k cap ⇒ identity — pins the auto-cap margin on a normal window (density-agnostic via runtime estimate)
      expect(first.payload).toBe(src);
    });

    it('shared turn budget (real cap case): later result truncates HARDER with the same original size', () => {
      // Limit 20k ⇒ cap 12k tok. First result consumes ~9k of the delta; second must fit only ~3k.
      const optsA = withState({ maxContextTokens: 20_000, midLoopDeltaTokens: 0 });
      const optsB = withState({ maxContextTokens: 20_000, midLoopDeltaTokens: Math.floor(9_000) });

      const a = governToolResult({ payload: 'b'.repeat(30_000), toolName: 't' }, optsA);
      const b = governToolResult({ payload: 'b'.repeat(30_000), toolName: 't' }, optsB);

      expect(a.governed).toBe(true);
      expect(b.governed).toBe(true);
      const la = (a.payload as string).length;
      const lb = (b.payload as string).length;
      expect(la).toBeGreaterThan(lb); // later in the turn ⇒ strictly less room ⇒ smaller governed output
    });

    it('exhausted budget: shape skeleton with the cheap elided marker per leaf (bounded cost, keys intact)', () => {
      const payload = { a: 'x'.repeat(10_000), b: ['y'.repeat(10_000), 42], c: null };
      const opts = withState({ maxContextTokens: LIMIT_100K, midLoopDeltaTokens: CAP_75K + 1 }); // delta ≥ cap ⇒ exhausted
      const out = governToolResult({ payload, toolName: 't' }, opts);

      expect(out.governed).toBe(true);
      expect(out.remainingTurnTokens).toBe(0);
      const p = out.payload as typeof payload;
      expect(Object.keys(p)).toEqual(['a', 'b', 'c']); // shape intact
      expect(p.a).toBe(GOVERNOR_ELIDED_MARKER);
      expect(Array.isArray(p.b)).toBe(true);
      expect(p.b.length).toBe(2);
      expect(p.b[0]).toBe(GOVERNOR_ELIDED_MARKER);
      expect(p.b[1]).toBe(42); // non-string leaves never touched, even in the skeleton
      expect(p.c).toBeNull();

      // cost pin: the whole skeleton must be CHEAP relative to the original (the point of elision under exhaustion)
      const skelChars = JSON.stringify(out.payload).length;
      expect(skelChars).toBeLessThan(1_000);
    });
  });

  describe('governToolResult — edge & fail-open robustness', () => {
    it('non-serializable payload (circular refs) passes through untouched: est collapses to the fallback bound, host SDK would reject such results anyway', () => {
      const circular: Record<string, unknown> = { self: null };
      circular.self = circular;
      // payloadCharsOf(object) → JSON.stringify throws inside safeJsonLen → String() fallback (~15 chars) ⇒ est ≈ 11 tok ≤ any cap ⇒ fits path.
      // Pinned contract: NEVER throw, never corrupt — and a non-serializable result is out of the Governor's remit anyway (the host SDK would
      // fail to serialize it pre-governor too; that is a pre-existing wrapper contract, not something this module may change).
      const payload = { big: 'q'.repeat(40_000), ref: circular };
      let out;
      expect(() => {
        out = governToolResult({ payload, toolName: 't' }, withState({ maxContextTokens: 20_000, midLoopDeltaTokens: 0 }));
      }).not.toThrow();
      expect(out!.governed).toBe(false);
      expect(out!.payload).toBe(payload); // identity — the fits path returns the input itself
      expect((out!.payload as typeof payload).ref).toBe(circular);
    });

    it('undefined/null/number/boolean payloads pass through by reference regardless of state (scalars cost 0 tokens)', () => {
      const opts = withState({ maxContextTokens: 20_000, midLoopDeltaTokens: 19_000 }); // under pressure — still must not touch scalars
      for (const v of [undefined as unknown, null as unknown, 42, true]) {
        const out = governToolResult({ payload: v, toolName: 't' }, opts);
        expect(out.governed).toBe(false);
        expect(out.payload === v || (v == null && out.payload == null)).toBe(true); // identity for all of these (undefined/null by reference)
      }
    });

    it('density protocol: expectations hold at a CHANGED menu density too (re-derive, never hardcode)', () => {
      const menuDensityBefore = getAgenticCharsPerToken(); // MENU value to restore exactly (the applied value is a derived clamp, not restorable 1:1)
      try {
        // Menu density 2.0 ⇒ applied high-entropy = min(2.0, max(1.0, 2.0×0.4=0.8)) = 1.0 c/tok (floor-bound) — worst-case pricing.
        setAgenticCharsPerToken(2.0);
        const d = getHighEntropyCharsPerToken();
        expect(d).toBe(1.0);

        // limit 20k ⇒ cap 12k tok; at 1 c/tok that is 12_000 chars of leaf room — the pin must still hold at this density.
        const opts = withState({ maxContextTokens: 20_000, midLoopDeltaTokens: 0 });
        const out = governToolResult({ payload: 'd'.repeat(30_000), toolName: 't' }, opts);
        expect(out.governed).toBe(true);
        const p = out.payload as string;
        expect(estimateTokensFromCharsOfClass(p.length, 'highEntropy')).toBeLessThanOrEqual(12_000);
      } finally {
        setAgenticCharsPerToken(menuDensityBefore); // restore the EXACT menu value — every other suite in this file derives from it at runtime
      }
    });
  });

  describe('invariants vs siblings (budgetGuard parity)', () => {
    it("uses the SAME shared projection inputs as M2: baseline is irrelevant, only limit + midLoopDelta drive decisions", () => {
      // Identical (limit, delta) pairs must give identical outcomes regardless of any other context — no hidden state.
      const mk = (delta: number) => withState({ maxContextTokens: 60_000, midLoopDeltaTokens: delta });
      const a = governToolResult({ payload: 'k'.repeat(50_000), toolName: 't' }, mk(1234));
      const b = governToolResult({ payload: 'k'.repeat(50_000), toolName: 't' }, mk(1234));
      expect(a.payload).toEqual(b.payload);
      expect(a.remainingTurnTokens).toBe(b.remainingTurnTokens);
    });

    it("marker self-size stays within the bounds its truncation math reserves (kept + marker ≤ room for every plausible keep)", () => {
      // The truncation reserves noticeFactory(keep).length then keeps `keep` chars — invariant: reserved ≥ actual for all keep ∈ [0, 17280].
      const original = 99_999;
      const est = estimateTokensFromCharsOfClass(original, 'highEntropy');
      let maxDrift = 0;
      for (const keep of [0, 1, 100, 1_000, 5_000, 9_999, 12_345, 17_280]) {
        const m = buildGovernorMarkerLine('t', keep, original, est);
        // reserve uses noticeFactory(room) with room ≥ keep: marker length may only GROW slightly as kept digits grow (6 digits → same width here).
        maxDrift = Math.max(maxDrift, Math.abs(m.length - buildGovernorMarkerLine('t', 17_280, original, est).length));
      }
      // Bounded drift comes from en-US digit width + thousands separators across the keep range (e.g. '1,000' vs '17,280'). The reservation stays
      // conservative regardless: keep = room − reservedMarkerLength(keep), so any marker SHORTER than reserved only increases headroom, never breaks it.
      expect(maxDrift).toBeLessThanOrEqual(6);
    });
  });

  void density; // pin: density is read for test-local arithmetic parity (kept referenced so the protocol line above is live, not dead)
});
