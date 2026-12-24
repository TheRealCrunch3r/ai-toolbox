/**
 * SUBAGENT RUNTIME (22.12, Subagents-Arc — implements SUBAGENTS.md §5–§7): the synchronous execution core behind
 * delegate_task(). Runs an ISOLATED child chat (system + single user message) through `model.act(chat, tools, opts)`
 * — the ONLY documented SDK path for tool-using execution (§2; the raw HTTP `tools` param on
 * /v1/chat/completions is deprecated and MUST NOT be used here).
 *
 * SECURITY MODEL (§6, locked):
 * - ALLOWLIST, NOT BLACKLIST: a tool call proceeds ONLY when its name is in the computed effective allowlist AND is
 *   not in the hard-forbidden set. Everything else is denied inside `guardToolCall` with an explicit reason (the
 *   reason goes back to the model as the tool result; deny() does NOT interrupt `.act` — verified against the
 *   installed d.ts, GuardToolCallController.deny doc).
 * - RECURSION LOCKOUT: delegate_task itself and the whole background-job family are in SUBAGENT_FORBIDDEN_TOOLS, so
 *   a subagent can never spawn another subagent or a detached job — enforced HERE (defense in depth), independent of
 *   which tool objects the caller happened to pass in.
 * - READ-ONLY DEFAULT: the default subset is SUBAGENT_READONLY_TOOLS; write tools join ONLY with an explicit
 *   allowWrites:true (§7). Existing path/URL/command gates inside the underlying tools stay active — this runtime
 *   adds a gate, it never removes one.
 * - LIMITS (§6): maxPredictionRounds (iterations), timeout via AbortController+signal, and a module-level
 *   concurrency semaphore (subagentsMaxConcurrent) — all three are enforced per run.
 *
 * HONEST REPORTING (§9): the final answer is captured from the LAST onPredictionCompleted(predictionResult).content
 * — ActResult carries NO content (verified: { rounds, totalExecutionTimeSeconds } only). handleInvalidToolRequest
 * reports parse failures back to the model AND counts them, so a model that is not actually trainedForToolUse shows
 * up as invalidToolCalls in the returned data instead of silently degrading.
 *
 * TEST SEAMS: setSubagentClient() (production wiring at boot) and __setSubagentTestOverrides() (hermetic act-stub
 * injection — the G3 precedent from memoryRecallTool). Production never sets the overrides.
 */

import type { Tool, LMStudioClient } from '@lmstudio/sdk';
import { SUMMARY_MODEL_CURRENT_CHAT } from '../config.js';
import { AsyncLocalStorage } from 'node:async_hooks';

// BUG #2 FIX (22.12): execution-context signal. AsyncLocalStorage — NOT a module-level counter — so subagent
// tool payloads are never booked into the MAIN chat's turn delta, and parallel tool calls from OTHER chats
// during a run window are never misattributed. Consumed by the toolsProvider wrapper guard.
const subagentRunStorage = new AsyncLocalStorage<true>();

/** True while inside a subagent act() await chain (wrapper guard in toolsProvider consumes this). */
export function isRunningInSubagent(): boolean {
  return subagentRunStorage.getStore() === true;
}

// ── Structural SDK shapes (types that are NOT exported from @lmstudio/sdk — mirrored, not imported) ────────────

/** Structural mirror of the SDK's non-exported GuardToolCallController (d.ts L3265, `declare class` without export).
 *  Only the members this runtime uses are declared; the guard signature in LLMActBaseOpts supplies the real object. */
export interface GuardToolCallControllerLike {
  toolCallRequest: { name: string; arguments?: Record<string, unknown> };
  allow: () => void;
  deny: (reason?: string) => void;
}

/** Minimal model-handle view of what this runtime needs from client.llm.model() — act() plus nothing else. The
 *  test seam returns objects shaped like this; production returns the real SDK handle. */
export interface SubagentModelHandleLike {
  act(chat: unknown, tools: Tool[], opts?: unknown): Promise<{ rounds: number; totalExecutionTimeSeconds: number }>;
}

/** Minimal client view — llm.model(key?) is the only hop used. Duck-typed so harness stubs stay possible. */
export interface SubagentClientLike {
  llm: {
    model(modelKey: string): Promise<SubagentModelHandleLike>;
    model(): Promise<SubagentModelHandleLike>;
  };
}

// ── Public result shape (§7 data payload) ───────────────────────────────────────────────────────────────────────

