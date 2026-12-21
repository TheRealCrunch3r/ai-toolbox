---
name: planning
description: Break ambiguous goals into a verified, ordered task list with acceptance criteria before writing any code.
---

# Planning

1. **Restate the goal in one sentence.** If you cannot, the request is ambiguous — ask before planning, not after building the wrong thing.
2. **Inventory the facts.** Read the relevant code/docs first. A plan built on assumptions about the codebase is a guess, not a plan.
3. **Decompose into tasks.** Each task: one concrete outcome, independently verifiable, ordered by dependency. 3–8 tasks is the sweet spot; more means the goal is too big — propose a split.
4. **Define done per task.** What check proves it: a test, a build, a visible behavior. "Done" without a check is a hope.
5. **Identify risks and unknowns early.** Mark the tasks that depend on unverified assumptions and schedule them first — fail fast where it is cheap.
6. **Scope discipline.** Note explicitly what is OUT of scope. Resist bundling "while we're here" improvements into the plan.
7. **Update as you go.** Mark tasks in progress/done honestly. When reality diverges from the plan, revise the plan in writing instead of silently drifting.