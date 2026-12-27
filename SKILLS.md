# Skills — User Guide

Skills are reusable instruction packs you (or the agent) save once and reuse across every project.
Each skill is a plain Markdown file with optional frontmatter — no code, no build step.

---

## What is a skill?

A skill is a folder containing a single `SKILL.md` file with standing instructions the agent
should follow for a class of tasks — e.g. how you want code reviews done, how commit messages
should look, or how to debug flaky tests.

- The **folder name** is the skill's canonical name (the *slug*).
- The `SKILL.md` file holds an optional YAML-ish frontmatter (`name`, `description`) plus the
  instruction body in Markdown.
- Skills are **global**: they persist across projects and survive plugin reinstalls (they live in
  the plugin's data directory, not in any project).

## Where do skills live?

```
<dataDir>\skills\<name>\SKILL.md
```

`<dataDir>` is resolved in this order (first match wins):

| Priority | Source | Path |
|---|---|---|
| 1 | `AI_TOOLBOX_DATA_DIR` environment variable | whatever you set |
| 2 | Default (normal use) | `%USERPROFILE%\.lmstudio\extensions\data\crunch3r\ai-toolbox` |

So on a default Windows install, your skills are here:

```
C:\Users\<you>\.lmstudio\extensions\data\crunch3r\ai-toolbox\skills\
```

One subfolder per skill, e.g.:

```
skills\
├── coder\
│   └── SKILL.md
├── code-review\
│   └── SKILL.md
└── git-commit\
    └── SKILL.md
```

## The SKILL.md format

```markdown
---
name: code-review
description: Review code or diffs for correctness first, style second.
---

# Code Review

1. Correctness before style.
2. Report findings with file:line and severity.
3. End with a ship / ship-with-fixes / do-not-ship verdict.
```

Rules:

- **Slug (folder name) is canonical.** It must match `^[a-z0-9][a-z0-9_-]{0,63}$` — lowercase
  letters, digits, hyphens, underscores; must start with a letter or digit; max 64 characters.
- Frontmatter `name` and `description` are **optional and informational** — the folder name is
  what `load_skill` uses. A missing or unclosed frontmatter block is handled gracefully (no
  metadata, body still works).
- The `description` should be **one line**: it is what you (and the model) see in the catalog.
- Everything after the closing `---` is the instruction body the model follows.

## How skills reach the model

1. When the **Skills toggle** is ON (default) and at least one skill exists, a compact catalog
   (name + one-line description per skill) is injected into the system prompt each turn.
2. When a task matches, the model pulls the full instructions on demand via `load_skill`
   (progressive disclosure — prompt overhead stays near zero when no skill matches).
3. With the toggle OFF or no skills saved, zero bytes are added. Skills can never break a turn:
   any catalog error is warn-and-skip.
4. **Skill-used indicator:** the first time the model loads a skill in a turn, it adds one short
   line to its reply — `🧩 Skill used: <name>` — so you can see skills in action. Re-loading the
   same skill in the same turn stays silent; when several skills are used in one turn, they are
   listed comma-separated on that single line.

## Three ways to create a skill

### 1. Let the agent do it (`manage_skills` tool)

Ask in chat, e.g.:

```
Create a skill called "weekly-report" that formats weekly status reports.
```

The agent calls `manage_skills` (create / update / delete). Delete is confirm-gated
(`confirm=true` required). Updating merges the fields you provide into the existing file.

### 2. Copy files in manually

Copy a `<name>\SKILL.md` folder into the `skills\` directory above. Done — `list_skills`
picks it up on the next turn. Extra files next to `SKILL.md` are preserved; deleting a skill
through the tool removes only `SKILL.md` (and the folder if it becomes empty).

### 3. Use the bundled starter library

This repository ships a ready-made library under [`Skills/`](Skills/):

| Skill | What it does |
|---|---|
| `coder` | Plan-first coding workflow: read before edit, small changes, verify before done |
| `code-review` | Correctness-first review with severity, file:line findings, ship verdict |
| `debugging` | Reproduce → isolate → root cause → minimal fix → prove with a test |
| `refactoring` | Behavior frozen, green tests first, one small step at a time |
| `testing` | Deterministic, order-independent tests covering edges and failure paths |
| `git-commit` | One concern per commit, conventional messages, honest history |
| `documentation` | Document contracts, verify every claim, keep docs in sync |
| `security-review` | Injection, traversal, secrets, destructive-op scoping — with proof |
| `planning` | Decompose ambiguous goals into verifiable, ordered tasks |
| `performance` | Measure first, fix the real hotspot, prove before/after numbers |
| `api-design` | Contracts first, consistent errors, versioning and compatibility |
| `architecture` | Requirements first, options with trade-offs, module boundaries |
| `database` | EXPLAIN before optimizing, indexes, N+1, keyset pagination, safe migrations |
| `ui-review` | Heuristic-based UI critique ranked by user impact |
| `error-handling` | Fail fast/loud/recoverably, one error shape, tested failure paths |
| `accessibility` | Keyboard access, focus, WCAG contrast, semantics over ARIA |
| `file-encoding` | EOL/encoding safety: check CRLF/LF/BOM before editing, verify invariants after |
| `release` | ai_toolbox version-bump workflow: 5-file bump, stamp sweep, focused commits, owner gates |
| `deep-code-audit` | Deep audit: architecture, races, timeouts, subtle bugs, edge cases, security |

These are auto-seeded on first use: the first `list_skills` (or prompt-preprocessor catalog build)
copies any starter pack that is not already present into the `skills\` data directory — an existing
SKILL.md is never overwritten, and a pack you delete stays deleted. The seed runs once per data
directory (recorded in `.starter-seeded.json`); manual copying as described above still works for
custom or newer versions.

## Related tools

| Tool | Purpose |
|---|---|
| `list_skills` | Catalog of all saved skills (name, description, last update) |
| `load_skill` | Full instructions of one skill by slug |
| `manage_skills` | Create / update / delete — the only write surface |

Full parameter reference: [TOOLS_REFERENCE.md](TOOLS_REFERENCE.md) (Skills section).
Settings: the **Skills** toggle lives in the plugin settings panel (default ON).