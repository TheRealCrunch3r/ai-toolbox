# HANDOFF — commit & push the "discovery false-green" fix arc

> **Audience:** the LLM/agent handling the commit and push for this working tree.
> **Read this whole file before running any git command.**
> **This file (`handoff.md`) is meta-documentation.** Do NOT commit it with the fixes —
> delete it after the push, or add it to `.gitignore`, or commit it separately as `docs:` if the
> owner wants it kept. Its only job is to hand you the context.

---

## 1. TL;DR

The working tree on branch `main` contains **two logically distinct but thematically linked
chunks of uncommitted work**, both fixing the same bug class ("discovery false-green": a
directory-walking tool reporting `success: true` with zero results when the scan never actually
ran / was cut short / the root was unreadable):

- **Chunk A — `find_replace_all` discovery fix** (the original owner bug report).
- **Chunk B — discovery-audit follow-up** (the same bug class found + fixed in 3 other tools).

Everything is **verified green** (typecheck, lint, build, full test suite). There are **no git
hooks** (no pre-commit, no husky, no lint-staged), so nothing will run automatically — run the
verification yourself before pushing (see §6).

**Recommended: ONE commit** covering both chunks (they are one story, and the test-suite canon
count is cumulative across them). A two-commit split is possible but awkward — see §7.

---

## 2. Current git state

- **Branch:** `main` (tracks `origin/main`)
- **Last commit:** `fc6f852 docs: Summary Model dropdown (Option K) — ...` (unrelated to this work)
- **No pre-commit hook, no husky, no lint-staged** → you must run tests/typecheck manually.

### `git status --short`
```
 M CHANGELOG_v5.md
 M TOOLS_REFERENCE.md
 M src/performanceUtils.ts
 M src/tools/fileSystemTools.ts
 M src/tools/vectorRagTools.ts
?? find_replace_all-zero-matches.md
?? tests/discoveryAuditFixes.test.ts
?? tests/find_replace_all_discovery.test.ts
```

- `M` = modified tracked file, `??` = new untracked file.
- `tests/__diag_tmp.test.ts` was a temporary diagnostic created and **already deleted** during
  debugging — it does **not** exist and must **not** be committed. (If you see it, delete it.)

---

## 3. The two work chunks — which file/hunk belongs to which

**Important:** `src/tools/fileSystemTools.ts`, `CHANGELOG_v5.md`, and `TOOLS_REFERENCE.md` each
contain changes from **both** chunks. Everything else is single-chunk.

### Chunk A — `find_replace_all` discovery fix (original owner bug report)
| File | What changed |
|---|---|
| `src/tools/fileSystemTools.ts` | The `find_replace_all` tool block, roughly **lines 2797–3060** of the file (diff hunks starting `@@ -2787` / `@@ -2795` / `@@ -2837` / `@@ -2861` / `@@ -2870` / `@@ -2976` / `@@ -2985` / `@@ -3002`). Adds: directory pruning via `DEFAULT_EXCLUDED_DIRS`; `scanCutShort` flag; `rootReadErrors: string[]` (array container — a `let` would narrow to `never`); `wantedExts` leading-dot normalization (`.md` ≡ `md`); `searchRoot`/`filesScanned`/`scanTruncated` diagnostics in both dry-run and apply envelopes; PARTIAL messages that never claim completeness; explicit error on missing/unreadable scan root. |
| `TOOLS_REFERENCE.md` | The `find_replace_all` row (documents the discovery fix). |
| `tests/find_replace_all_discovery.test.ts` | **NEW** — real-fs harness, **+5 tests** reproducing the bug red→green. |
| `find_replace_all-zero-matches.md` | **NEW** — the owner's bug report (6.2 KB), marked `Status: RESOLVED`. See §8 decision point. |
| `CHANGELOG_v5.md` | The `find_replace_all discovery fix` entry (second entry in the table). |

### Chunk B — discovery-audit follow-up (this session; 3 more tools, same bug class)
| File | What changed |
|---|---|
| `src/tools/fileSystemTools.ts` | The `fuzzy_find_local_files` tool block, roughly **lines 1834–1844** (single diff hunk `@@ -1831,6 +1831,16 @@`). Adds a `fs.stat(baseDir)` pre-check that returns `{success:false, error:"Search root not found or unreadable: …"}` **before** any scan or cache. (Previously a missing user-supplied `path` root was swallowed → `{success:true, matches:[], count:0}`, then the empty result was cached 60 s.) |
| `src/performanceUtils.ts` | `findFilesAsync` only (lines ~183–189): the blanket `catch {}` now rethrows at `depth === 0` so a missing/unreadable **root** propagates instead of resolving `{files:[], count:0}`. Sub-directory errors stay lenient (skip). **This is the only change in this file.** |
| `src/tools/vectorRagTools.ts` | Two spots: a new module-level `const RAG_INDEX_EXCLUDED_DIRS` (the house 12-dir set, after `DEFAULT_ALLOWED_EXTS` ~line 511) and the indexer walk's directory prune (~line 570) now uses `RAG_INDEX_EXCLUDED_DIRS.has(entry.name.toLowerCase())` instead of only `node_modules`/`.git`. So `dist`/`build` artifacts are no longer indexed. |
| `TOOLS_REFERENCE.md` | The `find_files`, `fuzzy_find_local_files`, and `rag_index_files` rows. |
| `tests/discoveryAuditFixes.test.ts` | **NEW** — real-fs harness, **+6 tests** (3 bug repros + 3 healthy-path contract pins). |
| `CHANGELOG_v5.md` | The `Discovery-audit follow-up` entry (top entry in the table) + the canon bump. |