export interface SubagentRunResult {
  /** Final assistant text from the LAST onPredictionCompleted — null when the run produced no prediction. */
  result: string | null;
  /** Prediction rounds actually executed (onRoundStart count). */
  iterations: number;
  /** Tool calls the guard ALLOWED (denied calls are counted separately). */
  toolCalls: number;
  /** Tool calls the guard DENIED (not in allowlist, or hard-forbidden). */
  deniedToolCalls: number;
  /** Tool calls whose request the model could not produce in parseable form (§9 trainedForToolUse risk). */
  invalidToolCalls: number;
  /** True when the run hit maxPredictionRounds or the timeout abort — the answer may be partial. */
  truncated?: boolean;
  /** Optional human note explaining truncation/denials. */
  note?: string;
  /** Wall-clock seconds reported by the SDK (ActResult.totalExecutionTimeSeconds). */
  elapsedSeconds: number;
  /** True when the AbortController fired (timeout) — distinct from a clean round-cap. */
  timedOut?: boolean;
  /** Set when the run could not even start (e.g. model resolution failed). §9: reported as an honest
   *  error result instead of a raw throw; result stays null and all counters are zero in that case. */
  error?: string;
}

// ── Tool subsets (§6) ───────────────────────────────────────────────────────────────────────────────────────────

/** DEFAULT read-only subset the subagent may call when the caller names no explicit `tools` list. */
export const SUBAGENT_READONLY_TOOLS: readonly string[] = [
  'list_directory',
  'read_file',
  'read_file_chunked',
  'get_file_metadata',
  'find_files',
  'fuzzy_find_local_files',
  'ripgrep',
  'pattern_scan',
  'file_diff',
  'directory_tree',
  'analyze_project',
  'git_status',
  'git_diff',
  'git_log',
  'git_blame',
  'web_search',
  'wikipedia_search',
  'fetch_web_content',
  'memory_recall',
  'search_context',
  'get_context_memory',
  'context_summary',
  'search_sessions',
  'get_session_summary',
  'list_sessions',
  'rag_query_vector',
  'text_transform',
  'text_extract',
  'read_document',
  'http_get_json',
  'list_skills',
  'load_skill',
];

/** Write-capable tools — join the allowlist ONLY when the caller passes allowWrites:true (§7). */
export const SUBAGENT_WRITE_TOOLS: readonly string[] = [
  'save_file',
  'replace_text_in_file',
  'insert_at_line',
  'append_file',
  'make_directory',
  'move_file',
  'copy_file',
  'git_add',
  'git_commit',
  'save_memory',
  'track_important_event',
  'save_session_summary',
];

/** HARD-FORBIDDEN in ANY subagent run — recursion lockout (delegate_task), detached jobs, and arbitrary code
 *  execution. The guard denies these EVEN IF a caller-supplied `tools` list names them (§6: recursion forbidden). */
export const SUBAGENT_FORBIDDEN_TOOLS: readonly string[] = [
  'delegate_task',
  'run_background_command',
  'check_background_command',
  'cancel_background_command',
  'run_javascript',
  'run_python',
  'execute_command',
  'run_in_terminal',
  'run_powershell',
  'run_tests',
];

/** Prefix families that are ALWAYS denied regardless of the explicit list (destructive / detached surface). */
const FORBIDDEN_NAME_PREFIXES: readonly string[] = ['delete_', 'clear_'];

/** True when a tool name must NEVER run inside a subagent — explicit set or destructive prefix family. */
export function isForbiddenSubagentTool(name: string): boolean {
  if (SUBAGENT_FORBIDDEN_TOOLS.includes(name)) return true;
  return FORBIDDEN_NAME_PREFIXES.some(p => name.startsWith(p));
}

export interface EffectiveAllowlist {
  /** The granted tool names. */
  allow: Set<string>;
  /** Requested names that were NOT granted: forbidden strips + write/unclassified names when allowWrites is false. */
  stripped: string[];
}

/** Effective allowlist for a run: an explicit caller list wins, otherwise the default read-only subset (plus write
 *  tools only when allowWrites is true). Security tightening (review 22.12): the explicit list is NOT an escape
 *  hatch around allow_writes — every name outside SUBAGENT_READONLY_TOOLS (write tools AND unclassified tools such
 *  as apply_patch/restore_from_bak/gh_push) is granted only when allowWrites is true. Forbidden names are always
 *  stripped first, so a model-supplied `tools` array can never widen past the recursion lockout either. Stripped
 *  names are returned for the run note (§9 honest reporting). */
