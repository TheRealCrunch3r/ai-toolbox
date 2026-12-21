---
name: security-review
description: Audit code for security holes — injection, traversal, unvalidated input, secret leakage — with proof, not speculation.
---

# Security Review

Audit in this order, citing the exact code for every finding:

1. **Input validation.** Every external input (user text, file paths, URLs, env, IPC) is validated at the boundary: type, length, format, allowlist over denylist.
2. **Injection.** SQL/command/template/string-built code. Parameterize queries, avoid shell string building, escape template output.
3. **Path handling.** Traversal (`../`, absolute paths, symlinks) and confinement: resolved paths must stay inside the intended root before any read/write/delete.
4. **Network.** SSRF: re-validate redirects per hop; blocklist plus allowlist thinking; no fetching of user-supplied URLs into privileged contexts.
5. **Secrets.** No keys/tokens/passwords in code, logs, error messages, or docs. Check git history for committed secrets.
6. **Destructive operations.** Deletes and overwrites are scoped narrowly (single file, not recursive folder wipes) and gated behind explicit confirmation where user data is at stake.
7. **Permissions and execution.** Anything that spawns processes, writes outside the workspace, or elevates needs an explicit reason and a guard.

## Rules

- Reproduce or trace the exploit path in code — no "could theoretically" findings without evidence.
- Rate severity by real impact: data loss/leak > privilege > annoyance.
- Give the concrete fix, not just the problem.