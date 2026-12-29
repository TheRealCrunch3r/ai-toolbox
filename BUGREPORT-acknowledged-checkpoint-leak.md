# BUGREPORT — Checkpoint notice leaks into chat as model prose ("Acknowledged — …")

- **Date:** 29.12.2026
- **Reported by:** owner, live session with ctx-zipper companion plugin installed
- **Component:** promptPreprocessor / AutoTracker pre-compression notice (F1 notice, PART B-2, Arc-C)
- **Severity:** Medium — prompt-injection-style leakage into user-visible chat; no data loss
- **Status:** root cause hypothesis identified, exact injected template body NOT yet verified (see Evidence gaps)

## Symptom

After a compaction event, the following sentence appeared as a normal assistant chat reply:

> "Acknowledged — the auto checkpoint ran before compression; nothing needed from you there."

This is not model improvisation: it is the model complying, out loud, with an
acknowledgment-demanding instruction injected near the compression event.

## Mechanism (hypothesis)

1. When ctx-zipper is installed, ai-toolbox applies the **CTX-ZIPPER DEFER** directive
   (`src/promptPreprocessor.ts` ~L1133): PART B's wire-affecting compression stages are
   skipped, but the session-memory half STAYS — pre-compression checkpoint, F1 notice,
   PART B-2 prompt settlement, Arc-C forced structured save.
2. The checkpoint machinery surfaces an acknowledgment-style notice to the model.
   Locale files define `checkpointWarningHeader: 'TOKEN LIMIT WARNING — ACKNOWLEDGE
   BEFORE RESPONDING:'` (observed in `publish/ai-toolbox/src/locales/es.ts:256`,
   `zh-CN.ts:255`, `zh-TW.ts:255`; src locales presumed identical — unverified).
3. The model satisfies the "ACKNOWLEDGE" demand by replying in the visible chat stream
   instead of silently acknowledging internally.
4. Timing fits: `docs/history/CHANGELOG.md:6` (recent) — "Fixed the checkpoint warning
   that was generated but never surfaced in chat" — a recent change made this warning
   surface, matching the owner's "spills into chat after a few compactions" observation.

## Evidence gaps (must close before fixing)

- The exact F1-notice / PART B-2 injected template body in `src/` was NOT read
  (audit subagent was sandbox-blocked; only publish-mirror greps + src line references exist).
- Whether the notice is injected as a chat-visible message vs a system-role instruction
  on the live wire is unconfirmed.
- Whether the notice fires even when ctx-zipper performs the actual compression
  (i.e., the notice describes an event ai-toolbox did not itself carry out) is unconfirmed.

## Proposed fix direction

- Reword the notice to explicitly forbid any chat-visible response
  (e.g., "Informational only. Do not acknowledge, confirm, or mention this in your reply.").
- Or move the notice out of the model-visible channel entirely (side-channel/footer only).
- Add a regression test pinning the no-response instruction in the template.
- Verify against the ctx-zipper-installed configuration (defer path), not just standalone.

## Related (ctx-zipper side, tracked separately)

The same live session showed: compaction running twice, thinking-bubble text spilling
into chat, and boost-mode slowdown — all attributed to ctx-zipper (no re-entrancy guard;
summary "verbatim Evidence" quoting deliberation; drain/mutex lock-lifetime regression in
be0cf01). Those are tracked in the ctx-zipper repo, not here.