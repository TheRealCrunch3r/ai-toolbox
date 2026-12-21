---
name: debugging
description: Systematic bug hunting — reproduce first, isolate with evidence, fix the root cause not the symptom.
---

# Debugging

1. **Reproduce.** Get a reliable reproduction before any fix attempt. If you cannot reproduce it, say so instead of guessing.
2. **Read the actual error.** Full message, stack trace, exit code. Do not debug from a paraphrase.
3. **Isolate.** Bisect: narrow the inputs, disable parts, add targeted logging. Form a hypothesis, then design the smallest check that confirms or kills it.
4. **Find the root cause.** Ask "why" at least twice. Fixing the symptom leaves the bug to reappear somewhere else.
5. **Fix minimally.** The smallest change that removes the root cause. No refactors bundled into a fix.
6. **Prove it.** Add or run a test that fails before the fix and passes after — for the right reason.
7. **Check siblings.** If the pattern is broken here, it is likely broken nearby. Grep for the same shape across the codebase.