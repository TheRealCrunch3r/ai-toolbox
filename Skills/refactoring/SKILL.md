---
name: refactoring
description: Improve code structure without changing behavior — green tests before and after, one small step at a time.
---

# Refactoring

1. **Behavior is frozen.** A refactor changes structure, never observable behavior. If behavior must change, that is a feature — split it into its own task.
2. **Tests first.** Ensure a green test suite (or write characterization tests around the old behavior) before touching anything. Refactoring on red is flying blind.
3. **Small steps.** One transformation at a time — extract function, rename, move — re-running checks after each. Never bundle many risky moves into one edit.
4. **Stay runnable.** Every intermediate step should still compile and pass checks. If a step breaks them, revert that step and try a smaller one.
5. **Name things well.** Renames count as refactoring. Pick names that match the domain, not the implementation.
6. **Stop at the goal.** Refactor toward the stated smell (duplication, complexity, coupling). Do not gold-plate beyond it.
7. **Verify equivalence.** Same tests, same results, before and after. Report what changed structurally in a few bullets.