> The two `fileSystemTools.ts` hunks are in **different, well-separated regions** (≈L1834 vs
> ≈L2797+), so `git add -p` can split them cleanly if you choose a two-commit path (§7).

---

## 4. Canon / version / package.json — read before touching anything

- **Version:** `package.json` is `v1.9.28`. **Do NOT bump it.** House policy: fix-only changes get
  no version bump. Both changelog entries explicitly say "(no version bump)".
- **Test-suite canon progression:**
  - `HEAD` (last commit): **122 suites / 1739 tests**
  - after Chunk A: **123 / 1744** (+1 suite, +5 tests)
  - after Chunk B: **124 / 1750** (+1 suite, +6 tests) ← **current working-tree truth**
- `CHANGELOG_v5.md` line 5 already reads **`Canon: 124 suites / 1750 tests`** — correct, leave it.
- **`package.json` `description` still says "1739 passing tests across 122 suites"** — this is a
  **known stale stamp, left intentionally.** House convention: the description's test/suite counts
  are re-stamped **only at the next version bump**, not for fix-only commits. **Do not edit it**
  unless you are also doing a version bump (you are not).

---

## 5. Per-change rationale (the "why", in one breath each)

The bug class has three shapes; a tool is affected if it exhibits any:
- **(A) missing-dir pruning** — the walk descends into `.git`/`node_modules`/`dist`/etc., so a
  budget or the index fills with junk before real content is seen.
- **(B) silent truncation** — a budget/deadline cut returns as if the scan completed (false green).
- **(C) swallowed root error** — a missing/unreadable **root** is caught and reported as a
  successful zero-result scan.

- **`find_replace_all`** had all three → Chunk A fixes pruning + visible truncation + root error +
  dot-extension normalization.
- **`fuzzy_find_local_files`** had **(C)** + an aggravator (empty result cached 60 s) → Chunk B fix 1.
- **`findFilesAsync`/`find_files`** had **(C)**; note the *tool* root comes from `getWorkingDir()`,
  which is revalidated to an existing dir one layer up, so this is **defense-in-depth** for direct/
  future callers — the regression test pins `findFilesAsync` directly → Chunk B fix 2.
- **`rag_index_files`** had **(A)** (only `node_modules`/`.git` pruned) → Chunk B fix 3.

**Audit conclusion (already done — no further code changes needed):** every other directory-walking
tool was audited and is clean or equivalently protected (`list_directory`, `read_file`,
`directory_tree`, `analyze_project`, `delete_files_by_pattern`, `pattern_scan`, `ripgrep`,
`refactor_code` dead-code detection, backup/restore, `bakScan`). `src/utils/fileSearch.ts` is dead
code (never imported). **Do not "fix" anything else.**

---

## 6. Verification — already run, all green (re-run before push if you want certainty)

All of the following passed on the current working tree:

| Check | Command | Result |
|---|---|---|
| Typecheck | `npm run typecheck` (`tsc --noEmit`) | ✅ clean |
| Lint | `npm run lint` (`eslint src --ext .ts`) | ✅ clean |
| Build | `npm run build` (tsup) | ✅ ESM + CJS + DTS success |
| Full tests | `npm run test:quiet` | ✅ **124 suites / 1750 tests passed** |

### ⚠️ Critical test-command gotcha (do not be misled)
The project's test scripts run jest as
`node --experimental-vm-modules node_modules/jest/bin/jest.js`.
The `readFileSync` streaming path in `src/performanceUtils.ts` uses a **dynamic `import('fs')`**,
which requires `--experimental-vm-modules`. If you run bare **`npx jest <file>`** (without that
flag), **two `readFileSync streaming path` tests will fail** with
`ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG`. **That is a false alarm, not a regression** — it was
confirmed to reproduce on a clean checkout with all local changes stashed.

➡️ **Always use `npm run test:quiet` / `npm run test` / the full `node --experimental-vm-modules …`
command.** Never judge the tree by a bare `npx jest` run.

---

## 7. Recommended commit strategy

### Option 1 (RECOMMENDED): one commit
Both chunks are one arc ("kill the discovery false-green class"), the canon count is cumulative
(122→124), and the changelog already preserves the two-entry distinction. This avoids error-prone
surgery on the shared files.

Suggested message (adapt as needed; house style is conventional-commit `type(scope): subject`):

