# Fix Summary — Token-Limit Warning False Urgency

Date: 2026-12-24
Companion docs: `ANALYSIS_token_limit_warning_false_urgency.md` (findings 1–6), `BUG-report-token-limit-warning-false-urgency.md` (repro + suggested fixes)

## The problem

A fresh session's very first turn got an injected `⚠️ SESSION WARNING: You have reached 77% of your token limit…` checkpoint banner — even though there was no conversation to save yet (occupancy was almost entirely fixed structural overhead). After the user declined, the next turn stacked a second warning on an unchanged context.

## What was fixed (2 of 6 proposed fixes)

### Fix 2 — stop re-asking after a decline (`src/autoTracker.ts`)

Added an "ask watermark" (`_askedAtEffectiveTokens`). After a `NO` decline, the next turn at the *same* usage is suppressed — it only re-asks once usage grows past a hysteresis floor of `max(4096 tokens, 5% of the context window)`, mirroring the existing mid-loop guard. The watermark is cleared on every path that starts a fresh cycle (usage drop, `resetCounter()`, `resetTokenThreshold()`, compression), so it can never block a legitimate new ask — but it deliberately survives the "unanswered confirmation" path (RC-1) so an open question keeps its cycle.

### Fix 3 — skip the checkpoint on a fresh session's opening turn (`src/promptPreprocessor.ts`)

The Step 0.5b checkpoint gate now counts user-role messages and skips `checkAndGeneratePrompt()` until the session is past its opening turn (`≥ CHECKPOINT_MIN_USER_MESSAGES = 2`). Turn 1 is silent; turn 2 onward behaves as before. `safeMessages` is derived after `history.append(userMessage)`, so the current turn counts. Genuine overflow is still caught by the mid-loop guard and compression, so suppressing the soft nudge on turn 1 is low-risk.

### Tests

- `tests/autoTracker.test.ts` — 8 regression cases: same-usage suppression after decline, growth-past-floor re-ask, sub-floor suppression, `YES` unaffected, below-threshold re-arm, and re-arm via `resetCounter()` / `resetTokenThreshold()` / `onContextCompressed()`.
- `tests/promptPreprocessor.test.ts` — 2 regression cases: opening turn not consulted, turn 2 consulted once.

## What was deliberately not changed

- **Fix 1 (reset on new chat):** the SDK exposes no chat-start lifecycle hook and no session/chat id to the preprocessor, so there is no safe place to wire it. Fix 3 removes the visible symptom instead.
- **Fixes 4 & 5 (warning wording):** those strings are byte-pinned across 5 locale bundles plus `tests/ulv2BytePin.test.ts` — owner decisions, not safe to change unilaterally.
- **Fix 6 (de-conflict gates):** optional and touches project auto-detection; left out to keep the change scoped.

Nothing was attributed to ctx-zipper; it appears only as evidence.

## Verification

- Typecheck (`tsc --noEmit`): clean.
- Full suite: **1855 passed, 2 failed** — the 2 failures are pre-existing `tests/skillsStarterSeed.test.ts` count pins (hardcode 16, repo bundles 18), untouched by this work. Baseline was 1845 passed; the 10 new tests landed with zero regressions.
- Build (`tsup`): CJS + ESM + type declarations all green.

## Code review outcome

No defects found. The watermark invariant holds (set only in `checkAndGeneratePrompt`, cleared on every fresh-cycle path), there is no cross-path interference with `checkTokenThreshold`, and the `YES` reply path (CONFIRMED-silent) is checked before the suppression logic. Two informational notes only:

1. If the user neither replies YES nor NO, the *same* pending warning is still re-injected each turn via the "return existing pending" path — pre-existing keep-confirmation-alive behavior, re-injecting the identical warning rather than stacking a new one.
2. The watermark is set slightly before the warning text is assigned, but that block is synchronous pure-string templating with no `await`, so there is no real window where the watermark exists without a warning.