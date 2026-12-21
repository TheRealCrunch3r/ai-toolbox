---
name: error-handling
description: Design error handling — fail fast, fail loud, fail recoverably — with consistent envelopes and no swallowed errors.
---

# Error Handling

1. **Fail fast at the boundary.** Validate inputs where they enter the system and reject bad data immediately with a clear message. Garbage that travels far does more damage.
2. **Never swallow errors.** Empty catch blocks, ignored return values, and `console.log`-only handling are bugs. Either handle, propagate, or log with enough context to diagnose — choose one, deliberately.
3. **One error shape.** All errors leave a layer in the same envelope: code/machine-readable identifier, human message, optional details. Callers should never parse message strings.
4. **Messages are for actors, not authors.** Human-facing messages say what happened and what to do next. Logs say what happened, with IDs, inputs, and stack. Neither mixes the other's job.
5. **Distinguish expected from unexpected.** Expected failures (validation, not-found, conflict) are normal control flow with clean responses. Unexpected ones are bugs: log loudly, alert if the contract allows, never present as normal.
6. **Clean up on every path.** Files, handles, locks, and temporary state are released on success AND failure — finally/dispose/try-with-resources, not happy-path-only cleanup.
7. **Test the failure paths.** Every error branch a user can trigger gets a test asserting the exact envelope. An untested error path is an untested feature.