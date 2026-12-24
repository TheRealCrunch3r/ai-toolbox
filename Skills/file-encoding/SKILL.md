---
name: file-encoding
description: EOL/encoding safety for ai_toolbox edits — check CRLF/LF/BOM per file before editing, use anchored scripts, verify invariants after every write.
---

# File Encoding & EOL Safety (ai_toolbox)

This repo mixes line endings and BOM per file. Editing carelessly introduces mixed EOLs or strips/adds BOMs, which shows up as noisy diffs and can break tooling. Apply this skill to EVERY file edit in this project.

## Known per-file invariants (verify, don't trust memory)
These are known states, but ALWAYS re-check with `get_file_metadata` before editing — files change:
- `src/config.ts` — CRLF **with BOM**
- `src/index.ts` — pure LF, no BOM (note: git autocrlf may warn index.ts LF→CRLF on next touch; that's a pre-existing setting, not caused by edits)
- `README.de.md` — CRLF
- `src/imageProcessingTools.ts` — LF
- Most markdown docs — LF; most source files — mixed history, check each.

## Before editing
1. `get_file_metadata` on the target file → record `eol` (crlf/lf/mixed) and `bom` (true/false).
2. If `eol=mixed`, flag it to the owner before editing rather than guessing.
3. Choose the editing method:
   - `replace_text_in_file` / `apply_patch` preserve surrounding bytes but normalize line endings can be toggled — prefer `normalize_line_endings` only when the file is genuinely mixed.
   - For multi-file or pattern-repeating edits, use an **anchored PowerShell script** (byte-level or `-Raw` read + regex replace + `[System.IO.File]::WriteAllText` with explicit encoding) so you control EOL and encoding exactly.
   - Never write a whole file with a tool that assumes LF when the file is CRLF (or vice versa).

## After editing (mandatory)
Verify invariants with PowerShell, e.g.:
```powershell
$b = [System.IO.File]::ReadAllBytes($path)
$hasBom = ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)
$text = [System.IO.File]::ReadAllText($path)
$crlf = ([regex]::Matches($text, "`r`n")).Count
$loneLf = ([regex]::Matches($text, "(?<!`r)`n")).Count
$loneCr = ([regex]::Matches($text, "`r(?!`n)")).Count
# report: hasBom, crlf count, loneLf, loneCr
```
- CRLF file: expect `loneLf = 0` and `loneCr = 0`.
- LF file: expect `crlf = 0`.
- BOM: unchanged from pre-edit state.
- Report the numbers in your summary; a non-zero unexpected count means the edit corrupted endings — fix before proceeding.

## Rules
- Never assume an EOL/BOM from a previous session's notes — re-check every time.
- Never use global text replacement across files with different EOL conventions in one pass.
- Prefer byte-anchored patches (`apply_patch` binary mode, anchored PS scripts) for surgical edits in files where drift is dangerous.
- Backups: the edit tools' `.bak` files are fine during work, but delete them before committing.
- If a file reports `eol=mixed` before your edit and `mixed` after, your edit is not the cause — say so explicitly instead of "fixing" it silently.
