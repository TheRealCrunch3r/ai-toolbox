---
name: documentation
description: Write docs that stay true — document behavior and contracts, keep counts and examples in sync, verify every claim.
---

# Documentation

1. **Document contracts, not implementation.** Describe what code does for its caller: inputs, outputs, error shapes, side effects. Internal mechanics go stale fast.
2. **Every claim must be true now.** Counts, versions, lists of tools/options, and examples are checked against the actual code before writing — never copied from memory or an older doc.
3. **Keep companions in sync.** When you change behavior, update every surface that describes it: README, reference docs, changelog, tool descriptions, help strings. Grep for the old value.
4. **Examples must run.** Any code snippet in docs should be copy-pasteable and correct. If you cannot test it, mark it clearly or drop it.
5. **Write for the next reader.** Short sentences, active voice, one idea per paragraph. Lead with the point; details after.
6. **Changelog discipline.** Facts, not process narrative. Dates, what changed, what was verified — nothing else.
7. **Delete rot.** Outdated sections get removed, not commented out. A stale doc is worse than no doc because it is trusted.