---
name: release
description: Version-bump and release workflow for ai_toolbox — 5-file bump, stamp sweep, README sync, docs rows, focused commits, owner gates.
---

# Release / Version Bump (ai_toolbox)

Use this skill whenever bumping the plugin version (e.g., v1.9.30 → v1.9.31) and preparing a release. Follow the steps in order; do not skip verification.

## 0. Prerequisites
- Confirm the owner has GO'd the bump and the commit. Push requires a SEPARATE explicit GO.
- Gates (`npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`) are OWNER-ONLY. Never run them yourself — ask the owner to run them and interpret the reported results.
- Record HEAD (`git log -1 --oneline`) and current canon counts (tools / test suites / tests) before starting.

## 1. Inventory all version stamps
- Ripgrep the whole repo for the old version string (e.g., `1.9.30`), excluding `node_modules`, `dist`, `.git`.
- Classify every hit: current-version stamp (must change) vs. historical row (CHANGELOG release rows, RELEASE_NOTES past entries, "New in" banners of older versions — these stay).
- Confirm tests hardcode no version (drift guard lives in `tests/updateChecker.test.ts`); if a test does pin the version, flag it to the owner.

## 2. Bump the code stamps (the 5-file rule)
1. `package.json` — `version`
2. `package-lock.json` — both occurrences (top-level `version` + `packages[""].version`)
3. `manifest.json` — `version`. Revision stays at 1 unless the owner says otherwise (canonical GLOSSARY bump policy).
4. `src/updateChecker.ts` — `LOCAL_VERSION` constant + any adjacent comment mentioning the version
5. `.VERSION` — file content only, no trailing surprises

## 3. Docs release row
- `CHANGELOG_v5.md`: add a NEW release row/section at the TOP (newest-first), summarizing the release. Do not touch historical rows.
- `RELEASE_NOTES.md`: update for the new version.
- Also check `ARCHITECTURE.md`, `DOCUMENTATION.md`, `GLOSSARY.md`, `TOOLS_REFERENCE.md` for version stamps and counts that must stay in sync.

## 4. README sync (all 6: en, de, es, zh-CN, zh-TW)
For each README update:
- Version badge
- Header quote / tagline version stamp
- "New in vX.Y.Z" banner (replace the current one; keep older banners only if the file's convention keeps them)
- npm-test stamp if present
- New release row in the release table (newest-first; historical rows untouched)
- Use anchored PowerShell scripts for multi-file edits when patterns repeat; never blind global-replace historical rows.

## 5. Verify
- Ripgrep sweep for the old version string: only historical rows / changelog entries may remain. Investigate every other hit.
- EOL/BOM integrity: check each edited file with `get_file_metadata` and confirm no mixed endings were introduced (see the `file-encoding` skill). `README.de.md` is CRLF — verify it stayed CRLF.
- `git diff --stat` — confirm only the expected files changed.
- Delete temp scripts (`_tmp_*.ps1`) and any `.bak` files created during the bump before committing.

## 6. Commit
- Two focused commits, conventional style:
  1. Any pending source fixes first (e.g., A-series plugin-interop fixes: `fix(...)`)
  2. The bump + docs together (e.g., `chore(release): v1.9.31`)
- Never commit files you did not verify in the diff.
- After committing: ask the owner to run the gates, then ask for push GO. Do not push without it.

## Rules
- Never bump a version without the 5-file sweep — partial bumps break the update checker drift guard.
- Never edit historical changelog/release rows during a bump.
- If the working tree is dirty with unrelated changes, stop and report to the owner before proceeding.
