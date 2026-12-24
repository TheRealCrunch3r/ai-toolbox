# Competitive Losses — AI Toolbox vs Beledarian's LM Studio Tools

*Last updated: 22.12.2026 (post-Move-1 + Move-2 execution) · Source of truth: the head-to-head scorecard in the READMEs (commit `11afd7e`). This file exists so we never forget where the competitor genuinely beats us — honest bookkeeping, not marketing.*

---

## ✅ RESOLVED 22.12.2026 — the Loss is dead: `rag_index_workspace` shipped

Move 1 executed in `src/tools/vectorRagTools.ts` (+ `tests/ragIndexWorkspace.test.ts`, locales ×5, TOOLS_REFERENCE §Vector RAG 7→8, README arsenal rows ×6):

- Recursive workspace-tree walk with the house 12-dir junk prune, root defaults to the working directory, containment-gated via `validatePath`.
- `.gitignore`-aware walk: rules, negations (`!`), dir-only patterns, `**`/`*`/`?` globs; `respectGitignore` opt-out.
- Broad default extension set beyond `rag_index_files` (py/go/rs/html/css/sql/config/…) + `filePattern` override.
- Persistent index (theirs re-embeds per query) + no fake scores (their degraded fallback returns `score: 1`; our store structurally skips un-embedded entries).
- Bounded per call (500 files / 10 000 chunks, stat-gate before read), re-index dedupe by path, missing root fails loudly (20.12 discovery doctrine).

**Row flips 🟢 Win — and honestly deeper**: they have no persistent index and faked scores; we have both plus gitignore awareness. README scorecard rows re-scored 22.12 (docs sync executed same day, no version bump — full 123→124 prose sweep included).

---

## 🔴 The Loss (historical — resolved above)

### Workspace-file RAG

| | AI Toolbox | Beledarian's tools |
|---|---|---|
| Coverage | ⚠️ Document-focused: PDF / DOCX / XLSX (+ web extraction via `rag_web_content`) | ✅ `rag_local_files` indexes workspace files directly |
| Their edge | — | Purpose-built for semantic search over project/workspace files — our niche they own |

**What this means concretely:** an agent asking "find the code/config/doc in this workspace by meaning" gets a dedicated tool from Beledarian. Our Vector RAG family (7 tools) indexes documents into vector stores, not raw workspace trees.

**Partial mitigation (already shipped):** `rag_local_files` (ours) does fuzzy *filename/path* matching with Levenshtein scoring — it finds files by name, not by meaning. And `ripgrep` covers literal/regex content search. Neither is semantic RAG over workspace files.

**If we ever want to close this gap:** a `rag_index_directory` tool (walk + chunk + embed workspace files with `.gitignore`/`node_modules` pruning, bounded chunks) would flip this row to a win. Not planned — flagged only.

---

## 🟡 The Ties

1. **Background commands — RE-SCORED 🟢 Win (22.12, Move 2).** The "simpler for one-off jobs" framing is UX, not capability. Verified from their source: `backgroundCommands.ts` is a 1.3 KB in-memory Map with `setTimeout` — no persistence, no log files, state dies with the process. Ours: persistent start / monitor / cancel trio with durable state. Honest verdict: **Win on lifecycle evidence**; a one-shot convenience flag remains an optional UX nicety, not a gap.
2. **Browser automation** — both ship persistent Puppeteer sessions (`browser_session_open` / `control` / `close` on their side). Parity, no differentiator either way. **Still a tie** — Move 3 (screenshots → `compare_images`, network/console capture) is the path to flip it; not executed yet.

---

## Scorecard standing (22.12.2026, post-Move-1 + Move-2)

| Verdict | Count | Change |
|---|---|---|
| 🟢 Win | 10 | +2 (workspace-file RAG, background commands) |
| 🟡 Tie | 1 | browser automation only |
| 🔴 Loss | 0 | — |

README scorecard rows re-scored 22.12 — this ledger and all 6 READMEs now agree.

Full table: `README.md` → "Head-to-Head Comparison vs Beledarian's LM Studio Tools".

---

