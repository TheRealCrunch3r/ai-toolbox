/**
 * A4.5 IN-LOOP COMPACTION — loop-mode unit pins (Compaction-Arc AB v2, P4a; 30.11).
 *
 * Scope: the PURE chunker/prompt primitives from src/contextGuardLoopCompaction.ts plus the compressMidLoop()
 * wiring added in A4.4 (opts.compactionMode === 'loop' → incremental path with A5 LRU cache hits, deterministic
 * degradation to the classic single-pass path on ANY loop failure). The 'off'/undefined flag never enters the new
 * code at all — the en/config byte-parity of the mode UI is pinned by ulv2BytePin (unchanged), and every assertion
 * below that feeds compactionMode undefined asserts pre-A4 behavior stays reachable.
 *
 * Conventions: LCG seed 42 for any synthetic content (deterministic across runs/platforms); real ContextGuard
 * instances with a DUCK-TYPED lmClient stub (no SDK, no network) — the only surface touched is llm.model(id).respond().
 */

import { planLoopChunks, chunkToPromptText } from '../src/contextGuardLoopCompaction';
import type { LoopChunk } from '../src/contextGuardLoopCompaction';
import { ContextGuard, type ContextGuardConfig } from '../src/contextGuard'; // P4b pin — Partial<ContextGuardConfig> override on makeGuardFixture (back-compat: absent → unchanged)
import type { LMStudioClient } from '@lmstudio/sdk';
import fs from 'fs'; // A5 pin — tmp-disk hygiene for the singleton chunk cache (compactionChunkCache.test.ts convention)
import os from 'os';
import path from 'path';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir'; // A5 pin — real disk I/O under a throwaway working dir; repo state never touched
import { compactionChunkCacheForTests } from '../src/compactionChunkCache'; // A5 pin — adopt one identity on the process-wide singleton for the two-pass hit test (no B1/B2/B3 boundary runs in this file)
// NOTE: extensionless test-side imports resolve via ts-jest moduleFileExtensions; the NodeNext .js specifiers used by
// src-to-src edges (e.g. contextGuardLoopCompaction's './tailBoundary.js') are covered in jest.config.cjs (A4.5 entry, 30.11).

// ==================== Deterministic fixtures ====================

/** LCG seed 42 — the repo convention for synthetic-but-stable content; never Math.random(). */
function lcgText(seed: number, n: number): string {
  let state = seed >>> 0;
  const words: string[] = [];
  for (let i = 0; i < n; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    words.push(`tok${(state % 1_000_000).toString().padStart(6, '0')}`);
  }
  return words.join(' ');
}

/** Minimal message shape — ContextMessage is an open record; toolCallRequests array form (tailBoundary seam field parity). */
const msg = (role: string, content: string, toolCallRequests?: Array<{ callId: string }>): Record<string, unknown> => {
  const m: Record<string, unknown> = { role, content };
  if (toolCallRequests) m.toolCallRequests = toolCallRequests;
  return m;
};

const boundsOf = (plan: ReturnType<typeof planLoopChunks>): Array<[number, number]> => plan.chunks.map((c) => [c.start, c.end]);

// ==================== Chunker pins ====================