export function computeEffectiveAllowlist(params: { allowWrites?: boolean; requestedTools?: string[] }): EffectiveAllowlist {
  const allow = new Set<string>();
  const stripped: string[] = [];
  const strip = (name: string) => { if (!stripped.includes(name)) stripped.push(name); };
  if (params.requestedTools && params.requestedTools.length > 0) {
    for (const name of params.requestedTools) {
      if (isForbiddenSubagentTool(name)) { strip(name); continue; }
      if (params.allowWrites === true || SUBAGENT_READONLY_TOOLS.includes(name)) {
        allow.add(name);
      } else {
        strip(name); // write or unclassified name without the flag — the read-only default is not bypassable
      }
    }
    return { allow, stripped };
  }
  for (const n of SUBAGENT_READONLY_TOOLS) allow.add(n);
  if (params.allowWrites === true) {
    for (const n of SUBAGENT_WRITE_TOOLS) allow.add(n);
  }
  return { allow, stripped };
}

/** Filter a candidate tool pool down to the allowlist (forbidden stripped). This is the tool set actually handed to
 *  model.act(); the runtime guard is the second, independent enforcement layer. */
export function buildSubagentToolSubset(candidateTools: Tool[], allowlist: Set<string>): Tool[] {
  return candidateTools.filter(t => allowlist.has(t.name) && !isForbiddenSubagentTool(t.name));
}

// ── Client injection (production wiring) ────────────────────────────────────────────────────────────────────────

let _client: LMStudioClient | null = null;

/** TEST-ONLY + boot-wiring seam. Production sets this once from the env-var client (index.ts pattern); tests use
 *  __setSubagentTestOverrides instead. Passing null clears it. */
export function setSubagentClient(client: LMStudioClient | null): void {
  _client = client;
}

/** Read-back for diagnostics/tests. */
export function __getSubagentClient(): LMStudioClient | null {
  return _client;
}

// ── Concurrency semaphore (§6 maxConcurrent) ────────────────────────────────────────────────────────────────────

let _maxConcurrent = 2;
let _active = 0;
const _waiters: Array<() => void> = [];

/** Config-driven ceiling (subagentsMaxConcurrent). Clamped to >= 1. */
export function setSubagentMaxConcurrent(n: number): void {
  _maxConcurrent = Math.max(1, Math.floor(n) || 1);
  // Wake any excess waiters if the ceiling was raised.
  while (_active < _maxConcurrent && _waiters.length > 0) {
    const next = _waiters.shift();
    if (next) { _active++; next(); }
  }
}

function makeReleaser(): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    _active--;
    // Review fix 4 (24.12): hand a queued waiter the freed slot ONLY while still under the CURRENT ceiling —
    // a lowered config (setSubagentMaxConcurrent mid-run) must not keep admitting above the new cap. When the
    // release drops _active below a lowered ceiling, one waiter is woken here; a later raise is covered by
    // setSubagentMaxConcurrent's wake loop.
    if (_active < _maxConcurrent && _waiters.length > 0) {
      const next = _waiters.shift();
      // The waking releaser transfers the slot to the waiter — hand over the count with the wake-up call,
      // otherwise the waiter's eventual release() decrements a slot it never owned (underflow to -1).
      if (next) { _active++; next(); }
    }
  };
}

/** Acquire a concurrency slot; resolves with its releaser. FIFO among waiters. */
async function acquireConcurrencySlot(): Promise<() => void> {
  if (_active < _maxConcurrent) {
    _active++;
    return makeReleaser();
  }
  await new Promise<void>(resolve => { _waiters.push(resolve); });
  // The waking releaser already incremented _active for us.
  return makeReleaser();
}

/** Diagnostics/test read-back. */
export function __getSubagentActiveCount(): number {
  return _active;
}

// ── Hermetic test overrides (G3 precedent) ──────────────────────────────────────────────────────────────────────

interface SubagentTestOverrides {
  /** Replaces client.llm.model() resolution — returns a stub handle whose act() the test fully controls. */
  modelFactory?: (modelKey: string | undefined) => Promise<SubagentModelHandleLike> | SubagentModelHandleLike;
}

let _overrides: SubagentTestOverrides | undefined;

/** TEST-ONLY seam. Production never calls this. */
export function __setSubagentTestOverrides(overrides?: SubagentTestOverrides): void {
  _overrides = overrides;
}

