# Bug report: `find_replace_all` returns 0 matches for content that provably exists

- **Date observed:** 2026-12-20, ~20:35–20:40 local (TITAN.MPITS.NET)
- **Tool:** `find_replace_all` (AI Toolbox)
- **Environment:** Windows, PowerShell 7 (`C:\Program Files\PowerShell\7\pwsh.exe`), repo `C:\Source Code\LM Studio Plugins\ai-toolbox-ctx-zipper`
- **Status:** RESOLVED 20.12.2026 — root cause identified and fixed (see resolution below); PowerShell workaround no longer needed

## Summary

`find_replace_all` reports `totalMatches: 0` / `filesAffected: 0` for target strings that are verifiably present in the working tree (confirmed independently via ripgrep and raw file reads). It does not locate content in this environment, making the tool unusable for its stated purpose.

## Observed behaviour

Three probes were run with different argument shapes, all returning the same empty result:

1. With `directory` set to the repo root and `file_extensions: ["md"]`, `dry_run: true` → `totalMatches: 0`
2. Same call shape, `dry_run: false`, `confirm: true` → `totalMatches: 0`, "Changes applied successfully."
3. With `file_extensions: [".md"]` (leading dot) → `totalMatches: 0`

Verbatim response (dry run):

```json
{"success":true,"data":{"dryRun":true,"totalMatches":0,"filesAffected":0,"files":[],"skipped":[],"message":"Dry run complete. Set dry_run: false and confirm: true to apply changes."},"executedTool":"find_replace_all"}
```

Verbatim response (apply):

```json
{"success":true,"data":{"dryRun":false,"totalMatches":0,"filesModified":0,"files":[],"skipped":[],"message":"Changes applied successfully."},"executedTool":"find_replace_all"}
```

The target tokens (backtick-wrapped command examples in Markdown docs) were present in the files at probe time — proven by the successful PowerShell sweep that replaced them in 21 files seconds later, using plain `String.Replace` on `File.ReadAllText` content.

## Expected behaviour

`find_replace_all` should locate and report every occurrence of a pattern that exists in scanned files, consistent with `pattern_scan` / `ripgrep`, which located the same content correctly.

## Impact

- The command-prefix migration (`/` → `#`) doc sweep could not be performed with `find_replace_all`; it was worked around with a bulk PowerShell rewrite.
- An "apply" call that silently reports success while changing nothing is a false-green — worse than an error, because it invites the caller to trust the result.

## Workaround (verified working)

Read/replace/write loop via `run_powershell`, UTF-8 no BOM, change-guard:

```powershell
$enc = New-Object System.Text.UTF8Encoding($false)
foreach ($f in $files) {
  $old = [System.IO.File]::ReadAllText($f.FullName)
  $new = $old.Replace('`/compact`','`#compact`')   # etc.
  if ($new -ne $old) { [System.IO.File]::WriteAllText($f.FullName, $new, $enc) }
}
```

Result: `changed files: 21`, verified by post-sweep scan and green typecheck/build/tests.

## Candidate hypotheses (unconfirmed)

- The tool's file discovery may resolve paths against a different working directory than the one the session reports (path/separator handling on Windows).
- `file_extensions` may be interpreted differently than documented (`["md"]` vs `[".md"]` both failed, which weakens the glob-filter theory).
- The pattern may be treated as regex where a literal was intended, or vice versa.
- A stale/empty internal index may be consulted instead of the live filesystem.

None of these could be confirmed from outside the tool; the identical zero-result across three argument shapes suggests the failure is in discovery, not in matching or filtering.

## Reproduction steps

1. In a directory containing a known string in a `.md` file (e.g. `` `/compact` `` in `README.md`), call `find_replace_all` with `directory` set to that root and `file_extensions: ["md"]`.
2. Observe `totalMatches: 0` despite the string existing (`ripgrep` finds it).
3. Repeat with `dry_run: false, confirm: true` — again 0 matches, reported as "Changes applied successfully."

## Requested fix / verification

- `find_replace_all` should fail loudly (explicit error) when its discovery phase finds zero candidate files, instead of reporting success.
- Diagnostics should report how many files were scanned and from which root, so mis-resolved roots are visible.

## Resolution (20.12.2026, ai_toolbox repo)

Root cause confirmed — it was discovery, exactly as hypothesized, via the max_files budget:

1. **No directory pruning.** `walkDir` descended into `.git`/`node_modules`/`dist` internals, and `filesScanned` counts EVERY examined file BEFORE the extension filter (the 16.12 F5 scan-budget contract). A `.git` directory alone holds 100+ object files in any real repo, so the default `max_files: 100` budget was exhausted inside `.git` before a single content file was read. This is why `["md"]` AND `[".md"]` both returned 0 — the extension filter never mattered because no `.md` file was ever reached.
2. **Silent truncation.** Hitting the budget gate returned from the walk with no flag and no diagnostics — a cut-short scan was indistinguishable from "scanned everything, found nothing" (the false-green).
3. **Swallowed root errors.** A missing/unreadable root directory was caught and ignored → same false-green shape if `directory` ever mis-resolved.

Fix shipped in `src/tools/fileSystemTools.ts`:
- Walk prunes `DEFAULT_EXCLUDED_DIRS` (the same 12-dir set as the ripgrep tool: node_modules/.git/dist/build/.next/.nuxt/__pycache__/.cache/vendor/.vscode/.idea/.vs).
- Budget-cut scans now report `scanTruncated`, `filesScanned` and `searchRoot` in both dry-run and apply envelopes; cut-short messages explicitly say results are PARTIAL and never claim completeness.
- Missing/unreadable scan root → explicit error (`Scan root not found or unreadable: <path>`).
- `file_extensions` normalizes leading dots: `[".md"]` ≡ `["md"]`.

Regression pins: `tests/find_replace_all_discovery.test.ts` (+1 suite / +5 tests, real-fs harness — reproduced the bug red before the fix, green after). Full canon 122/1739 → 123 suites / 1744 tests, all passing; tsc/eslint green. Healthy-scan response messages byte-identical (hang-backstop pins preserved).