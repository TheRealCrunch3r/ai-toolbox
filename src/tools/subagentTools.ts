/**
 * DELEGATE_TASK (22.12, Subagents-Arc — implements SUBAGENTS.md §7): the single public entry point into the
 * subagent runtime. The MAIN chat calls delegate_task(task) and receives a synchronous, self-contained answer from
 * an isolated child chat that runs its own act() loop against an ALLOWLISTED tool subset (§6 security model lives
 * in utils/subagentRuntime.ts — this file is only the thin, honest envelope around it).
 *
 * DESIGN INVARIANTS (locked, MVP per §10):
 * - SYNC: the implementation awaits the full child run before returning — NO background jobs, NO fire-and-forget
 *   (the background-job family is hard-forbidden inside the child, and delegate_task exposes nothing async itself).
 * - LATE-BOUND TOOL POOL: the candidate tool set is the provider's last-built instrumented set, pushed in via
 *   setLastBuiltToolSet() from toolsProvider AFTER config gating (so subagents can only ever see tools the user
 *   actually exposed). An empty pool = honest error, never a silent no-tools run.
 * - RECURSION LOCKOUT: even if this tool somehow appears in the pool, the runtime guard denies 'delegate_task'
 *   inside any child run (defense in depth — the lockout is enforced in subagentRuntime, not merely by omission).
 * - READ-ONLY DEFAULT: no `tools` argument → default read-only subset; writes only via explicit allow_writes:true.
 *   The explicit `tools` list is NOT a bypass: names outside the read-only set (including unclassified tools such
 *   as apply_patch/restore_from_bak) are granted only with allow_writes:true; forbidden names are always stripped.
 * - ENVELOPE: {success:true,data:{...}} / {success:false,error} per the memoryRecallTool convention — truncation,
 *   denials and invalid-request counts are REPORTED, never swallowed (§9 honest reporting).
 *
 * NOTE: deliberately NO cross-tool imports (25.09/11.09 jest precedent) — the pool arrives by injection only.
 */

import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';

import type { PluginConfig } from '../config.js';
import { resolveSummaryModel } from '../config.js';
import { runSubagent } from '../utils/subagentRuntime.js';

// ── Late-bound tool pool (injected by toolsProvider after the config gate runs) ───────────────────────────────

let _lastBuiltToolSet: Tool[] = [];

/** Production wiring seam: toolsProvider pushes its final instrumented set here after every rebuild, so a child
 *  run can only ever draw from tools the user actually exposed (never from a pre-gate registry). */
export function setLastBuiltToolSet(tools: Tool[]): void {
  _lastBuiltToolSet = Array.isArray(tools) ? [...tools] : [];
}

/** Read-back for tests/diagnostics. */
export function __getSubagentToolPoolSize(): number {
  return _lastBuiltToolSet.length;
}

// ── Tool factory ──────────────────────────────────────────────────────────────────────────────────────────────