/** Strip the host's internal reasoning-separator marker if it leaks into prediction content. Observed leaking
 *  into captured subagent results on 22.12 (§9 hygiene). Origin is host-side; the strip here is defensive. */
const REASONING_MARKER_RE = /__LM_STUDIO_INTERNAL_LSEP[A-Z_]*END_[0-9a-f]+__/g;
function stripReasoningMarker(text: string): string {
  return text.replace(REASONING_MARKER_RE, '').trimEnd();
}

// ── The run itself (§5 flow) ────────────────────────────────────────────────────────────────────────────────────

const DEFAULT_MAX_ITERATIONS = 10;
const DEFAULT_TIMEOUT_MS = 120000;

/** Resolve the model handle: test override first, then the injected client. Empty/undefined modelKey → current
 *  chat model via the no-arg overload (§6: never hardcode 'current-model'). Defense in depth (BUG_REPORT 22.12):
 *  the UI dropdown sentinel '__current__' is treated exactly like empty here too, so the literal can never reach
 *  llm.model() and throw "Cannot find a model with path". */
async function resolveModelHandle(modelKey: string | undefined): Promise<SubagentModelHandleLike> {
  const key = modelKey && modelKey.length > 0 && modelKey !== SUMMARY_MODEL_CURRENT_CHAT ? modelKey : undefined;
  if (_overrides?.modelFactory) {
    return await _overrides.modelFactory(key);
  }
  if (!_client) {
    throw new Error(
      'Subagent runtime has no LM Studio client. The plugin must wire one via setSubagentClient() at boot ' +
      '(env-var client pattern from index.ts).',
    );
  }
  const clientView = _client as unknown as SubagentClientLike;
  return key ? await clientView.llm.model(key) : await clientView.llm.model();
}

export interface RunSubagentParams {
  /** The task instruction — becomes the single user message. */
  task: string;
  /** Optional child system prompt; a default read-only-subagent preamble is used when omitted. */
  systemPrompt?: string;
  /** Full candidate tool pool (e.g. the last-built provider tool set); filtered to the allowlist here. */
  candidateTools: Tool[];
  /** Model key override; empty/undefined/'__current__' → current chat model (sentinel never reaches llm.model()). */
  model?: string;
  /** Prediction-round cap (maxPredictionRounds). Default 10. */
  maxIterations?: number;
  /** Wall-clock cap in ms (AbortController). Default 120000. */
  timeoutMs?: number;
  /** Allow write tools into the allowlist (§7). Default false. */
  allowWrites?: boolean;
  /** Explicit caller-supplied allowlist (names); forbidden entries stripped, non-read-only names require
   *  allowWrites:true, defaults replaced. Stripped names are reported in the run note. */
  requestedTools?: string[];
}

const DEFAULT_SYSTEM_PROMPT = [
  'OUTPUT DISCIPLINE: your final reply must contain ONLY the requested result — no scratchpad, no raw file dumps, no step-by-step enumeration; respect any requested output format and length strictly.',
  'You are a focused subagent working on a single delegated task.',
  'You have access to a restricted set of read-only tools (plus writes only if explicitly enabled).',
  'Use the minimum tool calls needed. Do not attempt to spawn other subagents or run background jobs.',
  'When you have the answer, respond with plain text — no further tool calls.',
].join(' ');