## Honesty caveats (apply to every claim in this file and the scorecard)

- All "not found in their listings" claims are scoped to the indexed Hub pages checked on 21.12.2026 — the Hub browse UI is login-gated and there is no public catalogue API. **Before publishing the scorecard externally, Beledarian's actual feature list must be re-checked**: if they ship Skills, subagents, or context guards, those rows are wrong and must be rewritten honestly.
- The one Loss row (`rag_local_files`) is verified from their public README tool list and is stable.
- Tool counts on our side are gated by tests: 124 tools / 128 suites / 1842 tests (`docsConsistency.test.ts` enforces drift).---

## 🎯 Crush Roadmap — target: flip every 🔴 and 🟡 to 🟢

### Move 1 — Kill the Loss: workspace-file RAG 🔴 → 🟢 — ✅ SHIPPED 22.12.2026
Ship **`rag_index_workspace`**: recursive workspace-tree semantic indexing. *(Executed — see RESOLVED section at top; canon 123 → 124 tools.)*
- Reuses existing infrastructure: the vector-RAG pipeline (`rag_index_pdf/docx/xlsx`), chunking logic, and the `rag_query_vector` backend. The only genuinely new piece is the walker: file enumeration with `.gitignore` / `node_modules` / `.git` pruning, size caps, per-file chunking.
- Flips the row on facts: "⚠️ Document-focused" becomes "✅ Documents **and** raw workspace files".
- Cost: 1 new tool → canon moves to 124 tools, 5 locale entries, docsConsistency pins, one release bump. Full feat cycle.

### Move 2 — Kill the Background tie 🟡 → 🟢 (cheapest, docs-first)
We already ship the stronger system (start/monitor/cancel trio vs their single `execute_command (Background)`). "Simpler for one-off jobs" is a UX framing, not a capability gap.
- Honest flip: re-score as **Win** on the lifecycle-trio evidence; optionally add a one-shot convenience flag so their use case is covered in one call.
- Cost: near-zero code, one docs/scorecard pass.

### Move 3 — Kill the Browser tie 🟡 → 🟢 (differentiation required)
Parity = tie. To win, add what their session flow lacks — candidates:
- Session screenshots wired into `compare_images` for visual regression tracking.
- Network-request / console-log capture per session (agent sees what the page actually did).
- Note: the 22.12 sweep shows they have MORE browser polish than assumed (in-page fuzzy find, URL-change notices, DOM click fallback) — this move is now more urgent, not less.

### Move 0 — Verify first (DONE 22.12.2026 — see sweep below)

---

## 🔍 Verification sweep — 22.12.2026 (online: GitHub API + raw README)

**Sources checked:** `Beledarian/Beledarians_LM_Studio_Toolbox` (main branch, README 211 lines) and the full repo list of the Beledarian account.

**Repo state:** last push **07.12.2026** — the toolbox itself has NOT changed since our 21.12.2026 Hub check. However, the GitHub README is richer than the Hub listing we scored against, and it changes verdicts.

### ⚠️ Scorecard corrections required

1. **Subagent delegation — our 🟢 Win is WRONG.** They ship `consult_secondary_agent`: delegation to a second local model/server, sub-agent profiles (Coder/Reviewer), auto-save of generated code, auto-debug reviewer agent, structured handoff messages, sub-agent tool validation with error hints, and background-command execution for sub-agents.
   → Honest re-score: **🟡 Tie**. Their architecture (profiles + auto-save + reviewer loop) vs ours (isolated sandboxed child runs, parallel ≤8, tool allowlists, iteration/timeout caps). Different philosophies; neither dominates.
   → The README scorecard row must be corrected in all 6 READMEs before external publication. NOT done yet — awaiting owner ruling.

2. **Skills 🟢 Win — STANDS.** No Skills system or `SKILL.md` packs anywhere in their README or repo list.

3. **Self-managing context 🟢 Win — STANDS.** No mid-chain context guard, threshold auto-summarize, or overflow protection in their listings.

