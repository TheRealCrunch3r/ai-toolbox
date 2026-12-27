---
name: deep-code-audit
description: Deep audit for architecture, logic, security flaws, race conditions, subtle bugs, missing edge cases, lock mechanisms, and timeout handling.
---

# Deep Code Audit

Audit code systematically against these criteria, citing the exact file, function/line, and execution path:

1. **Architecture & boundaries.** Check layer separation, circular dependencies, hidden state coupling, and violated invariants. Flag modules doing too much or bypassing validation/safety boundaries.
2. **Concurrency & race conditions.** Trace shared mutable state across async boundaries (`await` gaps, event loops, worker threads, file I/O). Verify lock acquisition/release order, deadlocks, lost writes, and non-atomic read-modify-write sequences.
3. **Timeout & resource lifecycle.** Ensure every external call, child process, stream, worker, and lock has an explicit timeout, `AbortSignal`, and cleanup path (`try/finally`). Flag leaked timers, dangling listeners, unbounded buffers, and OOM vectors.
4. **Logic & subtle bugs.** Trace off-by-one errors, type coercion traps, stale closures, silent fallbacks, wrong operator precedence, and state-machine transitions that leave objects half-initialized on partial failure.
5. **Edge cases & boundary inputs.** Test empty inputs, `null`/`undefined`, `0`/`NaN`, huge payloads, malformed encodings (UTF-16 surrogates, CRLF/LF, BOM), symlink/path traversal, and duplicate/out-of-order events.
6. **Security vulnerabilities.** Audit untrusted input paths for injection (command, SQL, regex/ReDoS, prototype pollution), SSRF (including redirect re-validation), path containment bypasses, and secret/token leakage in logs or errors.
7. **Error handling & rollback.** Verify errors are neither swallowed silently nor leaked with sensitive state. Confirm partial mutations roll back cleanly on failure.

## Rules

- Report every finding with the exact `file:line` (or symbol), the violated criterion, a concrete failure/exploit scenario, and a minimal fix.
- Classify severity strictly: **High** (data loss, security bypass, deadlock, crash/OOM), **Medium** (race condition under load, silent state drift, missing timeout), **Low** (defensive gap, unclear invariant).
- Trace the real control flow across callers and callees — do not guess or flag purely stylistic preferences.
