/**
 * skillUsageTracker — per-turn dedup for the "skill used" in-chat indicator (owner GO, 21.12).
 *
 * Strata-style feature: when the model loads a skill (load_skill) the user should SEE in chat that
 * a skill was applied. The plugin's in-chat channel is model-mediated (same pattern as UPDATE-ANNOUNCE
 * in promptPreprocessor): the first load_skill result of a turn carries a short `skillUsedNotice`
 * instructing the model to add one line ("🧩 Skill used: <name>") to its reply. This module keeps the
 * dedup promise: one notice PER SKILL PER TURN — repeat loads of the same skill within a turn return
 * no notice. The turn boundary is promptPreprocessor.preprocessInner(), which calls
 * resetSkillUsageForTurn() once per turn next to resetMidLoopDelta(); tool calls always happen after
 * preprocess, so module state here is exactly "skills loaded since this turn started".
 *
 * Fail-safe: pure in-memory Set, no I/O, no host calls — it can never throw into a tool result.
 */

/** Slugs recorded as used since the current turn started. Module state, cleared once per turn. */
const usedThisTurn = new Set<string>();

/**
 * Record that the model used the skill `<name>` this turn.
 * @returns true when this is the FIRST use of that skill this turn (caller should emit the notice);
 *          false for repeat uses within the same turn (silent dedup).
 */
export function recordSkillUse(name: string): boolean {
  if (usedThisTurn.has(name)) return false;
  usedThisTurn.add(name);
  return true;
}

/** Snapshot of the slugs used so far this turn, in insertion order (test/diagnostic surface). */
export function getSkillsUsedThisTurn(): string[] {
  return [...usedThisTurn];
}

/** Turn boundary — called once per turn by promptPreprocessor.preprocessInner(). */
export function resetSkillUsageForTurn(): void {
  usedThisTurn.clear();
}