4. **Cross-project memory 🟢 Win — STANDS (with note).** They have `save_memory` (a single long-term-memory tool) but no register / search / switch / one-call-restore system. Adjacent watch item: their separate `mcp-local-memory` MCP server (pushed 21.12.2026 — entities/relations memory) is a different product (MCP server, not plugin tool), but monitor it.

5. **NEW gap worth a row: Git & GitHub toolchain.** They now ship native `gh_*` (8 tools: auth, issues, comments, PRs, diff, push) plus a git toolchain (status, diff, log, commit, add, checkout) ≈ 14 tools — near parity with our 15. The scorecard has no git row today; adding one honestly would be a narrow Win, not a rout.

6. **Browser automation — tie leans their way.** They added in-page fuzzy find, URL-change notices, stateless `browser_open_page`, and DOM-level click fallback. Our persistent session flow is parity on persistence; they have more navigation polish. See Move 3.

7. **Workspace-file RAG loss — CONFIRMED accurate.** Their README states verbatim: "Local RAG: Semantic search over your workspace files (`rag_local_files`)."

8. **i18n — we lead 5 locales vs their 4** (en, de, zh-CN, zh-TW; no Spanish). No scorecard row exists for this; it could be added as an honest Win.

9. **Test coverage — we lead massively.** Their README cites 51 tests; we run 127 suites / 1828 tests. Unscored; a defensible Win row if ever added.

### Verdict after sweep

Published scorecard (8 wins / 2 ties / 1 loss) contains **one wrong row** (Subagents). Corrected standing: **7 wins / 3 ties / 1 loss**. The roadmap above targets flipping the loss and both ties — honestly, with evidence, never with spin.---

## 🔬 Deep dive — Beledarian source code (22.12.2026, repo-level evidence)

Method: pulled the full repo tree + key source files from `Beledarian/Beledarians_LM_Studio_Toolbox` (main, last push 07.12.2026) and read the actual implementations — not the README claims.

### Their subagent (`consult_secondary_agent`) — structural weaknesses, all verified in code

| # | Finding | Evidence |
|---|---|---|
| 1 | **No native tool calling.** The sub-agent emits tool calls as plain JSON *text*; a hand-rolled parser (17 KB `subAgentToolCallParser.ts`) digs them out — stripping `<|tool_call|>`, `<thinking>`, "Thought:" blocks via regex surgery. | `toolsProvider.ts:2596–2621`, parser head |
| 2 | **Zero parallelism.** `Promise.all` appears **0 times** in the entire 3,790-line provider. One sequential loop per call. | repo-wide regex count |
| 3 | **No request timeout on the sub-agent.** `AbortController` appears **0 times** repo-wide — the `fetch` to the secondary endpoint can hang forever. (Their background commands use `setTimeout`, but the delegation fetch has no cap.) | repo-wide regex count |
| 4 | **Hardcoded iteration cap of 8**, temperature 0.7, `stream: false` — not user-configurable per call. | `toolsProvider.ts:2509, 2602` |
| 5 | **"Allowlist" = coarse all-or-nothing category toggles** (`subAgentAllowFileSystem` grants `save_file`, `replace_text_in_file`, `delete_files_by_pattern` at once). No per-tool allowlist. | `toolsProvider.ts:2558–2562` |
| 6 | **Refusal-detection hack:** a keyword list ("as an ai", "i cannot browse", …) triggers injecting `SYSTEM ERROR: You HAVE access to tools. USE THEM.` — prompt band-aid for weak models. | `toolsProvider.ts:2649–2658` |
| 7 | **Blind-trust design:** the tool description says "Trust this list"; `subagent_docs.md` tells the main agent "TRUST the `[GENERATED_FILES]` list … DO NOT attempt to write the files yourself." File-creation claims are taken on faith. | tool description + `instructions/subagent_docs.md` |
| 8 | **Prompt surface from workspace files:** system prompt is assembled by reading `SUB_AGENT_INSTRUCTIONS.md` + `beledarian_info.md` from the workspace — any workspace can redefine the sub-agent's persona. | `toolsProvider.ts:2516–2533` |

What they genuinely have (fair credit): role profiles, auto-save of generated code, a reviewer/auto-debug loop, structured handoff messages, param validation with absolute-path rejection (`toolCallValidator.ts`). Real features — but built on the text-parsing loop above.