export function registerSubagentTools(config: PluginConfig): Tool[] {
  const defaultMaxIterations = Number.isFinite(config.subagentsMaxIterations) && config.subagentsMaxIterations > 0
    ? config.subagentsMaxIterations
    : 10;
  const defaultTimeoutMs = Number.isFinite(config.subagentsTimeoutMs) && config.subagentsTimeoutMs > 0
    ? config.subagentsTimeoutMs
    : 120000;

  const tools: Tool[] = [];

  tools.push(tool({
    name: 'delegate_task',
    description: `Delegate ONE self-contained task to an isolated subagent that runs its own tool loop and returns a single final answer.

WHEN TO USE:
• A task needs many exploratory tool calls (searching files, reading docs, web lookups) whose intermediate output would bloat THIS chat
• You want a summarized result, not the raw tool trace

CONSTRAINTS (by design):
• The subagent is READ-ONLY by default — writes only when allow_writes=true; the "tools" list cannot bypass this
• It cannot spawn further subagents or run background commands (hard-forbidden)
• It runs synchronously: this call blocks until the answer is ready (bounded by max_iterations and a wall-clock timeout — timeout_ms may raise or lower the config default for this call)
• "tools" is an ALLOWLIST of exact tool names; non-read-only names are only granted with allow_writes=true, and forbidden names (delegate_task, run_*, delete_*…) are always stripped`,
    parameters: {
      task: z.string().min(1).describe('The single self-contained task instruction for the subagent (include all context it needs — it cannot see this chat)'),
      system_prompt: z.string().optional().describe('Optional system prompt for the child; a focused read-only-subagent default is used when omitted'),
      tools: z.array(z.string().min(1)).max(64).optional().describe('Optional ALLOWLIST of exact tool names the child may call; omit for the default read-only subset. Read-only names are always granted; write/unclassified names require allow_writes=true; forbidden names (delegate_task, run_*, delete_*…) are always stripped. Stripped names are reported in the result note.'),
      model: z.string().optional().describe('Optional model key for the child run; omit/empty = the current chat model'),
      max_iterations: z.number().int().min(1).max(50).optional().describe('Max prediction rounds for the child loop (default from plugin config)'),
      // Review fix 3 (24.12): per-call wall-clock override. The config default was captured once at registration
      // and no caller could raise it — a large max_iterations could never fit inside the default 120s cap, so big
      // delegations were silently truncated. Bounds: 1s floor (no instant-abort footgun), 600s ceiling (no forever-run).
      timeout_ms: z.number().int().min(1000).max(600000).optional().describe('Wall-clock timeout for THIS run in ms (1000–600000); omit = config default (subagentsTimeoutMs). Raise it together with max_iterations — a larger round budget cannot fit inside a smaller wall clock.'),
      allow_writes: z.boolean().optional().describe('Allow write-capable tools into the child allowlist (default false — read-only)'),
    },
    implementation: async ({ task, system_prompt, tools: allowlist, model, max_iterations, allow_writes, timeout_ms }: {
      readonly task: string;
      readonly system_prompt?: string;
      readonly tools?: string[];
      readonly model?: string;
      readonly max_iterations?: number;
      readonly allow_writes?: boolean;
      readonly timeout_ms?: number;
    }) => {
      // Honest failure when the provider has not (yet) pushed its pool — a child with an empty tool set would
      // just waste a model round, and pretending success would hide the wiring problem.
      if (_lastBuiltToolSet.length === 0) {
        return { success: false as const, error: 'delegate_task is unavailable right now: the tool provider has not published a tool pool yet (registration race or empty provider). Retry after the next chat turn.' };
      }

      try {
        const run = await runSubagent({
          task,
          systemPrompt: system_prompt,
          candidateTools: _lastBuiltToolSet,
          // Caller's explicit model wins; otherwise the config default (subagentsModel) — with the UI dropdown
          // sentinel '__current__' normalized back to '' (current chat model) via the established resolver
          // (BUG_REPORT 22.12: the literal previously reached llm.model() and threw).
          model: model && model.length > 0 ? model : resolveSummaryModel(config.subagentsModel),
          maxIterations: max_iterations ?? defaultMaxIterations,
          timeoutMs: timeout_ms ?? defaultTimeoutMs, // Review fix 3 (24.12): per-call override wins; config default otherwise
          allowWrites: allow_writes === true,
          requestedTools: allowlist,
        });
        // §9: a run that could not even start (model resolution failure) comes back as an honest error result,
        // not as success with null content.
        if (run.error) {
          return { success: false as const, error: `Subagent run failed: ${run.error}` };
        }
        return {
          success: true as const,
          data: {
            task,
            result: run.result,
            iterations: run.iterations,
            tool_calls: run.toolCalls,
            denied_tool_calls: run.deniedToolCalls,
            invalid_tool_calls: run.invalidToolCalls,
            truncated: run.truncated ?? false,
            timed_out: run.timedOut ?? false,
            elapsed_seconds: run.elapsedSeconds,
            ...(run.note ? { note: run.note } : {}),
          },
        };
      } catch (err) {
        // §9 honest reporting: model resolution failures (unknown key), abort races and SDK errors surface as
        // {success:false,error} — never as a fake empty answer.
        const message = err instanceof Error ? err.message : String(err);
        return { success: false as const, error: `Subagent run failed: ${message}` };
      }
    },
  }));

  return tools;
}