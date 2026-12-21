---
name: api-design
description: Design APIs as stable contracts — resources, semantics, versioning, error shapes, backward compatibility.
---

# API Design

1. **Contract first.** Define resources, operations, inputs, outputs, and error shapes before writing implementation. The contract is the product.
2. **Model resources, not verbs.** URLs/endpoints name things (`/skills`, `/skills/{name}`); the method carries the action. Avoid RPC-style sprawl unless the domain truly is an action.
3. **Consistent error semantics.** One error envelope everywhere: machine-readable code, human message, and enough context to act. Never leak stack traces or internals.
4. **Idempotency and partial failure.** Make retries safe where possible (PUT-like operations, dedupe keys). Document what happens on timeout — did it apply or not?
5. **Versioning plan from day one.** Decide how breaking changes ship: versioned paths/headers, additive-only within a version, deprecation windows with notice.
6. **Backward compatibility checklist.** Adding optional fields: safe. Renaming/removing fields, changing types, tightening validation: breaking — treat as a new version.
7. **Document with examples.** Every endpoint gets a request and response example, including the error case. Untested examples are lies; run them.