### Our `delegate_task` — the comparison basis

- `src/utils/subagentRuntime.ts` (515 lines) + `src/tools/subagentTools.ts` (138 lines), regression-tested.
- **Native tool loop** via the SDK, isolated child index space (v1.9.30 fix A, verified live: 6 iterations / 19 tool calls / 48 s).
- **Real timeouts:** `AbortController` ×5, `subagentsTimeoutMs` default 120 s, configurable 10 s–10 min.
- **Configurable iteration cap** 1–50 (theirs: hardcoded 8).
- **Parallelism ≤ 8** via `subagentsMaxConcurrent` (theirs: none).
- **Per-tool allowlists** (28 allowlist references), read-only by default, writes gated by `allow_writes`.

### Their RAG (`rag_local_files`) — the Loss row, with nuance

- Genuinely embedding-based: LM Studio embedding API + cosine similarity (`performRagOnText`, line 88–109). The "semantic search" claim is real — the loss stands.
- **But:** no persistent index — every query re-embeds all chunks (per-call `embed()`), and a degraded fallback returns `[{ chunk: text.substring(0, 4000), score: 1 }]` — a fake score of 1 when embedding is unavailable.
- Our vector RAG keeps a persistent index (`rag_index_*` → `rag_query_vector`). Move 1 (`rag_index_workspace`) still flips this row honestly.

### The rest of their toolbox — sweep findings

- **Tool count: 62 registrations** (their README claims ~40) vs our **123** — we are ~2×.
- **Codebase:** 14 src files, ~250 KB; `toolsProvider.ts` is a **156 KB / 3,790-line monolith**. Ours: 31 tool modules / 27 registering files, modular.
- **Tests:** 9 test files, README claims **51 tests** vs our **127 suites / 1,828 tests**.
- **Background commands:** `backgroundCommands.ts` = 1.3 KB in-memory Map with `setTimeout` — no persistence, no log files. Our trio persists state.
- **Locales:** 4 (en/de/zh-CN/zh-TW) vs our **5** (+ Spanish).
- **Git/GitHub:** 8 `gh_*` tools + git toolchain ≈ 14 vs our 15 — near parity (narrow win at best; no scorecard row today).
- **Browser:** `browserActions.ts` 6 KB with in-page fuzzy find + DOM click fallback — real polish; Move 3 remains needed to flip the tie.
- **Context work:** `promptPreprocessor.ts` (24 KB) is prompt preprocessing/injection — **not** a mid-chain context guard. Our self-managing-context win stands.

### Resolution (owner ruling 22.12.2026 + the evidence above)

The subagent row is corrected in all 6 READMEs: it **stays 🟢 Win**, but the false "not found in their listings" claim is replaced with an honest acknowledgment of `consult_secondary_agent` (profiles, auto-save, reviewer loop) next to its structural limits (sequential, text-parsed tool calls, coarse category toggles, hardcoded 8-iteration cap, no request timeout). Verdict wording: **Win — deeper engineering.** Standing returns to **8 wins / 2 ties / 1 loss**, now with zero false claims.---

## ⭐ Verified crossover: our subagents consume Skills — theirs cannot (22.12.2026)

Owner's bet: "their subagent can't use Skills." Verified — and the crossover is a headline differentiator:

- **Their side:** 0 mentions of "skill" in their entire source (`toolsProvider.ts`, parser, validator, instructions, docs). No Skills system exists — their `consult_secondary_agent` has nothing to consume.
- **Our side:** `list_skills` and `load_skill` are members of `SUBAGENT_READONLY_TOOLS` (`src/utils/subagentRuntime.ts:128–129`) — every `delegate_task` child run gets Skills access **by default**, read-only, without `allow_writes`. (`manage_skills` stays behind the write gate.)
- **Consequence:** AI Toolbox is the only plugin where a delegated subagent can load global skill instructions mid-task. Neither the Hub check nor their source shows any equivalent.

Scorecard impact: the Skills row and the Subagents row now both carry this evidence in all 6 READMEs.