describe('contextGuardLoopCompaction — pure chunker + prompt text', () => {
  test('T-A — n=9 with an owned request at index 3: SAFE-ROUND repair moves the first cut 4→6; bounds [[0,6)[6,8)[8,9)]', () => {
    const span = [
      msg('user', 'q1'),
      msg('assistant', 'a1'),
      msg('assistant', 'r1'),
      msg('assistant', 'calls a tool', [{ callId: 'reqA' }]), // index 3 — OWNS a request whose results follow
      msg('assistant', 'tool result text'),
      msg('assistant', 'more result text'),
      msg('user', 'q2'),
      msg('assistant', 'a2'),
      msg('user', 'q3'),
    ];
    const plan = planLoopChunks(span);
    expect(boundsOf(plan)).toEqual([[0, 6], [6, 8], [8, 9]]); // target=max(4,floor(9*25%))=4; raw cuts [4,8]; cut 4 repaired forward past the run to 6
    expect(plan.adjustedForRound).toBe(true);
    const [c0, c1, c2] = plan.chunks;
    expect(c0.carriedCallIds).toEqual([]); // first chunk never carries
    expect(c1.carriedCallIds).toEqual([]); // chunk 0 ends at index 5 (a plain assistant message) — nothing owned crosses into it
    expect(c2.carriedCallIds).toEqual([]);
    expect(c0.contentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(c1.contentHash).not.toBe(c0.contentHash); // distinct spans → distinct keys
  });

  test('T-B — n=15 with an owned request at index 7 and a NON-user result run: cut 8 repairs forward to 9 (run covers 7,8), later cuts survive', () => {
    // Roles: even = user, odd = assistant — EXCEPT the repair fixture overrides 7..8 so the owning message's RESULT run is
    // non-user and stops at the user turn of index 9. (With a plain alternating fixture the run would end AT cut → `repaired <= cut`
    // defensive break, no move: see the dedicated pin below.)
    const span = Array.from({ length: 15 }, (_, i) => {
      if (i === 7) return msg('assistant', 'calls a tool', [{ callId: 'req-7' }]);
      if (i === 8) return msg('assistant', 'tool result text'); // the request's result — non-user, so it must not be split from its owner
      if (i === 9) return msg('user', `m${i}`); // explicit USER stop for the run: parity with the stated intent — the bare alternation rule
      // above makes odd indices assistant, which would extend the run past 9 to user index 10 instead of stopping at the turn of 9.
      return msg(i % 2 === 0 ? 'user' : 'assistant', `m${i}`);
    });
    const plan = planLoopChunks(span);
    expect(plan.adjustedForRound).toBe(true); // exactly one repair happened (cut 8 → 9)
    // Raw cuts [4,8,12]; right→left: cut 12 — span[11] owns none; cut 8 — span[7] OWNS → run from 7 over the non-user messages 7,8
    // stops at user index 9 ⇒ repaired=9 > cut ⇒ WRITE-BACK of the repaired position in place (raw 8 is consumed), later cuts ≤ 9 pruned
    // (none — 12 survives); cut 4 — span[3] owns none → stays. A forward repair never swallows EARLIER cuts: chunk 0 keeps its raw end 4,
    // so the bounds are [0,4) [4,9) [9,12) [12,15).
    expect(boundsOf(plan)).toEqual([[0, 4], [4, 9], [9, 12], [12, 15]]);
    const [c0, c1, c2] = plan.chunks; // (c3 = [12,15) — asserted via boundsOf above)
    expect(c0.carriedCallIds).toEqual([]); // first chunk never carries
    // The safety invariant this pin exists for: the owner (7) and its result (8) are BOTH inside chunk 1 [4,9) — nothing crosses a boundary.
    expect(c1.carriedCallIds).toEqual([]); // prev last message = index 3 (plain assistant) owns no requests → no carry by construction
    expect(c2.carriedCallIds).toEqual([]); // prev last message = index 8 (the result) owns none either
  });

  test('repair no-op: when a user turn directly follows the owning message, `repaired <= cut` breaks without moving — boundary stays, flag untouched', () => {
    const span = Array.from({ length: 15 }, (_, i) => (i === 7 ? msg('assistant', 'calls a tool', [{ callId: 'req-7' }]) : msg(i % 2 === 0 ? 'user' : 'assistant', `m${i}`)));
    const plan = planLoopChunks(span);
    // cut 8: run from span[7] (assistant) stops at user index 8 ⇒ repaired = 8 ≤ cut → defensive break, NO move anywhere.
    expect(plan.adjustedForRound).toBe(false);
    expect(boundsOf(plan)).toEqual([[0, 4], [4, 8], [8, 12], [12, 15]]); // raw cuts survive untouched (n=15 → floor(15*25%)=3 < min 4)
    expect(plan.chunks[0].carriedCallIds).toEqual([]); // owner's "results" are the following USER turn — nothing is ever carried in this shape
  });

  test('carry marker — the reachable shape: a USER-role owning message at span[cut-1] makes the repair break WITHOUT moving, leaving the owner LAST of chunk 0', () => {
    // The run-extension starts AT cut-1 and stops on any user-role message — so when the OWNING message itself has role 'user' (host
    // inlining shape: a user turn carrying toolCallRequests), repaired = cut-1 ≤ cut → defensive break, NO move. The boundary then
    // lands directly behind an owner whose results continue at/after `cut` — exactly what carriedCallIds documents ("a repair pushes
    // those owned requests INTO the next chunk … emitted exactly once as [CARRIED-REQUEST n] markers").
    // n=9 → target=max(4,floor(2.25))=4 → raw cuts [4,8]. The CARRY check of chunk k inspects the LAST message of chunk k-1 (prevLastIndex = end-1) — so to fire chunk 1's carry, the
    // user-role owner must sit at index span[4-1] = 3, one before surviving boundary 4:
    const span2 = [
      msg('user', 'q1'),                          // 0
      msg('assistant', 'a1'),                      // 1
      msg('assistant', 'a2'),                      // 2 — plain filler (keeps index 3 as the sole owner)
      msg('user', 'inline request B', [{ callId: 'reqB' }]), // 3 — USER-role owner at span[cut-1] for cut=4; run breaks immediately ⇒ boundary STAYS behind it
      msg('assistant', 'result-of-B'),             // 4 — the request's result continues AFTER the boundary → must be CARRIED into chunk 1, never orphaned
      msg('assistant', 'a3'),                      // 5
      msg('user', 'q2'),                           // 6
      msg('assistant', 'a4'),                      // 7 — plain: span[8-1] for cut=8 owns none → no repair there
      msg('user', 'q3'),                           // 8
    ];
    const plan = planLoopChunks(span2);
    // Right→left: cut 8 — span[7] owns none ⇒ stays. Cut 4 — span[3] OWNS but has role 'user' → the run starts at 3 and stops IMMEDIATELY
    // (span[3].role==='user') ⇒ repaired=3 ≤ 4 ⇒ defensive break, NO move anywhere:
    expect(plan.adjustedForRound).toBe(false); // a no-op repair must NOT flag adjustment — pinning the honest side effect
    expect(boundsOf(plan)).toEqual([[0, 4], [4, 8], [8, 9]]); // chunk 1 = [4,8): its carry check sees span[end(0)-1]=span[3] — the OWNER → carries reqB exactly once:
    const [, c1] = plan2chunks(plan);
    expect(c1.carriedCallIds).toEqual(['reqB']); // CallId-Mapping contract: the id is pushed into the next chunk's prompt, emitted once
    expect(c1.contentHash).not.toBe(plan.chunks[0].contentHash); // carry ids feed the hash — same span, different carried set ⇒ different key
  });

  /** Tiny helper: typed chunk access without re-importing the plan type gymnastics. */
  function plan2chunks(p: ReturnType<typeof planLoopChunks>): Array<LoopChunk> { return p.chunks; }

  test('no carry when repair swallows request+results into one chunk; carry DOES fire for an owner whose result run ends AT the cut (repaired == cut break)', () => {
    // n=8 → target=max(4,floor(2))=4; single raw cut at 4. Put the OWNING message at index 3 (last of chunk 0);
    // its results continue as non-user messages so repair pushes the cut past them: run from 3 over 3,4,5 → user at 6 ⇒ cut→6.
    const span = [
      msg('user', 'q1'),
      msg('assistant', 'a1'),
      msg('assistant', 'r0'),
      msg('assistant', 'calls a tool', [{ callId: 'reqX' }]), // index 3 — last of the would-be chunk, OWNS reqX
      msg('assistant', 'result-1'),
      msg('assistant', 'result-2'),
      msg('user', 'q2'),
      msg('assistant', 'a2'),
    ];
    const plan = planLoopChunks(span);
    expect(boundsOf(plan)).toEqual([[0, 6], [6, 8]]); // cut repaired 4→6: chunk 0 ends at index 5 — reqX is STILL inside chunk 0 (indices 3..5) with its results
    expect(plan.chunks[1].carriedCallIds).toEqual([]); // the repair kept request+results together in ONE chunk, so nothing crosses

    // Second shape (same test): owner at index 3 (ASSISTANT role) whose "result" is an immediately-following USER turn
    // (host inlined it). n=10 → target=max(4, floor(2.5))=4 → cuts [4,8]:
    const span2 = [
      msg('user', 'q1'),
      msg('assistant', 'a1'),
      msg('assistant', 'r0'),
      msg('assistant', 'calls a tool', [{ callId: 'reqY' }]), // index 3 owns; results would be the NEXT user turn (host inlined them)
      msg('user', 'q2-with-results-pasted'),
      msg('assistant', 'a2'),
      msg('assistant', 'r1'),
      msg('user', 'q3'),
      msg('assistant', 'a3'),
      msg('assistant', 'r2'),
    ];
    const plan2 = planLoopChunks(span2);
    // cut 8: span[7] owns none ⇒ stays. Cut 4: span[3] OWNS → run from 3 covers the (non-user) message 3 itself and stops at user
    // index 4 ⇒ repaired=4 ≤ cut ⇒ defensive break — NO move anywhere, yet the boundary now lands directly BEHIND the owner:
    expect(plan2.adjustedForRound).toBe(false);
    expect(boundsOf(plan2)).toEqual([[0, 4], [4, 8], [8, 10]]);
    expect(plan2.chunks[1].carriedCallIds).toEqual(['reqY']); // CallId-Mapping: carried EXACTLY ONCE into the next chunk's prompt
  });

  test('determinism + hash mutation: identical spans → byte-identical plans; one content change → different hash, same bounds', () => {
    const base = Array.from({ length: 12 }, (_, i) => msg(i % 3 === 0 ? 'user' : 'assistant', lcgText(42, 8)));
    const p1 = planLoopChunks(base);
    const p2 = planLoopChunks(base.map((m) => ({ ...m }))); // fresh objects, identical content
    expect(p1).toEqual(p2); // pure + deterministic (no clock/randomness/I-O in the module)
    expect(p1.chunks.every((c: LoopChunk) => /^[a-f0-9]{64}$/.test(c.contentHash))).toBe(true);

    const mutated = base.map((m, i) => (i === 2 ? { ...m, content: lcgText(43, 8) } : m));
    const p3 = planLoopChunks(mutated);
    expect(boundsOf(p3)).toEqual(boundsOf(p1)); // bounds depend only on roles/ownership — unchanged here
    expect(p3.chunks[0].contentHash).not.toBe(p1.chunks[0].contentHash); // chunk 0 (indices 0..4) contains mutated index 2 → its key changes
  });

  test('chunkToPromptText: [ROLE] flattening parity, reasoning lines best-effort, carried markers FIRST', () => {
    const span = [
      msg('user', 'hello'),
      { role: 'assistant', content: 'thinking out loud', reasoning: 'because why not' },
      msg('user', 'world'),
    ];
    const plan = planLoopChunks(span);
    expect(plan.chunks.length).toBe(1); // n=3 < floor target → single chunk covering everything
    const text = chunkToPromptText(span, plan.chunks[0]);
    expect(text).toContain('[USER] hello');
    expect(text).toContain('REASONING: because why not\n[ASSISTANT] thinking out loud');
    expect(text.startsWith('CARRIED TOOL-REQUEST REFERENCES')).toBe(false);

    const carriedChunk: LoopChunk = { start: 0, end: 1, contentHash: 'ab'.repeat(32), carriedCallIds: ['reqP', 'reqQ'] };
    const textCarried = chunkToPromptText(span, carriedChunk);
    expect(textCarried.startsWith('CARRIED TOOL-REQUEST REFERENCES')).toBe(true);
    expect(textCarried).toContain('[CARRIED-REQUEST 1] id=reqP');
    expect(textCarried).toContain('[CARRIED-REQUEST 2] id=reqQ');
    // markers come BEFORE the section body:
    expect(textCarried.indexOf('CARRIED TOOL-REQUEST REFERENCES')).toBeLessThan(textCarried.indexOf('[USER] hello'));
  });

  test('empty span → empty plan; single message → one chunk, no repair', () => {
    expect(planLoopChunks([])).toEqual({ chunks: [], adjustedForRound: false });
    const single = planLoopChunks([msg('user', 'only')]);
    expect(boundsOf(single)).toEqual([[0, 1]]);
    expect(single.adjustedForRound).toBe(false);
  });
});

// ==================== compressMidLoop wiring pins (A4.4) ====================

/** DUCK-TYPED lmClient stub — the only surface ContextGuard touches is llm.model(id) → model.respond(...) → { result() }. */
interface LoopModelBehavior {
  /** 'ok' | 'userStopped' — applied to EVERY respond call regardless of prompt shape. */
  mode: 'ok' | 'userStopped';
  /** Count how many summarization calls the loop path made (each chunk without a cache hit = one call). */
  calls: Array<string>;
  /** P4b pin — model ids requested via llm.model(id), in arrival order; absent → nothing recorded (pre-P4b fixtures stay untouched). */
  requestedIds?: string[];
}

function makeStubClient(behavior: LoopModelBehavior) {
  return {
    llm: {
      // P4b pin: record which model id(s) were requested — proves the resolution chain (configured summaryModel vs fallback) end-to-end.
      model: async (id: string) => {
        if (behavior.requestedIds) behavior.requestedIds.push(id);
        return ({
        respond: (messages: Array<{ role?: string; content?: unknown }>) => {
          const prompt = String(messages[0]?.content ?? '');
          // Capture the FIRST flattened conversation line — unique per fixture message, so assertions can tell chunks apart.
          behavior.calls.push(prompt.match(/\[[A-Z]+\] ([^\n]+)/)?.[1] ?? '<no-line>');
          return {
            result: async () => (behavior.mode === 'ok'
              ? { content: `SUMMARY:${prompt.match(/\[[A-Z]+\] ([^\n]+)/)?.[1] ?? '?'}`, stats: { stopReason: 'stop' } }
              : { content: '', stats: { stopReason: 'userStopped' } }),
          };
        },
        });
      },
    },
  } as unknown as LMStudioClient;
}

/** 28-message fixture (two 8-blocks, repeated + partial) — comfortably past keepLast(10); span size stays deterministic under the pinned 200-token tail budget. */
// P4b pin: optional config overrides (e.g. summaryModel '') — spread LAST so a pin can retarget single fields; absent → byte-identical pre-P4b fixture.
function makeGuardFixture(behavior: LoopModelBehavior, configOverrides?: Partial<ContextGuardConfig>): { guard: ContextGuard; messages: Array<Record<string, unknown>> } {
  const block = [
    msg('user', 'alpha-q'),
    msg('assistant', 'alpha-a'),
    msg('assistant', 'alpha-r0'),
    msg('assistant', 'alpha-calls', [{ callId: 'req-alpha' }]),
    msg('assistant', 'alpha-result-1'),
    msg('assistant', 'alpha-result-2'),
    msg('user', 'bravo-q'),
    msg('assistant', 'bravo-a'),
  ];
  const blockB = [
    msg('user', 'charlie-q'),
    msg('assistant', 'charlie-a'),
    msg('assistant', 'charlie-r0'),
    msg('assistant', 'charlie-calls', [{ callId: 'req-charlie' }]),
    msg('assistant', 'charlie-result-1'),
    msg('assistant', 'charlie-result-2'),
    msg('user', 'delta-q'),
    msg('assistant', 'delta-a'),
  ];
  const messages = [...block, ...blockB, ...block.map((m) => ({ ...m })), ...blockB.slice(0, 4)]; // 8+8+8+4 = 28
  const guard = new ContextGuard({
    tokenLimit: 10_000,
    compressionPercent: 90,
    smartReading: false,
    summaryModel: 'stub-model',
    terminalFilterEnabled: false,
    terminalFilterLength: 4096,
    // Explicit small P3a tail budget (28.11 semantics): absent it defaults to max(16k, tokenLimit×25%) = 16k — which would keep the whole
    // ~700-token fixture in the tail and make BOTH paths no-op. 200 tokens keeps only the last few messages → non-empty span, deterministic.
    tailBudgetTokens: 200,
    ...configOverrides, // P4b pin — overrides land LAST (fixture defaults above stay canonical when absent)
  }, makeStubClient(behavior));
  return { guard, messages };
}

describe('compressMidLoop — A4.4 loop-mode wiring + deterministic degradation', () => {
  test('flag-off parity: compactionMode undefined → classic path only (zero stub-model calls from the loop module, same outcome shape as pre-A4)', async () => {
    const behavior: LoopModelBehavior = { mode: 'ok', calls: [] };
    const { guard, messages } = makeGuardFixture(behavior);
    // Below-threshold trusted count → compressHistory returns unchanged and NO summarization call happens at all.
    const outcome = await guard.compressMidLoop(messages as never[], { currentTokens: 100 });
    expect(outcome.compressed).toBe(false);
    expect(outcome.messages).toBe(messages); // same array identity — untouched by construction
    expect(behavior.calls.length).toBe(0);
  });

  test('loop mode with a healthy model: incremental path compresses, chunk prompts hit the model in order', async () => {
    const behavior: LoopModelBehavior = { mode: 'ok', calls: [] };
    const { guard, messages } = makeGuardFixture(behavior);
    const outcome = await guard.compressMidLoop(messages as never[], { compactionMode: 'loop', currentTokens: 9_500 }); // above the 90% × 10k threshold
    expect(outcome.compressed).toBe(true);
    expect(behavior.calls.length).toBeGreaterThan(0); // the loop path did summarize (no cache seeded yet)
    const first = outcome.messages[0] as { role?: string; content?: unknown };
    expect(first.role).toBe('system');
    expect(String(first.content)).toContain('incremental'); // A4 assembly marker — classic fallback would say 'older messages compressed' only on failure
  });

  test('loop mode with a failing model: DETERMINISTIC DEGRADATION to the classic single-pass path (still compresses, [A4] warn logged)', async () => {
    const behavior: LoopModelBehavior = { mode: 'userStopped', calls: [] };
    const { guard, messages } = makeGuardFixture(behavior);
    // Capture console.warn to prove the loud regime fired exactly once for the loop path.
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => { warnings.push(args.map(String).join(' ')); };
    try {
      const outcome = await guard.compressMidLoop(messages as never[], { compactionMode: 'loop', currentTokens: 9_500 });
      // Classic path runs the SAME failing model → its documented catch-fallback summary applies (still compresses, safe direction).
      expect(outcome.compressed).toBe(true);
      const first = outcome.messages[0] as { role?: string; content?: unknown };
      expect(first.role).toBe('system');
      // Index 0 is the classic chatWarningMessage BANNER — same shape on EVERY classic return path, so it proves 'the classic pipeline ran'.
      // The CLASSIC fallback LITERAL lives in index 1: compressHistory() returns [chatWarningMessage, indicator, ...tail] and the stub's
      // userStopped stopReason makes the classic prediction throw → the catch-fallback indicator carries
      // 'older messages compressed to save context…' (contextGuard.ts). The loop assembly's single system message would say
      // '(incremental — N chunks …)' instead — so this marker proves degradation landed in the classic path, not the loop assembly.
      expect(String(first.content)).toContain('CONTEXT WINDOW THRESHOLD REACHED');
      const indicator = outcome.messages[1] as { role?: string; content?: unknown };
      expect(indicator.role).toBe('system');
      expect(String(indicator.content)).toContain('older messages compressed');
    } finally {
      console.warn = origWarn;
    }
    expect(warnings.some((w) => w.includes('[A4]') && w.includes('DETERMINISTIC DEGRADATION'))).toBe(true); // loud regime fired for the loop path
  });

  test('loop mode with NO summary model configured: degrades to classic without any stub call (lmClient null)', async () => {
    const guard = new ContextGuard({
      tokenLimit: 10_000,
      compressionPercent: 90,
      smartReading: false,
      summaryModel: 'stub-model',
      terminalFilterEnabled: false,
      terminalFilterLength: 4096,
    }, null); // lmClient = null → both loop and classic summarization are unavailable
    const messages = Array.from({ length: 20 }, (_, i) => msg(i % 2 === 0 ? 'user' : 'assistant', lcgText(7, 4)));
    const outcome = await guard.compressMidLoop(messages as never[], { compactionMode: 'loop', currentTokens: 9_500 });
    // Classic path without a model returns the history unchanged (its documented no-model fallback) — safe direction.
    expect(outcome.compressed).toBe(false);
  });

  // ==================== A5 integration pins — the LRU chunk cache in the LIVE loop path ====================
  // compactionChunkCache.test.ts proves the STORE (isolated instances, tmp disk); these two pins prove the WIRING:
  // compressMidLoopIncremental() actually consults compactionChunkCache.get() before every model call and stores via put()
  // afterwards. They drive the process-wide SINGLETON on purpose — the module under test imports exactly that instance.

  test('A5-1 — two passes over the SAME span: pass 2 serves EVERY chunk from the LRU disk cache (zero model calls, byte-identical assembly)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-a4chunkwire-'));
    expect(setWorkingDir(tmp)).toBe(true); // disk entries land under tmp — repo state is never touched
    try {
      // A B1/B2/B3 boundary hook normally mints the identity; none of them runs in this file, so adopt one explicitly.
      compactionChunkCacheForTests.setIdentityForTests('a5-wiring-pin');

      const b1: LoopModelBehavior = { mode: 'ok', calls: [] };
      const first = makeGuardFixture(b1);
      const run1 = await first.guard.compressMidLoop(first.messages as never[], { compactionMode: 'loop', currentTokens: 9_500 });
      expect(run1.compressed).toBe(true);
      expect(b1.calls.length).toBeGreaterThan(0); // pass 1 — no cache yet, every chunk hit the model

      const chunksDir = path.join(tmp, '.ai_toolbox', 'compaction', 'chunks', 'a5-wiring-pin');
      const onDisk = fs.existsSync(chunksDir) ? fs.readdirSync(chunksDir).filter((f: string) => f.endsWith('.chunk.json')) : [];
      expect(onDisk.length).toBe(b1.calls.length); // put() ran once per summarized chunk — the store half of the wiring

      // Pass 2 — FRESH stub (empty call log), byte-identical fixture content → every chunk's deterministic contentHash is already cached.
      const b2: LoopModelBehavior = { mode: 'ok', calls: [] };
      const second = makeGuardFixture(b2);
      const run2 = await second.guard.compressMidLoop(second.messages as never[], { compactionMode: 'loop', currentTokens: 9_500 });
      expect(run2.compressed).toBe(true);
      expect(b2.calls.length).toBe(0); // A5 hit — the model was NEVER asked again (pre Round-3 this was impossible: un-awaited get() ⇒ permanent miss)
      const projection = (arr: unknown[]): string => JSON.stringify((arr as Array<Record<string, unknown>>).map((m) => ({ role: m.role, content: String(m.content ?? '') })));
      expect(projection(run2.messages)).toBe(projection(run1.messages)); // assembly served from cached summaries is byte-identical to pass 1
    } finally {
      resetWorkingDir(); // established convention — never leak CWD state between tests (the singleton keeps 'a5-wiring-pin', but this test is last in the file)
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('A5-2 — flag OFF with a warm cache: classic path only, zero loop model calls (cache exists but is never consulted)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-a4chunkwire-off-'));
    expect(setWorkingDir(tmp)).toBe(true);
    try {
      compactionChunkCacheForTests.setIdentityForTests('a5-wiring-pin'); // same warm identity as A5-1 — the cache IS populated at this point

      const b: LoopModelBehavior = { mode: 'ok', calls: [] };
      const { guard, messages } = makeGuardFixture(b);
      // Above threshold but compactionMode UNSET (flag-off): the loop dispatch must not enter at all.
      const outcome = await guard.compressMidLoop(messages as never[], { currentTokens: 9_500 });
      expect(outcome.compressed).toBe(true); // classic single-pass still compresses…
      expect(b.calls.length).toBe(1); // …with exactly ONE model call — the loop path (and thus every A5 cache read) was skipped by construction
      const firstMsg = outcome.messages[0] as { role?: string; content?: unknown };
      expect(String(firstMsg.content)).not.toContain('incremental'); // no A4 assembly marker — classic pipeline owned this pass
    } finally {
      resetWorkingDir();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  // ==================== P4b pins — summarizer resolution chain (summaryModel → active chat model fallback) ====================
  // Before P4b the loop path HARD-REQUIRED config.summaryModel: with none configured it returned null immediately and the classic
  // single-pass path carried the pass (its own fallback summary — zero model calls). P4b resolves exactly like TIER-2/M3 do at the
  // boundary (toolsProvider tier2FallbackId/m3FallbackId ← TokenStatsManager.getActiveChatModelId()): configured first, then the
  // caller-supplied active chat model. These pins prove both halves: the chain RESOLVES through the fallback end-to-end, and the
  // DEFAULT (no summaryModel, flag off) stays byte-identical to v1.9.x even with a fallback id present in opts — which matters because
  // the P4b wrapper now passes one on EVERY mid-loop call.

  test('P4b-A — summaryModel empty + fallbackModelId: loop path RESOLVES via the active chat model and summarizes with IT', async () => {
    // FRESH working dir + FRESH identity on purpose: A5-1/A5-2 (above) left the process-wide singleton WARM for this exact fixture
    // content — a warm cache would serve every chunk from disk and zero model calls would make the requestedIds assertion blind.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'atb-p4bchain-'));
    expect(setWorkingDir(tmp)).toBe(true); // disk entries land under tmp — repo state never touched
    try {
      compactionChunkCacheForTests.setIdentityForTests('p4b-chain-pin'); // cold cache → the summarizer must actually run (misses)
      const behavior: LoopModelBehavior = { mode: 'ok', calls: [], requestedIds: [] };
      // No configured summary model (the owner default) — pre-P4b this degraded to classic immediately (zero stub calls).
      const { guard, messages } = makeGuardFixture(behavior, { summaryModel: '' });
      const outcome = await guard.compressMidLoop(messages as never[], { compactionMode: 'loop', currentTokens: 9_500, fallbackModelId: 'active-chat-fallback' });
    expect(outcome.compressed).toBe(true);
    expect(behavior.calls.length).toBeGreaterThan(0); // the loop path SUMMARIZED — resolution did not bail (pre-P4b: 0 calls → classic fallback)
    const first = outcome.messages[0] as { role?: string; content?: unknown };
    expect(first.role).toBe('system');
    expect(String(first.content)).toContain('incremental'); // A4 assembly marker — the loop path owned this pass, not the classic fallback summary
    expect(behavior.requestedIds?.length ?? 0).toBeGreaterThan(0);
      expect((behavior.requestedIds ?? []).every((id) => id === 'active-chat-fallback')).toBe(true); // EVERY model load used the RESOLVED fallback id — chain proven end-to-end
    } finally {
      resetWorkingDir(); // established convention — never leak CWD state between tests (the singleton keeps 'p4b-chain-pin'; P4b-B does not consult the cache)
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('P4b-B — flag OFF (default) + summaryModel empty: classic v1.9.x fallback path only, even with a fallback id in opts', async () => {
    const behavior: LoopModelBehavior = { mode: 'ok', calls: [], requestedIds: [] };
    const { guard, messages } = makeGuardFixture(behavior, { summaryModel: '' });
    // Above threshold but compactionMode UNSET — the v1.9.x default shape; fallbackModelId present because the P4b wrapper unconditionally passes it now.
    const outcome = await guard.compressMidLoop(messages as never[], { currentTokens: 9_500, fallbackModelId: 'active-chat-fallback' });
    expect(outcome.compressed).toBe(true); // classic single-pass still compresses…
    expect(behavior.calls.length).toBe(0); // …with ZERO model calls — the loop path never entered and neither summarizer was loaded
    expect((behavior.requestedIds ?? []).length).toBe(0); // no llm.model() at all — fallback id in opts is inert outside compactionMode === 'loop' + mid-loop Arc-C
    const first = outcome.messages[0] as { role?: string; content?: unknown };
    expect(String(first.content)).not.toContain('incremental'); // classic pipeline owned this pass — v1.9.x default output shape preserved byte-for-byte
  });
});
