---
name: testing
description: Write meaningful tests — deterministic, order-independent, covering edges and failure paths, not implementation details.
---

# Testing

1. **Test behavior, not implementation.** Assert observable outcomes. Call-count and internal-state assertions make tests brittle.
2. **One concept per test.** Name the test after the behavior: "refuses to delete without confirm=true".
3. **Self-contained fixtures.** Never rely on state leaked from another test. Reset shared directories/files in `beforeEach` and seed what the test needs inside the test.
4. **Cover the edges.** Empty input, missing file, invalid names/slugs, boundary lengths, duplicates and conflicts, case sensitivity.
5. **Failure paths matter.** Every error branch a user can hit gets a test asserting the exact error envelope/message contract.
6. **Deterministic.** No clock, timezone, network, or random-ordering dependence. No coupling between suites.
7. **Red first when possible.** Watch the test fail for the right reason before the fix, then confirm green.