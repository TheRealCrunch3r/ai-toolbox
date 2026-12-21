# Handoff — Skills feature (AI Toolbox LM Studio plugin)

Date: 21.12 · Status: **implemented, fully tested, NOT committed yet** · Next actor: testing LLM

## 1. What the feature is

A Strata-style "Skills" feature for the ai_toolbox plugin, plus a Strata-style
**skill-used indicator**: when the model loads a skill, the user sees one short
line in chat (e.g. "🧩 Skill used: weekly-report"), once per skill per turn.

- Skills are global instruction sets stored as `<skills-dir>/<name>/SKILL.md`
  (front-matter: name + description; body: instructions).
- Progressive disclosure: a per-turn catalog line goes into the system prompt;
  the model pulls full instructions on demand via `load_skill`.
- Owner decisions (do not revisit): in-chat line per turn (NOT desktop toast),
  dedup "once per skill per turn", no config toggle, no tool-schema change.
- Notice-format ruling (21.12, owner): ONE consolidated line per turn — the
  `skillUsedNotice` tells the model to list ALL skills used this turn
  comma-separated on that single line (e.g. `🧩 Skill used: debugging, testing`).
  The `Skill used: <name>` substring is preserved so the skills.test.ts
  regex still matches (skills.test.ts:301).

## 2. What was built (files)

**New, untracked:**
- `src/skillsManager.ts` — all skills I/O + validation (slug regex
  `^[a-z0-9][a-z0-9_-]{0,63}$`), catalog formatting, save/load/delete.
- `src/tools/skillTools.ts` — three tools: `list_skills`, `load_skill`,
  `manage_skills` (delete requires `confirm=true`). `load_skill` records usage
  and, on the first load of a skill this turn, attaches a `skillUsedNotice`
  string field to the result instructing the model to add one short line.
- `src/skillUsageTracker.ts` — pure in-memory per-turn dedup Set
  (`recordSkillUse` / `getSkillsUsedThisTurn` / `resetSkillUsageForTurn`).
  No I/O, cannot throw.
- `tests/skills.test.ts` — 26 tests incl. a 4-test dedup/notice block.
- `tests/__mocks__/skillTools.ts` — mock for suites that stub tool modules.
- `Skills/` — 16 starter skill folders (each with SKILL.md).
- `SKILLS.md` — end-user guide. `README.md` line ~173 links to it.
- `skills-review-21.12.md` — internal review notes (may or may not be committed; ask user).

**Modified, tracked:**
- `src/toolsProvider.ts` — registers the skill tools.
- `src/config.ts` — skills dir default/config plumbing.
- `src/promptPreprocessor.ts` — two edits: import at ~line 76, and
  `resetSkillUsageForTurn();` at ~line 879, right after
  `TokenStatsManager.resetMidLoopDelta();` inside `preprocessInner()` (turn
  boundary; placed AFTER the bounded `drainActiveToolTurns()`).
- `src/locales/{types,en,de,es,zh-CN,zh-TW}.ts` + `tests/ulv2BytePin.test.ts` —
  locale strings for skills (5 bundles + type defs + byte pins per house rule).
- `jest.config.cjs` — two moduleNameMapper entries (~line 88) for
  `./skillUsageTracker.js` and `../skillUsageTracker.js`.
- `README.md`, `TOOLS_REFERENCE.md`, `CHANGELOG_v5.md`,
  `tests/docsConsistency.test.ts` — docs + consistency pin updates.

## 3. Test status (verified 21.12)

- `npx jest tests/skills.test.ts` → **26/26 pass**. docsConsistency passes.
- Full suite (owner run, 21.12): **125 suites / 1776 tests — ALL GREEN,
  0 failures.** An earlier claim of 3 pre-existing failures (screenshot_desktop
  timer race, 2 performanceUtils streaming tests) did NOT reproduce — treat it
  as flaky/stale; do not hunt for phantom failures.

## 4. Hard constraints / gotchas (house rules — violating these breaks CI)

- **Line endings**: tracked files in working tree are CRLF/no-BOM; NEW files
  are LF/no-BOM (currently all correct — re-verify after any bulk operation).
  NEVER run another `git stash` push/pop cycle: it flips new files to CRLF
  (this already happened once and had to be converted back).
- **Jest is CJS**: `moduleNameMapper` entries are per-file exact strings; raw
  request strings matched; one-dot and two-dot import forms need separate
  entries. No dynamic `import()` anywhere.
- **The `edit` tool preserves CRLF correctly** — use it freely on tracked
  files; do not rewrite whole files.
- **i18n rule**: any change to config fields or tool schemas would require
  touching 5 locale bundles + type defs + byte pins. The current design
  deliberately avoids this (notice rides a tool-result field, no schema change).
- **No version bump** unless the user explicitly asks.
- **Do not "fix" the drain-timeout edge**: if `drainActiveToolTurns()` times
  out, a previous-turn `load_skill` may land after the reset — worst case one
  suppressed/early notice line. Documented as accepted in skillTools.ts
  (~line 61, "Do not fix").

## 5. What the testing LLM must do

1. **Load the plugin in LM Studio** and confirm the three tools appear
   (`list_skills`, `load_skill`, `manage_skills`) and the per-turn skill
   catalog line is present in the system prompt.
2. **Functional smoke test** in a chat:
   - ask the model to use a skill → expect the "🧩 Skill used: <name>" line;
   - ask it to load the same skill again in the same turn → no second line;
   - load a second skill in the same turn → its own single line;
   - new turn, same skill → line appears again.
3. **Run `npx jest tests/skills.test.ts tests/docsConsistency.test.ts
   tests/ulv2BytePin.test.ts`** — all green. Optionally the full suite;
   the full suite is expected all green (verified 21.12: 125 suites / 1776 tests, 0 failures).
4. **Commit + push** (nothing is committed yet). Suggested split, if the user
   wants: one commit for the whole feature, conventional-commit style matching
   recent history, e.g. `feat(skills): global skills + Strata-style skill-used
   indicator (per-turn dedup)`. Stage everything listed in section 2. Before
   committing, re-check `git status` and confirm the untracked list matches
   section 2 (plus this HANDOFF file, which should probably stay local — ask
   the user).
5. If a smoke test reveals a bug: fix within Skills scope only, re-run the
   suites, keep the constraints in section 4.

## 6. Open questions for the user (if reachable)

- Commit `skills-review-21.12.md` or keep it out of the repo?
- Commit message language/style preference (repo history is English,
  imperative, scope-prefixed).
- Version bump: currently untouched, per instruction — confirm at release time.