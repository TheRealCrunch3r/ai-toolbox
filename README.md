<div align="center">
<b>English</b> · <a href="README.de.md">Deutsch</a> · <a href="README.es.md">Español</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a><br/>
<h1>AI Toolbox — All-in-One Autonomous AI Agent & Tool Plugin for Local LLMs in LM Studio</h1><hr/>
<b>124 tools. One plugin. Zero cloud required.</b> The most complete LM Studio Hub plugin — turns any local model into a capable, self-managing AI agent with **Skills** (global instruction packs) and **Subagents** (task delegation).<br/>Self-managing context keeps marathon sessions alive · one plugin, zero glue code, fully offline by default.
<br/><a href="#"><img src="https://img.shields.io/badge/version-v1.9.36-2f80ed?style=plastic" alt="version v1.9.36"/></a> <a href="#the-tool-arsenal-124-tools-across-every-family-all-yours-to-toggle"><img src="https://img.shields.io/badge/tools-124%20ready--made-7c3aed?style=plastic" alt="tools 124 ready-made"/></a> <a href="#quick-start-2-minutes"><img src="https://img.shields.io/badge/tests-132%20suites%20%C2%B7%201938%20green-3fb950?style=plastic" alt="tests 132 suites · 1938 green"/></a> <a href="#"><img src="https://img.shields.io/badge/LM%20Studio-Hub%20plugin-e84393?style=plastic" alt="LM Studio Hub plugin"/></a> <a href="LICENSE"><img src="https://img.shields.io/github/license/TheRealCrunch3r/ai-toolbox?style=plastic" alt="license MIT (live-verified from LICENSE)"/></a> <a href="#"><img src="https://img.shields.io/badge/runtime-Node%20%E2%89%A5%2020-83cd29?style=plastic&logo=node.js" alt="runtime Node ≥ 20"/></a><br/>
<b>Docs:</b> <a href="DOCUMENTATION.md">Documentation</a> · <a href="QUICK_START.md">Quick Start</a> · <a href="ARCHITECTURE.md">Architecture</a> · <a href="TOOLS_REFERENCE.md">Tool Reference</a> · <a href="CHANGELOG_v5.md">Changelog</a><br/>
<a href="CONTRIBUTING.md">Contributing</a> · <a href="SECURITY.md">Security</a><br/>
<br>
<b>🚀 Easy install:</b> <a href="https://lmstudio.ai/crunch3r/ai-toolbox">Get AI Toolbox from the LM Studio Hub</a> <br> OR </br>
<code>Install: copy the <b>dist/</b> folder into LM Studio → enable under Plugins (Node.js 20+)</code>
<br>
</div>


**AI agent toolkit for LM Studio** — 124 local-LLM tools: file editing, codebase search, RAG, browser automation, Git & GitHub, Skills, Subagents.

**124 tools. One plugin. Zero cloud required.** The most complete LM Studio Hub plugin — turns any local model into a capable, self-managing AI agent with safe file editing, hang-proof codebase search, background builds, headless browser automation, Git & GitHub workflows, OCR, charting and semantic RAG, **Skills** (global instruction packs), **Subagents** (task delegation); **self-managing context** keeps marathon sessions alive. One plugin, zero glue code, fully offline by default.

> `v1.9.36` · `124 ready-made tools` · `1938 tests green (132 suites)` · `5 locales` · `MIT` · `Node 20+`

<div align="center"><table><tr><td style="border-left:4px solid #2ea043; padding:8px 16px;"><b>🆕 New in v1.9.36: Phantom-Delta Fix + Plain-Text Reading</b><br/>Context usage now projects through one shared zipper-effective fusion rule — a dropped oversized tool result can no longer inflate footer and budget-guard numbers (the phantom-delta incident), while solo mode stays byte-identical. Plus `read_document` now reads 27 plain-text formats (.txt, .md, .json, code &amp; config files) from attachments or disk through one strict UTF-8 decoder with fail-loud binary detection. Canon: 132 suites / 1938 tests.</td></tr></table></div>

<div align="center"><table><tr><td style="border-left:4px solid #a371f7; padding:8px 16px;"><b>🧩 New in v1.9.29: Skills</b><br/>Global <code>SKILL.md</code> instruction packs — compact catalog injected per turn, full instructions on demand (<code>list_skills</code> · <code>load_skill</code> · <code>manage_skills</code>). 19 starter packs bundled. Per-turn <code>🧩 Skill used:</code> indicator.</td></tr></table></div>

<div align="center"><table><tr><td style="border-left:4px solid #d1242f; padding:8px 16px;"><b>⚠️ LM Studio does NOT support automatic updates.</b><br/>If you encounter issues, update manually first: remove the current version and re-download from the plugin website. Note that LM Studio may show an "already installed" tooltip even if your version is outdated.</td></tr></table></div>

## Contents