```
fix: kill the discovery false-green class across dir-walking tools

find_replace_all (owner bug report find_replace_all-zero-matches.md): prune
DEFAULT_EXCLUDED_DIRS; make max_files budget cuts visible (scanTruncated/
filesScanned/searchRoot in both envelopes); explicit error on missing/unreadable
scan root; normalize leading-dot file_extensions (.md ≡ md). Repro:
tests/find_replace_all_discovery.test.ts (+5).

Discovery-audit follow-up — same class in 3 more tools:
- fuzzy_find_local_files: missing/unreadable `path` root → explicit error before
  scan/cache (was {success:true,matches:[]} + 60s empty-result cache).
- findFilesAsync/find_files: root readdir error propagates (throw at depth 0)
  instead of {files:[],count:0}; sub-dir errors stay lenient.
- rag_index_files: prune the house 12-dir heavy/junk set (was node_modules/.git
  only) so dist/build artifacts are not indexed. Repro:
  tests/discoveryAuditFixes.test.ts (+6).

Docs: CHANGELOG_v5.md (2 entries + canon), TOOLS_REFERENCE.md (4 rows).
Canon 122/1739 → 124 suites / 1750 tests; tsc/eslint/tsup-build green. No version bump.
```

### Option 2: two commits (only if the owner wants atomic history)
Use `git add -p` to split the shared files. The `fileSystemTools.ts` hunks separate cleanly
(fuzzy ≈L1834 in Chunk B; find_replace_all ≈L2797+ in Chunk A). **Caveat:** the `CHANGELOG_v5.md`
canon line is a single cumulative edit (122→124) and the `find_replace_all`/audit entries are two
adjacent added lines — splitting the changelog cleanly requires editing the canon line twice
(123 then 124). If you go two-commit:
- **Commit 1 (Chunk A):** `fileSystemTools.ts` find_replace_all hunks, `TOOLS_REFERENCE.md`
  find_replace_all row, `tests/find_replace_all_discovery.test.ts`, `find_replace_all-zero-matches.md`
  (see §8), and the find_replace_all changelog entry.
- **Commit 2 (Chunk B):** `fileSystemTools.ts` fuzzy hunk, `performanceUtils.ts`,
  `vectorRagTools.ts`, `TOOLS_REFERENCE.md` 3 rows, `tests/discoveryAuditFixes.test.ts`, and the
  discovery-audit changelog entry + final canon.

Either way, **push to `origin/main`** when done (confirm the remote/branch with the owner if
unsure — the tree tracks `origin/main`).

---

## 8. Decision points for you (the committer)

1. **`find_replace_all-zero-matches.md` (untracked, owner bug report).** Code comments and both
   changelog entries reference it **by filename**, so leaving it uncommitted makes those references
   dangle. **Recommendation: commit it** (likely under `docs:` or with Chunk A). But it is the
   *owner's* report — if unsure whether it belongs in the repo root, ask the owner rather than
   guessing. Do not silently drop it.
2. **`handoff.md` (this file).** Meta-documentation. Exclude it from the fix commit; delete after
   push, or commit separately as `docs:` only if the owner wants it kept.
3. **One vs two commits** (§7). Default to one unless the owner asks for atomic history.
4. **Do not** bump the version or re-stamp the `package.json` description (§4).

---

## 9. Scope boundaries — do NOT touch

- No version bump; no `package.json` description re-stamp.
- Do not change the contents of `DEFAULT_EXCLUDED_DIRS` (the 12-dir house set) or
  `RAG_INDEX_EXCLUDED_DIRS`.
- Do not "fix" any other tool — the audit is complete and the rest are clean (§5).
- Do not commit `tests/__diag_tmp.test.ts` (it should already be gone; if present, delete it).
- The three fixes + their tests + docs are the **entire** scope. Nothing else is expected.

---

## 10. Full file inventory (for `git add` / review)

**Modified (tracked):**
- `CHANGELOG_v5.md` — canon line + 2 entries (both chunks)
- `TOOLS_REFERENCE.md` — 4 rows (find_replace_all = Chunk A; find_files/fuzzy/rag = Chunk B)
- `src/performanceUtils.ts` — `findFilesAsync` root-error rethrow (Chunk B)
- `src/tools/fileSystemTools.ts` — fuzzy root pre-check (Chunk B) + find_replace_all block (Chunk A)
- `src/tools/vectorRagTools.ts` — `RAG_INDEX_EXCLUDED_DIRS` + prune (Chunk B)

**New (untracked, to be added):**
- `tests/find_replace_all_discovery.test.ts` — Chunk A repro suite (+5 tests)
- `tests/discoveryAuditFixes.test.ts` — Chunk B repro suite (+6 tests)
- `find_replace_all-zero-matches.md` — owner bug report (see §8 decision)

**Should not exist / not commit:**
- `tests/__diag_tmp.test.ts` (temporary diagnostic, already deleted)
- `handoff.md` (this file — meta, exclude from the fix commit)