# Subagents — Delegated Task Execution

Subagents let the main model delegate a self-contained subtask (research, code review, file analysis) to an **isolated model run** with its own limited tool subset. The child never sees the main chat; it receives only the task text you give it and reports back a single result.

This document describes the **implemented** behavior (verified 22.12.2026, gates green: typecheck, lint, test, build). It replaces the earlier design-only draft.

---

## 1. Enabling and configuration

`delegate_task` is registered **only when subagents are enabled** (`subagentsEnabled: true` in plugin settings, or god mode). All limits are read per call from plugin config; every field is also overridable per call via the tool schema.

| Config key | Default | Range | Meaning |
|---|---|---|---|
| `subagentsEnabled` | `false` | boolean | Master switch. OFF by default — the tool is not registered at all. |
| `subagentsModel` | `''` (current chat model) | model id or `__current__` | Model for child runs. Empty / `__current__` = the already-loaded chat model; any other value must be a downloaded model id. |
| `subagentsMaxIterations` | `10` | 1–50 | Max prediction rounds per run (`act` `maxPredictionRounds`). |
| `subagentsTimeoutMs` | `120000` | 10 000–600 000 | Wall-clock timeout. On expiry the run is aborted and reported honestly (`timed_out: true`). |
| `subagentsMaxConcurrent` | `2` | 1–8 | Parallel run ceiling. Extra `delegate_task` calls queue (FIFO) until a slot frees. |

## 2. The `delegate_task` tool

| Parameter | Type | Required | Notes |
|---|---|---|---|
| `task` | string (min 1) | ✅ | The single self-contained instruction. Include ALL context the child needs — it cannot see the chat. |
| `system_prompt` | string | — | Optional child system prompt. When omitted, a focused read-only-subagent default is used. A budget clause ("reserve your final round for a written report") is appended in **all** cases, default or custom. |
| `tools` | string[] (max 64) | — | Optional **allowlist** of exact tool names. Omit for the default read-only subset. See §3 — this list is not a safety bypass. |
| `model` | string | — | Optional model key for the child run. Omit/empty = current chat model. |
| `max_iterations` | int 1–50 | — | Per-call override of `subagentsMaxIterations`. |
| `allow_writes` | boolean | — | Default `false`. Write-capable tools join the allowlist **only** when `true`. |

Caller rules that matter in practice:

- One narrow deliverable per delegation. Reserve the child's final round for the report.
- A caller-supplied `tools` list **overrides** the default allowlist — if you want skills available, add `list_skills` and `load_skill` explicitly (or omit `tools`).
- There is **no automatic skill-catalog injection**: a child must call `list_skills`, or be told the skill slug in the task text.

## 3. Tool safety model

Three categories, enforced regardless of what the caller requests:

1. **Read-only tools** — always granted by default (e.g. `read_file`, `ripgrep`, `pattern_scan`, `list_skills`, `load_skill`, context/memory reads, `fetch_web_content`, …).
2. **Write-capable tools** — granted only with `allow_writes: true` (e.g. `save_file`, `replace_text_in_file`, `insert_at_line`, `append_file`, `make_directory`, `move_file`, `copy_file`, `git_add`, `git_commit`, `save_memory`, `track_important_event`, `save_session_summary`). Unclassified tools count as potentially mutating and follow the same rule.
3. **Forbidden tools — never grantable**, stripped even if named in `tools` and even with `allow_writes: true`:
   - `delegate_task` (no recursion), `run_javascript`, `run_python`, `execute_command`, `run_powershell`, `run_in_terminal`, `run_tests`, `run_background_command`, `check_background_command`, `cancel_background_command`.
   - Name-prefix families: `delete_*` and `clear_*` are always denied.

Stripped tools are reported honestly in the result `note`, split by reason: hard-forbidden (never grantable) vs. write-gated (require `allow_writes: true`). Denied calls during a run are counted (`denied_tool_calls`) and surfaced in the note too.

## 4. Result payload

`delegate_task` returns:

| Field | Meaning |
|---|---|
| `task` | The task text as sent. |
| `result` | The child's final text answer (host reasoning markers are stripped). `null`-equivalent when the child never produced text. |
| `iterations` | Prediction rounds used. |
| `tool_calls` | Count of executed tool calls. |
| `denied_tool_calls` | Count of calls blocked by the allowlist. |
| `invalid_tool_calls` | Count of calls that failed to parse. |
| `truncated` | `true` when the run died on the round cap **without a completed final answer** (including a run that ended on an unanswered tool call at the cap). A clean text finish exactly on the last allowed round is **not** flagged. |
| `timed_out` | `true` when the wall-clock timeout fired. |
| `elapsed_seconds` | Wall-clock duration. |
| `note` | Optional human-readable diagnostics: iteration cap, timeout, denied/invalid calls, stripped tools with reasons. |

## 5. Runtime behavior

- **Token accounting:** the child runs inside its own async-local-storage context — child tokens are **never** booked into the main turn's context delta. The main chat only pays for the `delegate_task` result text.
- **Model:** runs on `subagentsModel` / the per-call `model` override; the current chat model otherwise.
- **Concurrency:** runs execute through a FIFO semaphore capped by `subagentsMaxConcurrent` (default 2). Queued calls wait for a free slot.
- **Round budget:** the child is told its round budget up front (system-prompt clause), so it reserves its final round for a written report instead of burning every round on exploration.
- **Honest reporting:** truncation and timeouts are always surfaced — a partial answer is never shipped as if it were complete.

## 6. Guidance

- Keep tasks narrow and self-contained; the child has no chat context.
- Prefer the default read-only allowlist; enable `allow_writes` only when the deliverable requires file/git writes.
- Set `max_iterations` deliberately: higher = more thorough but slower and more token-hungry.
- A `truncated: true` result means "may be partial" — re-run with a larger budget or a smaller task rather than trusting the fragment.