export async function runSubagent(params: RunSubagentParams): Promise<SubagentRunResult> {
  const maxIterations = Math.max(1, Math.floor(params.maxIterations ?? DEFAULT_MAX_ITERATIONS));
  const timeoutMs = Math.max(1, Math.floor(params.timeoutMs ?? DEFAULT_TIMEOUT_MS));
  const allowWrites = params.allowWrites === true;

  // 1. Compute allowlist + the tool set actually offered to the model.
  const { allow: allowlist, stripped: strippedTools } = computeEffectiveAllowlist({ allowWrites, requestedTools: params.requestedTools });
  const tools = buildSubagentToolSubset(params.candidateTools, allowlist);

  // Review fix 2 (24.12): enforce the "never a silent zero-tools run" invariant POST-FILTER, not just on the raw
  // pool (subagentTools.ts checks the pool, not the intersection). When the allowlist matches nothing in the
  // exposed pool — the caller named tools the user never exposed, or every requested tool is write-gated — the
  // child would run with zero tools and burn its whole budget emitting text. Honest error, returned BEFORE any
  // concurrency slot or model resolution; the delegate_task envelope maps run.error to {success:false}.
  if (tools.length === 0) {
    return {
      result: null,
      iterations: 0,
      toolCalls: 0,
      deniedToolCalls: 0,
      invalidToolCalls: 0,
      elapsedSeconds: 0,
      error: `the effective allowlist matched no tool in the exposed pool (${(params.candidateTools ?? []).length} tool(s) exposed) — the child would run with zero tools. Name tools that exist in the pool, or expose the needed tools first.`,
    };
  }

  // 2. Concurrency slot (§6 maxConcurrent).
  const release = await acquireConcurrencySlot();

  // 3. Per-run AbortController + timeout timer (§6 timeoutMs).
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  // Node: keep the process from lingering on this timer alone.
  if (typeof timer === 'object' && timer !== null && 'unref' in timer && typeof (timer as { unref?: () => void }).unref === 'function') {
    (timer as { unref?: () => void }).unref?.();
  }

  // 4. Run counters / capture slots.
  let iterations = 0;
  let allowedCalls = 0;
  let deniedCalls = 0;
  let invalidCalls = 0;
  let lastContent: string | null = null;
  let lastCompletedRound = -1; // highest roundIndex that delivered a completed prediction
  let lastToolCallRound = -1; // highest roundIndex whose prediction requested tool calls (guardToolCall fired)
  const denials: string[] = [];
  // Own wall clock as fallback: on timeout act() rejects, so ActResult.totalExecutionTimeSeconds never arrives
  // and the SDK-reported elapsed would dishonestly read 0 (§9).
  const startedAtMs = Date.now();

  try {
    let handle: SubagentModelHandleLike;
    try {
      handle = await resolveModelHandle(params.model);
    } catch (resolveError) {
      // §9: a model-resolution failure (unknown key, missing client) comes back as an honest error result
      // instead of a raw SDK throw. The finally block below still releases the concurrency slot.
      return {
        result: null,
        iterations: 0,
        toolCalls: 0,
        deniedToolCalls: 0,
        invalidToolCalls: 0,
        elapsedSeconds: Math.round(Date.now() - startedAtMs) / 1000,
        error: resolveError instanceof Error ? resolveError.message : String(resolveError),
      };
    }

    // 5. The child chat (§5): system + single user message. ChatMessageInput shapes verified against d.ts L1143.
    const chat: Array<{ role: 'system' | 'user'; content: string }> = [
      {
        role: 'system',
        // Budget clause (debug 22.12): the child gets no proactive limit feedback during the loop, so tell it up
        // front — reserve the final round for a report instead of burning every round on exploration.
        content:
          (params.systemPrompt && params.systemPrompt.length > 0 ? params.systemPrompt : DEFAULT_SYSTEM_PROMPT) +
          ` Budget: at most ${maxIterations} prediction rounds — reserve your final round for a complete written report; never end a round on an unanswered tool call.`,
      },
      { role: 'user', content: params.task },
    ];

    // 6. act() opts — every field optional in LLMActBaseOpts (verified). The guard is the security boundary.
    const opts = {
      signal: controller.signal,
      maxPredictionRounds: maxIterations,
      onRoundStart: () => { iterations++; },
      onPredictionCompleted: (predictionResult: { content?: unknown; roundIndex?: number }) => {
        const content = predictionResult?.content;
        if (typeof predictionResult?.roundIndex === 'number') lastCompletedRound = predictionResult.roundIndex;
        if (typeof content === 'string') { lastContent = stripReasoningMarker(content); return; }
        // Robustness: some responses deliver content as an array of parts instead of a flat string —
        // flatten known text-part shapes so the answer is never silently dropped.
        if (Array.isArray(content)) {
          const text = content
            .map(part => (typeof part === 'string' ? part : (part as { text?: unknown } | null | undefined)?.text))
            .filter((p): p is string => typeof p === 'string')
            .join('');
          if (text.length > 0) lastContent = stripReasoningMarker(text);
        }
      },
      guardToolCall: (roundIndex: number, _callId: unknown, ctl: GuardToolCallControllerLike) => {
        // A guarded call means this round's prediction requested tools — track the highest such round so the
        // round-cap heuristic below can tell a tool-call round from a clean text answer (§9 honest reporting).
        if (typeof roundIndex === 'number') lastToolCallRound = Math.max(lastToolCallRound, roundIndex);
        const name = ctl?.toolCallRequest?.name ?? '';
        if (isForbiddenSubagentTool(name)) {
          deniedCalls++;
          denials.push(name);
          ctl.deny(`Tool '${name}' is permanently forbidden inside subagents (recursion lockout / detached jobs / code execution).`);
          return;
        }
        if (!allowlist.has(name)) {
          deniedCalls++;
          denials.push(name);
          ctl.deny(`Tool '${name}' is not in this subagent's allowlist. Allowed: ${[...allowlist].sort().join(', ')}.`);
          return;
        }
        allowedCalls++;
        ctl.allow();
      },
      // §9 honest reporting: parse failures go back to the model AND are counted, never silently swallowed.
      handleInvalidToolRequest: (error: { message?: string }) => {
        invalidCalls++;
        return `Tool call request could not be parsed (${error?.message ?? 'unknown error'}). If this model is not trained for tool use, answer with plain text instead.`;
      },
    };

    let actResult: { rounds?: number; totalExecutionTimeSeconds?: number } | undefined;
    try {
      actResult = await subagentRunStorage.run(true, () => handle.act(chat, tools, opts)); // BUG #2 FIX (22.12): the whole act() await chain runs inside the ALS execution context — child payloads are never booked into the main turn's delta
    } catch (actError) {
      // Timeout path: the SDK may reject the act() promise when the abort signal fires. Instead of throwing,
      // report the partial capture honestly (timedOut + truncated + whatever content was completed) — §9.
      // Anything NOT caused by our own abort propagates to the caller untouched.
      if (controller.signal.aborted) {
        timedOut = true;
      } else {
        throw actError;
      }
    }

    // Round-cap heuristic: onRoundStart counts EVERY round, including a final clean text-only round, so
    // iterations >= cap alone would false-positive on a model that finished exactly on the last allowed
    // round. Flag truncation when the cap was reached AND (the FINAL allowed round never delivered a
    // completed prediction — intermediate content from earlier rounds does not excuse a missing final
    // answer — OR the final completed prediction was a tool-call round: those calls never got an execution
    // round, so lastContent is a mid-loop emission, not a final answer. Without this disjunct a run that
    // dies on a tool-call round at the cap reported truncated:false and shipped a fragment silently.)
    const hitRoundCap =
      iterations >= maxIterations &&
      (lastCompletedRound < maxIterations - 1 || lastToolCallRound >= lastCompletedRound);
    const truncated = timedOut || hitRoundCap;
    const noteParts: string[] = [];
    if (timedOut) noteParts.push(`Run hit the ${timeoutMs}ms timeout — the answer may be partial.`);
    if (hitRoundCap) noteParts.push(`Run reached the ${maxIterations}-iteration cap — the answer may be partial.`);
    if (deniedCalls > 0) noteParts.push(`${deniedCalls} tool call(s) were denied by the allowlist (${[...new Set(denials)].join(', ')}).`);
    if (invalidCalls > 0) noteParts.push(`${invalidCalls} tool call request(s) failed to parse — the model may not be trained for tool use.`);
    if (strippedTools.length > 0) {
      // Split the reason honestly: forbidden names are NEVER grantable (hard lockout), while write/unclassified
      // names are grantable with allow_writes=true. One merged sentence blamed allow_writes for forbidden strips.
      const forbidden = strippedTools.filter(isForbiddenSubagentTool);
      const writeGated = strippedTools.filter(t => !isForbiddenSubagentTool(t));
      const clauses: string[] = [];
      if (forbidden.length > 0) clauses.push(`${forbidden.length} hard-forbidden tool(s) (${forbidden.join(', ')}) — recursion/code-exec lockout, never grantable`);
      if (writeGated.length > 0) clauses.push(`${writeGated.length} write/unclassified tool(s) (${writeGated.join(', ')}) require allow_writes=true`);
      noteParts.push(`${strippedTools.length} requested tool(s) were not granted: ${clauses.join('; ')}.`);
    }

    return {
      result: lastContent,
      iterations,
      toolCalls: allowedCalls,
      deniedToolCalls: deniedCalls,
      invalidToolCalls: invalidCalls,
      truncated: truncated || undefined,
      note: noteParts.length > 0 ? noteParts.join(' ') : undefined,
      elapsedSeconds: typeof actResult?.totalExecutionTimeSeconds === 'number'
        ? actResult.totalExecutionTimeSeconds
        : Math.round((Date.now() - startedAtMs)) / 1000, // wall-clock fallback (timeout path has no ActResult)
      timedOut: timedOut || undefined,
    };
  } finally {
    clearTimeout(timer);
    release();
  }
}