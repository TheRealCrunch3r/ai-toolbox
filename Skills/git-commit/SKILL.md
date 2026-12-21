---
name: git-commit
description: Clean, honest git history — small focused commits, conventional messages, never commit what you did not verify.
---

# Git Commit Hygiene

1. **One commit, one concern.** Each commit does one logical thing. If the message needs "and", split the commit.
2. **Never commit broken states.** The tree should build and tests should pass at every commit, not just the final one.
3. **Conventional messages.** `type(scope): summary` — types: feat, fix, refactor, test, docs, chore. Summary in imperative mood, ≤72 chars.
4. **Explain why, not what.** The diff shows what changed; the message body should say why and what trade-offs were made.
5. **Stage intentionally.** Review `git diff --staged` before committing. Never `git add -A` blindly — check for stray files, secrets, scratch tests, lockfile churn.
6. **No drive-by changes.** Unrelated fixes found mid-task go in their own commit or a follow-up, never smuggled into the current one.
7. **Honest history.** Never claim in a message or commit that work was done, tested, or verified when it was not. If something was skipped, say so.