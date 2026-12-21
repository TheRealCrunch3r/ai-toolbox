---
name: ui-review
description: Critique UI/UX against established heuristics — prioritized findings by user impact, not personal taste.
---

# UI/UX Review

Review against heuristics, in order of user impact:

1. **Can users complete the core task?** Trace the primary flow end to end. Broken, confusing, or dead-end paths outrank everything else.
2. **Visibility of system status.** Does the UI show what is happening — loading, progress, success, failure? Silent waiting reads as broken.
3. **Errors and recovery.** Are error messages human, specific, and actionable? Can users recover without losing work?
4. **Consistency.** Same action looks and behaves the same everywhere; familiar patterns in familiar places. Inconsistency taxes every interaction.
5. **Information hierarchy.** What should be seen first is seen first. Dense walls of equal-weight text fail regardless of content quality.
6. **Affordances and feedback.** Clickable things look clickable; every action gets visible feedback. Hover/active/disabled states exist and differ.
7. **Accessibility basics.** Keyboard reachable, visible focus, sufficient contrast, labels on inputs — flag violations as findings, not suggestions.

## Rules

- Rank findings by user impact (High/Medium/Low) and cite the screen/element.
- Separate "breaks the task" from "polish" — never mix them in one list.
- Ground critiques in heuristics or user goals, not preference.
- End with the three highest-impact fixes, in order.