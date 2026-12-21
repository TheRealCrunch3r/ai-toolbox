---
name: architecture
description: Design system structure — requirements first, options with trade-offs, then one recommended design with module boundaries.
---

# Architecture

1. **Requirements before diagrams.** List functional needs, scale targets, and constraints (team, stack, deadline) explicitly. An architecture without constraints is a daydream.
2. **Identify the real drivers.** What actually decides this: throughput? team size? operational simplicity? Data flow and failure modes usually dominate; framework choice usually does not.
3. **Present options, not one answer.** Two or three viable designs with honest pros/cons and what would make each wrong. Then recommend one and say why.
4. **Define module boundaries.** Who owns which data, what crosses each boundary, and what happens when a boundary component fails. Loose coupling means changes stay local.
5. **Design for failure.** Timeouts, retries, partial writes, duplicate messages, and degraded modes. State the behavior for each, not "handle errors".
6. **Keep it reversible.** Prefer designs where a wrong bet can be undone (feature flags, adapters, thin seams) over ones requiring a rewrite.
7. **Write the rollout plan.** Migration steps, compatibility windows, and the point of no return. An architecture without a rollout path is half an idea.