[Why AI Toolbox (vs other plugins)](#why-ai-toolbox-vs-other-lm-studio-plugins) · [Head-to-head comparison](#head-to-head-comparison-vs-beledarians-lm-studio-tools) · [Feature overview](#feature-overview) · [Quick start (2 minutes)](#quick-start-2-minutes) · [Configuration & tool toggles](#configuration--tool-toggles--total-control-zero-code) · [Security posture](#security-posture--built-like-it-matters) · [Architecture](#architecture-under-the-hood-for-the-curious) · [Tool arsenal (124 tools)](#the-tool-arsenal-124-tools-across-every-family-all-yours-to-toggle) · [Release highlights](#release-highlights)

---

## Why AI Toolbox (vs Other LM Studio Plugins)

*Re-surveyed 21 Dec 2026 from indexed LM Studio Hub pages (capability searches + the closest rivals' pages). The Hub's browse UI is login-gated and there is no public catalogue API, so the Aug 2026 census counts (~115 / ~40 / 9) are **not** restated. Rival counts below exclude forks of AI Toolbox and of Beledarian's tools; forks are named where they matter.*
**Legend:** 🥇 no independent (non-fork) rival found in this check · ⭐ rare among independent plugins checked · 🛡️ standout safety engineering

### 🌟 Headline Features — No Rival Has Both

**Skills** (v1.9.29) — Global `SKILL.md` instruction packs with progressive disclosure. Compact catalog injected per turn, full instructions loaded on demand. 19 starter packs bundled (documentation, debugging, planning, security-review, testing…). Per-turn `🧩 Skill used:` indicator shows which skill fired. Toggle: `skills` (default ON).

**Subagents** (v1.9.30) — `delegate_task` ships one self-contained subtask to an isolated child run with its own limited tool allowlist (read-only by default, writes gated by `allow_writes`). Parallel execution up to 8 concurrent, configurable timeouts (10s–10min), iteration caps (1–50). Guide: `SUBAGENTS.md`. Toggle: `subagentsEnabled` (default OFF).

*No independent plugin in the Hub check ships both Skills AND subagent delegation. AI Toolbox is the only plugin with both.*

| Capability | What it does for you | Field position |
|---|---|---|
| 🧠 **Self-managing context** (`AutoTracker` + `ContextGuard`) | Token thresholds fire *mid-tool-chain* (75% / 90%), auto-summarizing and compressing the conversation before overflow — long agent sessions keep working instead of dying. Project-keyword detection in the prompt pipeline. | ⭐ Dedicated context compressors now exist (e.g. `rootmonster/context-compressor`: threshold-driven, mid-task) — this one is built into the same plugin as the memory tracker, firing mid-tool-chain |
| 🧩 **Skills** (`list_skills` · `load_skill` · `manage_skills`) | Global `SKILL.md` instruction packs — compact catalog injected per turn, full instructions on demand. 19 starter packs bundled (documentation, debugging, planning, security-review, testing…). Per-turn `🧩 Skill used:` indicator. | ⭐ No independent Skills plugin found in the Hub check |
| 🤖 **Subagents** (`delegate_task`) | Delegate one self-contained subtask to an isolated child run with its own limited tool allowlist (read-only by default, writes gated by `allow_writes`). Parallel execution up to 8 concurrent, configurable timeouts (10s–10min), iteration caps (1–50). Guide: `SUBAGENTS.md`. | ⭐ No independent subagent-delegation plugin found in the Hub check |
| 🌐 **Cross-project memory** (`switch_context`, project registry) | Recall what *another* registered project decided last week. Recency×frequency scoring, TTL pruning, confirm-first switching (Step 0.7). | ⭐ **Absent from every independent plugin checked** |
| 🏷️ **Confidence-tagged results + cluster-aware tool selection** (`confidenceTypes`, `toolPriority`) | Every auto-tracked fact is labeled EXTRACTED vs INFERRED vs AMBIGUOUS — so you can separate what the agent *knows* from what it's guessing; and when 124 tools compete for a turn, cluster-aware priority keeps the right ones in reach under grammar limits. | ⭐ Numeric confidence exists elsewhere (e.g. the `persistent-memory` lineage) — the categorical EXTRACTED/INFERRED/AMBIGUOUS tagging plus cluster-aware selection was not found in independent listings |
| 🧬 **AST-based code refactoring** (`refactor_code`) | Rename / move-function / extract-function / dead-import cleanup — syntax-safe AST transforms with **auto-rollback on failure**, not regex text hacking. | ⭐ No independent AST-refactoring plugin found — every AST result in the check was a fork of AI Toolbox or of Beledarian's tools (e.g. `puppytucker/lm-studio-toolbox` `rename_symbol`) |
| 🔍 **Search that cannot hang** (`ripgrep`, `find_replace_all`) | Native ripgrep in an isolated worker off the host thread with a 3 s wall-clock watchdog; Rust-dialect regexes auto-demote to fixed strings and say so via `pattern_mode`; dry-run multi-file replace. | 🛡️ Worker-isolated + watchdog — no independent rival with an equivalent hang-proof watchdog found |
| 💾 **Safe file editing** (`replace_text_in_file`, `line_operations`) | `.bak` backup on every edit, pattern-anchored inserts, line-fingerprint verification, MD5 post-write integrity check. Restore any file in one call (`restore_from_bak`). | 🛡️ **3-layer guardrails** against stale-line-number corruption — the `.bak` system was only found on AI Toolbox listings |
| ⏸️ **Non-blocking background commands** (`run_background_command` + monitor/cancel) | Kick off long builds & jobs, keep chatting, check status anytime, cancel when needed. No Docker required. | ⭐ Background execution is no longer exotic — Beledarian's tools ship `execute_command (Background)` natively; this one exposes a dedicated start / monitor / cancel trio |
| 🌍 **Real browser automation** (Puppeteer suite) | Headless Chromium with persistent sessions and UI interaction — not a one-shot "fetch page" call. | Table stakes now — Beledarian's tools also ship persistent Puppeteer sessions (`browser_session_open` / `control` / `close`) |
| 📊 **Local semantic RAG, any format** (`rag_index_pdf/docx/xlsx`, `rag_query_vector`, `rag_web_content`) | Index PDFs, Word docs and spreadsheets for vector search — plus query-relevant web extraction. Nothing leaves your machine. | 🛡️ Standalone local RAG plugins exist (`altra/rag` covers PDF / DOCX / XLSX + HTML / PPTX / EPUB) — the differentiator here is bounded chunking: **no OOM on poison-length documents** (verified vs a 1690-page PDF) |
| 🧪 **Runs your test suite for you** (`run_tests`) | Jest, pytest, or Go test — pick the runner explicitly, timeout-protected, results back in chat. | ⭐ Generic test runners exist (e.g. a Beledarian fork's `run_test_command`); a dedicated first-class Jest/pytest/Go runner was not found in independent listings |
| 📈 **Data visualization as a tool call** (`generate_chart`) | Bar / line / pie / doughnut / scatter / radar → image file, with HTML fallback when the renderer is unavailable. | 🥇 No independent data-viz plugin found — every chart hit in the check was an AI Toolbox fork |
| 🗺️ **Structured planning with live progress** (`create_plan`, `get_plan`, `update_plan_step`) | Multi-step plans tracked through a real state machine (pending → in_progress → done, blocked-retry) with completion metrics. | ⭐ Planning primitives now exist elsewhere (e.g. `vibe-lm`) — still rare among toolboxes checked |

---

## Head-to-Head Comparison vs Beledarian's LM Studio Tools

The closest direct competitor on the Hub: same job (tools for local LLMs), very different build. Honest scorecard — where we win, where they tie, and where they win:

| Area | AI Toolbox | Beledarian's tools | Verdict |
|---|---|---|---|
| **AST-level refactoring** | ✅ Rename, move functions, extract, dead-import cleanup — syntax-safe, auto-rollback | ⚠️ Forks only (e.g. `puppytucker/lm-studio-toolbox` `rename_symbol`) | 🟢 **Win** |
| **Document RAG** | ✅ Local vector index over PDF / DOCX / XLSX, page-level provenance | ⚠️ `rag_local_files` covers workspace files, not document ingestion | 🟢 **Win** |
| **Image & data viz** | ✅ OCR, image metadata + comparison, chart generation | ❌ No independent data-viz plugin found | 🟢 **Win** |
| **Safe writes** | ✅ `.bak` on every edit, rollback on failure | ⚠️ No `.bak` guardrail found in their listings | 🟢 **Win** |
| **Tool breadth** | ✅ 124 tools, backed by 1938 passing tests across 132 suites | ⚠️ ~30 tools in its current README tool list | 🟢 **Win** on breadth — but a smaller surface may suit you better |
| **Background commands** | ✅ Dedicated start / monitor / cancel trio — durable state, survives restarts | ⚠️ `execute_command (Background)` — in-memory Map (~1.3 KB source), no persistence, state dies with the process | 🟢 **Win** — lifecycle evidence: ours persists, theirs is one-shot UX |
| **Browser automation** | ✅ Persistent Puppeteer sessions | ✅ Persistent Puppeteer sessions (`browser_session_open` / `control` / `close`) | 🟡 **Tie** |
| **Workspace-file RAG** | ✅ `rag_index_workspace` — semantic indexing of the whole workspace tree: .gitignore-aware walk, broad default file set, persistent index, no fake scores | ⚠️ `rag_local_files` — semantic, but re-embeds per query (no persistent index) and its degraded fallback returns a fake `score: 1` | 🟢 **Win** — persistent index + gitignore awareness — deeper |
| **Skills** | ✅ Global `SKILL.md` packs, progressive disclosure, 19 starters, per-turn indicator — and subagents can consume them via `delegate_task` (`list_skills`/`load_skill` in the read-only default) | ❌ No Skills system anywhere in their source (0 mentions repo-wide) | 🟢 **Win** |
| **Subagent delegation** | ✅ `delegate_task` — isolated child runs, native tool loop, parallel (≤8), per-tool allowlists — child consumes Skills by default (`list_skills`/`load_skill`) — iteration & timeout caps | ⚠️ `consult_secondary_agent` exists (profiles, auto-save, reviewer loop) — but sequential, text-parsed tool calls, coarse category toggles, hardcoded 8-iteration cap, no request timeout, and no Skills system exists for it to consume | 🟢 **Win** — deeper engineering |
| **Self-managing context** | ✅ Mid-chain auto-summarize at 75% / 90% — sessions survive overflow | ⚠️ No mid-chain context guard found in their listings | 🟢 **Win** |
| **Cross-project memory** | ✅ Register / search / switch projects + one-call session restore | ⚠️ No cross-project memory system found in their listings | 🟢 **Win** |

Pick AI Toolbox for breadth and depth; pick theirs if you want a smaller, focused set.

Our previous i18n gap is closed: **we now ship 5 locales** (en · de · es · zh-CN · zh-TW), each a full translation set — and anti-stub tests guard the suite so alias/fallback languages can never silently regress. We'd rather tell you than pretend it doesn't exist.

---

## See It Work — One Turn, Ten Tools

> **You:** *"Refactor `auth.ts` — extract the token-refresh logic into its own module, move the helper next to it, run our test suite, and open a PR if it's green."*
>
> → `refactor_code` (AST extract + function move, auto-rollback armed) → `run_tests` (**Jest**, selected explicitly: all ✅) → `gh_create_pr` — **one turn. Zero copy-paste. Zero hand-holding.**

---

## Feature Overview

### Skills & Subagents (v1.9.29 / v1.9.30)

**Skills** — global `SKILL.md` instruction packs with progressive disclosure: compact catalog injected per turn, full instructions loaded on demand. 19 starter packs bundled (documentation, debugging, planning, security-review, testing…). Per-turn `🧩 Skill used:` indicator shows which skill fired. Toggle: `skills` (default ON).

**Subagents** — `delegate_task` ships one self-contained subtask to an isolated child run with its own limited tool allowlist (read-only by default, writes gated by `allow_writes`). Parallel execution up to 8 concurrent, configurable timeouts (10s–10min), iteration caps (1–50). Guide: `SUBAGENTS.md`. Toggle: `subagentsEnabled` (default OFF).

### Safe File Editing & Search
In-place replace · line-anchored inserts · chunked reads on huge files · diffs · directory trees — and **every write is backed up first** (`.bak`, one-call restore). Project-wide search that physically cannot hang (`ripgrep`: worker-isolated native scan with a 3 s wall-clock watchdog, default-pruned dirs such as `node_modules`) plus dry-run multi-file replace.

### Syntax-Respecting Code Refactoring
AST-driven renames, function moves & extractions with auto-rollback — the agent refactors like a developer, not like `sed`.

### Long Jobs Without Losing the Thread
Kicks off builds and watchers in the **background**, keeps chatting, polls or cancels on demand. JS/Python for quick logic (source-text blocklist — not a security sandbox); full shell (pipes, redirects, env vars) when needed — but *off by default*. Your test suite runs itself: pick Jest, pytest, or Go test explicitly, timeout-protected, results back in chat.

### Web Research & Browser Automation
Multi-engine search with automatic fallback · clean page-text extraction · a **real headless browser** with persistent sessions (not a one-shot scraper) · HTTP client for any GET/POST JSON call — SSRF-guarded.

### Git & GitHub Workflows, Hands-Free
Local: status, diff, add, commit, log, checkout, **stash**, **blame**. Remote: issues, PRs, comments, diffs, push — through the `gh` CLI you already trust.

### Data It Can Actually Read
PDFs, Word docs & spreadsheets → **local semantic vector search** (nothing leaves your machine). OCR on screenshots and desktop captures; image metadata & comparison. Read-only SQLite with injection-proof parameterized queries. Your agent literally *sees* screens.

### Memory That Outlives the Chat Window
Decisions, patterns and configs persist per project — **and across projects**: type-scoped, TTL-pruned, recency×frequency-scored recall, confirm-first switching (`switch_context`). ContextGuard keeps marathon sessions alive: auto-summarize at 75%, compress at 90% — mid-chain.

### Output You Can See
Charts rendered to image files from raw data (bar/line/pie/doughnut/scatter/radar). Live HTML/CSS/JS components generated and previewed in-browser, with data extracted back into the chat.

---

## Quick Start (2 Minutes)

**Prerequisites:** LM Studio (latest) · Node.js 20+ · *optional:* `gh` CLI for GitHub remote operations → https://cli.github.com/

1. **Install** — drop the folder in, enable the plugin in LM Studio's settings
2. **Toggle** — flip on the tool categories you want (Execution & Browser start disabled by design)
3. *(Optional)* `gh auth login` once in a terminal to unlock GitHub remote tools
4. **Chat** — your agent now has **124 tools** in reach, gated exactly as you configured

```bash
# Developing instead of using?
npm install && npm run build   # ESM + CJS via tsup
npm test                        # full suite: 132 suites / 1938 tests green (v1.9.36)
```

---

## Configuration & Tool Toggles — Total Control, Zero Code

| Control | What it does |
|---|---|
| 🎛️ **Granular gating** | Every tool family toggles independently in LM Studio's settings UI |
| 👑 **God Mode** | One switch enables everything (power users only — Execution is disabled by default for a reason) |
| 🔁 **ContextGuard** | Set token thresholds + summarization model; watch auto-compression keep long sessions alive |
| 🧮 **Auto-Tracking** | Background decision & task-completion tracking with confidence-tagged results |

---

## Security Posture — Built Like It Matters

- 🛡️ Every file-modifying tool writes a `.bak` first — restore is one call (`restore_from_bak`)
- 🛡️ `ripgrep` / `find_replace_all`: worker-isolated scanning (the host thread can't wedge), 3 s wall-clock watchdog, Rust-dialect auto-demotion disclosed via `pattern_mode` + hint
- 🛡️ RAG & web paths: bounded reads (250K–500K char budgets), 30 s aborts per fetch attempt, chunking loops that *terminate* — no plugin-host OOM from poison documents
- 🛡️ JS/Python execution (source-text blocklist — not a security sandbox); full shell available but **off by default**
- Full threat model & disclosure process → [SECURITY.md](SECURITY.md)

---

## Architecture Under the Hood (for the Curious)

Declarative tool registry with closure-based dependency injection · full async + crash-resilient atomic writes (`atomicWrite` utility, rollback-on-failure) · dynamic context-window detection via native SDK APIs · confidence-tagged results (`EXTRACTED | INFERRED | AMBIGUOUS`) · cluster-aware tool priority for grammar-limit pruning.

Deep dive → [ARCHITECTURE.md](ARCHITECTURE.md) · Dev guide in this file below

---

## The Tool Arsenal: 124 Tools Across Every Family, All Yours to Toggle

One plugin replaces an entire shelf. Here's every family, what it covers, and its default state:

| Family | Count | What it gives your agent | Default |
|---|---|---|---|
| 📁 **File System** | 25 | Read/write/edit/search — path-validated, backed up, chunked reads on huge files, diffs, project trees, worker-isolated `ripgrep` search (3 s watchdog) + structured content scanning (`pattern_scan`) + line surgery with fingerprint guards (`line_operations`, folded in 23.09 Q6) + byte-exact unified/binary patching (`apply_patch`, 07.11) | ✅ |
| 🧬 **Refactoring & Recode engine** | `refactor_code` + rules | AST rename · move-function · extract · dead-import cleanup — plus a pluggable rule engine (dead-code hints, type inference, async modernizer) with dry-run diffs | ✅ |
| 🔍 **Text Processing** | 3 | Regex transforms (`sed`-class), structured extraction (`awk`-class), instant Markdown tables (line surgery moved to File System, 23.09 Q6) | ✅ |
| 📋 **Task Planning** | 4 | Goal + step plans through a real state machine with live completion metrics — blocked steps retry cleanly · confirm-gated `remove_plan` + natural-completion auto-removal (05.10) | ✅ |
| ⚡ **Execution** | 6 | JS & Python with a source-text blocklist (eval/require/child_process patterns blocked; not a security sandbox) · full shell & native terminal (opt-in) · **runs your project's test suite** (explicit `jest` / `pytest` / `go-test` runner, timeout-protected) | mixed |
| 🧠 **Context & Memory** | 23 | Auto-summarization, typed memory with TTL pruning & heuristic recall, event tracking — **plus cross-project**: register/search/switch between projects, session index browser + one-call read-only resume bootstrap (`restore_session_context`, 25.09) | ✅ |
| 📊 **Vector RAG** | 8 | Semantic search over your codebase *and* PDFs · Word docs · spreadsheets · workspace trees (`.gitignore`-aware, `rag_index_workspace` 22.12) + query-relevant web extraction — local, bounded, OOM-proof | ✅ |
| 💾 **Backup & Restore** | 5 | Full-directory ZIP snapshots (`create_backup`/`restore_backup`), listing, cleanup — plus the per-edit `.bak` system underneath everything | ✅ |
| 📈 **Data Visualization** | 1 | `generate_chart`: bar / line / pie / doughnut / scatter / radar → image file with HTML fallback · siblings on the same toggle: `markdown_preview`, `get_repeat_tool_advice` (DOC-PIN) | ✅ |
| 🖼️ **Image Processing** | 4 | OCR (`image_to_text`) · metadata inspection (`describe_image`) · desktop capture (`screenshot_desktop`) · perceptual similarity comparison (`compare_images`) | ✅ |
| 📄 **Document Parsing** | 1 | PDF / DOCX / TXT straight into the conversation, binary-safe | ✅ |
| 🌐 **Web Research** | 3 | Multi-engine search with fallback · clean page-text extraction | ✅ |
| 🌍 **Browser Automation** | 5 | Real headless Chromium: open pages, persistent sessions, UI interaction, preview HTML | ✗ opt-in |
| 🐙 **Git & GitHub** | 15 | Full local git incl. **stash & blame** · issues/PRs/comments/diffs/push via your `gh` CLI | ✗ opt-in |
| ⏳ **Background Commands** | 3 | Run long jobs without blocking the chat — monitor stdout/stderr, cancel anytime. No Docker required. | ✗ opt-in |
| 📡 **HTTP Client** | 3 | Any-method requests with retry/timeout, JSON GET/POST helpers — SSRF-guarded | ✗ opt-in |
| 🎨 **UI Generation** | 3 | Build & preview live HTML/CSS/JS components in-browser · extract data back out (default ON since 10.10, owner decision) | ✅ |
| 🗃️ **Database** | 1 | Read-only SQLite (enforced: single SELECT/read-only PRAGMA) with injection-proof parameterized queries, 1000-row cap | ✗ opt-in |
| 🧩 **Skills** | 3 | Global `SKILL.md` instruction packs — compact catalog injected per turn, full instructions on demand (`list_skills` · `load_skill` · confirm-gated `manage_skills`) · guide: [SKILLS.md](SKILLS.md) | ✅ |
| 🤖 **Subagents** | 1 | `delegate_task` — delegate one self-contained subtask to an isolated child run with its own limited tool allowlist (read-only by default, no recursion, honest truncation/timeout reporting) | ✗ opt-in (`subagentsEnabled`, default OFF) |
| 🔄 **Platform Utilities** | 4 | Update check (`get_update_info` · `dismiss_update_reminder`, gated by `updateCheckEnabled`) · repeat-tool guard (`get_repeat_tool_advice`) · Markdown preview (`markdown_preview`) | ✅ |

> *Counts are code-verified (source-of-truth audit, Sep 2026); exposed tool count is always toggle-dependent.*

> *Per-tool parameters, defaults and examples → [TOOLS_REFERENCE.md](TOOLS_REFERENCE.md) (audited against source). Walkthroughs: [DOCUMENTATION.md](DOCUMENTATION.md) · [QUICK_START.md](QUICK_START.md)*

---

## Release Highlights (full history → CHANGELOG_v5.md — active; v1–v4 in docs/history/)

| Version | Headline |
|---|---|
| **v1.9.36** | 30.12.2026 · Phantom-delta fix + plain-text reading — ctx_footer and the budget guards now project through one shared `fuseProjection` rule (fresh relay ⇒ measured used tokens, over-threshold payload priced 0; solo mode byte-identical), pinned by a new regression suite; `read_document` expands to 27 plain-text formats via one strict UTF-8 decoder (2 MB decode cap, fail-loud binary/invalid-UTF-8 detection) · canon re-stamped 132 suites / 1938 tests |
| **v1.9.35** | 29.12.2026 · Web-search hardening — UA pool pruned 28 → 23 (5 challenged fingerprints removed after the 00:56 re-probe), new `ddg-lite` tier between `ddg-fetch` and `google`, relevance filter scales the overlap bar with query length, `ddg-lite` parser consumes `pending` after push; body-read timeout for web fetches with socket release on retry · +305 regression tests · 131 suites / 1914 tests GREEN |
| **v1.9.34** | 28.12.2026 · Relay review fixes — freshness/clock-skew enforced inside `isRelayEffective`, `countTokens` fallback gated on an armed turn, pre-flight rounding unified with `compressHistory`, fresh schema-included relay outranks the trusted gross count mid-loop · +8 regression tests · canon **131 suites / 1896 tests** · 124 tools |
| **v1.9.33** | 27.12.2026 · Turn-scoped ctx-zipper relay — footer fuses a fresh turn-start relay measurement (raw-history scope, model-window and freshness gated; solo mode byte-identical), mid-loop deltas additive · folds `f78ef14`/`41d02fb` `ctx_footer` relay fusion (`pickFooterBaseTokens`) · +2 suites / +11 tests · canon **131 suites / 1878 tests** · 124 tools |
| **v1.9.32** | 24.12.2026 · Checkpoint false-urgency fix + subagent stall fixes + bundled skill packs — decline-suppress ask watermark + opening-turn checkpoint gate; ALS-exempt budget guards, per-call `timeout_ms` (1 s–600 s), zero-tools guard, concurrency-ceiling wake; `release` + `file-encoding` skill packs (16→18) · +15 regression tests |
| **v1.9.31** | 23.12.2026 · Workspace RAG indexing + plugin-interop hardening — `rag_index_workspace` ships as tool #124 (`src/tools/vectorRagTools.ts`): gitignore-aware workspace-tree semantic indexing, per-call ceilings, re-index dedupe · folds the plugin-interaction fix round: summaryModel reseed (compressHistory branch reachable), read-path summary sanitization + LSEP strip on memory facts, save_memory disk pre-load wipe-guard, 30 s GitHub API timeout · canon **128 suites / 1842 tests** · 124 tools |
| **v1.9.30** | 22.12.2026 · Subagent task delegation — `delegate_task` ships as tool #123 (`src/tools/subagentTools.ts` + `src/utils/subagentRuntime.ts`; `subagentsEnabled` toggle, default OFF; guide: `SUBAGENTS.md`) · folds the 22.12 pile: SSRF validator (CODE_REVIEW #2b) · surrogate-safe ripgrep truncation · subagent runtime fixes + regression tests · full documentation sync · canon **127 suites / 1828 tests** · 123 tools |
| **v1.9.29** | 21.12.2026 · Skills feature — 3 new tools (`list_skills` · `load_skill` · `manage_skills`) + per-turn `🧩 Skill used:` indicator · 16 starter SKILL.md packs + SKILLS.md guide · `skills` toggle default ON · canon **125 suites / 1776 tests** · 123 tools |
| **v1.9.28** | 17.12.2026 · Code-review fix round — 18 High + ~60 Medium + ~35 Low findings resolved · validatePath containment · SSRF redirect re-validation · injection hardening · dead tools revived (background commands, SQLite query, git blame) · scope-aware refactoring · canon 97/1407 → **122 suites / 1739 tests** |
| **v1.9.27** | 13.12.2026 · 🛡️ Safety sweep (destructive-tool audit option A) · Arc-C SDK-history choke-point fix · attachment cast-blindness sweep — folds the post-v1.9.26 pile (git explicit-staging, dHash compare_images, token fallback chain, ctx-zipper deferral incl. FIX-B gate) — canon 122 suites / 1739 tests |
| **v1.9.26** | 🗜️ AB-v2 compression layer removed — runtime compaction owned by ctx-zipper · child-stream 10 MB caps (02.12) · ARC-C: model-generated session summaries at all three auto-checkpoint trigger sites · canon 86 suites / 1314 tests · manifest rev 1 |
| **v1.9.25** | ⚙️ `run_powershell` win32 spawn fix — cmd-intermediated launch via `useShell=true` (direct Electron→pwsh spawn killed native grandchildren) · pwsh 7.x preferred with 5.1 fallback (`resolveShellExe()`) · docs re-stamped |
| **v1.9.24** | 💰 Budget-Guard context-limit protection — M1 pre-read advisory gate (`read_file` / `read_document`: self-describing budget advisory instead of a full dump when projected usage would cross 80 %), M2 budget-aware spill cap (spill edge 92 %, safety margin 8 %), M3 insurance session-memory auto-persist at 85 % — master switch ON by default, explicit OFF restores legacy behavior byte-identically; all five settings rows localized in every locale · 🧪 NEW suite `tests/budgetGuard.test.ts` (+1 suite / +18 tests → canon **83 suites / 1234 tests**, pinned densities 1.307–1.670 c/tok; superseded 07.11 by the apply_patch ship — canon now **84 suites / 1262 tests** · 116 tools) |
| **v1.9.23** | 🧠 `memory_recall` read-only tool — ID-first index/fetch across context entries, memory facts & the sessions index (self-describing misses; hermetic byte-identity-pinned suite) · 📚 all docs re-stamped to live canon *82 suites / 1216 tests* + root-cause MD repair sweep |
| **v1.9.22** | 🏷️ Version-move release closing the CTX-EST A arc — provenance of the shared-density estimator settled by live probe on qwen3.8-27b-ud (band 1.307–1.670 chars/token, `BIAS`/`FLOOR` values unchanged; comments-only delta in `tokenStatsManager.ts`) · 📚 full docs sync to canon **80 suites / 1193 tests** across all live surfaces · 🔒 updateChecker suite hardened — version literals baseline-independent (`offsetLocalVersion()`), so future moves need no test edits |
| **v1.9.21** | 📡 Update-check arc family — desktop toast ↔ in-chat announce mutually exclusive per version (SPEC A XOR; hosts without system.notify always fall back to chat) · 🧾 DEFECT #2 — `update-check.json` rewritten only when content changes · 🏷️ HUB .VERSION source switch — production update check reads the published LM Studio hub `.VERSION` file instead of GitHub `releases/latest`; strict shape-1 / noise-tolerant shape-2 parsing, worst case warn+skip · 🧩 +2 tools with locale parity in all 5 sets (utilities) · version move v1.9.20 → **v1.9.21** — canon **76 suites / 1109 tests**, zero drift |
| **v1.9.20** | 📦 Version-move release — rev-3x pile since the last GitHub publish folds into one move: session-memory arc A/B/C close-out (TTL lifecycle + supersede-on-close-out + index dedupe / artifact strip), pre-emptive mid-loop compression at fixed 95% with a user-visible threshold notice, tier-2 forced save during the tool loop, measured token estimator (`AGENTIC_CHARS_PER_TOKEN` 3.2 → user-editable 3.6) · 🔍 FIX-35c hang-proof ReDoS gate + pattern_scan WALK-ABORT (28.09, archived in CHANGELOG_v3) · 🧾 ARC-RESTORE — one-shot `verification_checkpoint` lifecycle in the context store + restore-side hardening (per-entry age labels, top-N substantive cap, additive `context_stale_fraction`) · canon **74 suites / 1064 tests** |
| **v1.9.19** | 📦 Unreleased label — package.json had already jumped v1.9.18 → v1.9.20 on 06.10 (rev-lock lift); the manifest `version` field stayed at v1.9.19 until the 15.10 version move, which made the accumulated pile detectable for the Hub publish — no code shipped under this label; see v1.9.20 above |
| **v1.9.18** | 🔒 Suite D shared-file lost-write fix — per-path in-process lock on the snap→rename critical section (new `sharedFileLock.ts`, wired into both writers) · 🧾 EOL-FIX v4 — byte-exact line-ending round-trip for `replace_text_in_file` on mixed/CRLF files + pre-edit eol/bom visibility via `get_file_metadata` · 🧯 PIPELINE HYGIENE D 25.09 — unified outcome taxonomy + finalizeContent invariant, per-turn toolsProvider guard reset |
| **v1.9.17** | 💾 Tool Gating Profile — persistent tool toggles · 🔍 ripgrep TOOL SWAP + unified project registry + worker-pool thrash fix (last GitHub publish 15.09) — all rev-31 work (DE-STRAngle, AutoTracker F1+F2, cluster-aware tool ordering, CWD state relocation, SPEC-C) shipped in v1.9.18 |
| **v1.9.16** | 🔍 `web_search` zero-result fallback fix — dead/empty engine no longer stops the chain (blocked `ddg-api` skipped → `ddg-fetch` returned results) |
| **v1.9.15** | ⚡ B' ripgrep phase-1 prefilter for `pattern_scan` (byte-identical JS fallback guarantee) · `ripgrep` promoted to runtime dependency, fixing silent fast-path loss on Hub installs — live-verified on the user machine |
| **v1.9.14** | 🧠 `get_memory` local-file parse guard — keyless auto-context records no longer abort reads (hotfix) |
| **v1.9.13** | 🔍 ripgrep-backed regex engine for `grep_files` (in-process WASM prefilter, transparent fallback keeps every hang guard; tool removed in the 14.09 TOOL SWAP → standalone native `ripgrep`) · `executedTool` ground-truth stamp on all tool results · Tier-1 dead-code removal (~90 KB) |
| **v1.9.12** | 🆕 `pattern_scan` recursive content search (unsafe regex auto-demotes to literal; 256 KB / 10k-line hard caps) · puppeteer `connected` property-read fix · dead-file removal — full MD docs sync |
| **v1.9.10** | 🔧 OOM-hardening suite: bounded web/RAG reads, chunking fixed-point termination, `rag_web_content` dedup — plugin-host heap is now safe under poison payloads |
| **v1.9.9** | ⏱️ Deadline-capped `grep_files` (partial results + `aborted` flag) · AutoTracker token deltas fire thresholds *inside* long tool chains · live `chat used ≈ N tok` DELTA log |
| **v1.9.8** | 🔒 Explicit project registration only · hang prevention (`max_depth`, line caps) · Step-0.7 keyword detection + lazy registry sync kills the "project not found" loop |
| **v1.9.7** | 💾 Crash-resilient atomic writes everywhere — randomized temp filenames, rollback-on-failure, zero blocking I/O |
| **v1.9.5–6** | 🧠 Graphify-inspired intelligence: confidence-tagged results, hub-exclusion clustering, cluster-aware tool priority · `shell:true` deprecation eliminated |
| **v1.8.x** | 🛡️ 3-layer line-edit guardrails · SDK v1.x token-counting accuracy (matches sidebar within <0.3%) · declarative registry refactor (~80 lines of if/else → 20-entry registry) |

---

## Core Dependencies

`@lmstudio/sdk` ^2.1.0 · `puppeteer` ^24 · `isomorphic-git` ^1.38 · `sharp` ^0.35.3 · `tesseract.js` ^7 · `pdf-parse` / `mammoth` / `xlsx` (document pipeline) · `ripgrep` ^0.3.1 (WASM regex engine, lazy-loaded) · `@dqbd/tiktoken` (ContextGuard) · `zod` (runtime validation)

---

## License

**MIT** — free to use, modify, ship. See [LICENSE](LICENSE).

---

*AI Toolbox is an all-in-one LM Studio plugin and AI agent toolkit for local LLMs: safe file tools, hang-proof codebase search, background builds, headless browser automation, Git & GitHub workflows, OCR, data visualization, local semantic RAG over PDF/DOCX/XLSX, cross-project memory, self-managing context windows — 124 ready-made tool calls your model can use with zero glue code.*
