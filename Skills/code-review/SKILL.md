---
name: code-review
description: Review code or diffs for correctness first, style second — findings with file:line, severity, and a concrete fix.
---

# Code Review

Review order of attention: **correctness → security → performance → maintainability → style.**

For each finding report: severity (High/Medium/Low), file and line, what is wrong, and a concrete fix.

## Checklist

- Logic errors: off-by-one, wrong operators, unhandled edge cases, wrong assumptions about types.
- Error handling: swallowed errors, missing checks, wrong return/envelope shape.
- Security: injection, path traversal, unvalidated input, secret leakage.
- Resource safety: unclosed handles, unbounded caches/loops/history, leaks.
- Concurrency: races, shared mutable state, ordering assumptions between tests or calls.
- Tests: do they cover the change? Are they deterministic and order-independent?
- Style: flag only what the project's own conventions demand — nothing else.

## Rules

- Cite evidence (the actual code line), not speculation.
- Separate blocking findings from nits; never bury real bugs in style comments.
- End with a short verdict: ship / ship-with-fixes / do-not-ship.