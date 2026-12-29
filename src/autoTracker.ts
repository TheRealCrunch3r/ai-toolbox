/**
 * Auto-Tracking Module (Refactored with Finite State Machine)
 * 
 * Automatically detects and tracks important events in conversation:
 * - Decisions ("I decided", "conclusion")
 * - Completions ("successfully completed", "finished")
 * - Error fixes ("fixed the bug", "resolved")
 * 
 * Runs silently in background when enabled. Detected actions are buffered in-memory
 * and flushed to persistent context storage either:
 * 1. Automatically when token threshold is reached (with user confirmation prompt)
 * 2. Manually via flushActionsToMemory() if needed
 */

import { z } from 'zod';
// UNIFIED LANGUAGE v2 (step 4, 27.10): pure helpers + the English bundle for the identity-based locale probe below —
// extensionless relative imports mirror src/locales/index.ts's own convention; jest transpiles this file directly to CJS
// require('./locales/en') → resolves to en.ts without any moduleNameMapper entry (verified: no locales-mapper entry exists).
import { fillTemplate, getRuntimeTexts } from './locales';
import type { RuntimeTexts } from './locales/types.js'; // type-only — erased at runtime (RC#4-avoidance: never jest-resolved)
// Type-only ARC-C view of the canonical session-summary record (owner request 05.12): erased at runtime, so it adds NO
// module edge and is never Jest-resolved — same RC#4 pattern as the RuntimeTexts import above.
import type { SessionSummaryData } from './tools/contextManagementTools.js'; // type-only — erased at runtime (RC#4-avoidance: never jest-resolved)
import { persistGeneratedSessionSummary } from './sessionSummaryPersist.js';

// ==================== CONSTANTS ====================

/** Fixed token overhead added by ContextGuard.countTokens() for BOS/system structure */
const CONTEXT_GUARD_OVERHEAD = 8;
// 🔹 F2 (17.09 D-1 fix): re-fire hysteresis floor for guardMidLoopThreshold() — after a mid-loop save, only re-fire
// once usage has grown by at least this much SINCE that save. Previously ANY growth past the guarded level
// re-fired (~14 full checkpoint saves in one 17.09 session; each = disk write + new persistent context entry).
// Floor = the LARGER of the two bounds below; the FIRST threshold crossing after a reset still fires immediately.
const MID_LOOP_HYSTERESIS_MIN_TOKENS = 4096; // est tokens — absolute floor for any model context size
const MID_LOOP_HYSTERESIS_CTX_FRACTION = 0.05; // or 5% of the model context window, whichever is larger

// 🔹 FIX-A-RACE (13.12, owner GO): quiet window for guardMidLoopThreshold() after a continuity predict dies on the
// engine's "Context size has been exceeded" error — prevents instant re-fire of the same doomed full-transcript
// predict against a saturated KV cache (incident 21:05). Time-based, survives _midLoopGuardedAt resets.
const MID_LOOP_OVERFLOW_BACKOFF_MS = 120_000; // 2 minutes

/** Maximum buffer size before forced auto-flush (safety cap) */
const MAX_BUFFER_SIZE = 50;

// 🔹 P1 Optimization #3: Conditional logging to reduce stderr I/O in production
const DEBUG_MODE = !!process.env.AI_TOOLBOX_DEBUG;

function debugLog(...args: unknown[]): void {
  if (DEBUG_MODE) console.log('[AutoTracker]', ...args);
}

// ==================== FSM TYPES ====================

/**
 * Finite State Machine states for AutoTracker's checkpoint flow.
 * Replaces boolean flags (`lastTokenThresholdCheck`) with explicit, traceable state transitions.
 */
export enum AutoTrackState {
  /** Normal operation — threshold not reached this session */
  IDLE = 'IDLE',
  /** Threshold hit, warning generated, awaiting user reply (YES/NO) */
  THRESHOLD_REACHED = 'THRESHOLD_REACHED',
  /** User replied YES to checkpoint prompt; processing save */
  CONFIRMED = 'CONFIRMED',
  /** User replied NO to checkpoint prompt; will reset for next session */
  DECLINED = 'DECLINED',
}

/** Records a state transition for debugging/audit trails */
export interface AutoTrackTransition {
  from: AutoTrackState;
  to: AutoTrackState;
  reason?: string;
  timestamp: number;
}

// ==================== TYPES ====================

export interface IContextStorage {
  addEntry(entry: unknown): Promise<void>;
}

// ==================== ARC-C FULL-SUMMARY VIEWS (owner request 05.12) ====================

/** Structural view of the ContextGuard's Arc-C continuity generator — deliberately structural (method shorthand, no
 * extends) so the real ContextGuard stays assignable WITHOUT importing contextGuard.js here: a static import would close
 * the RC#4-class cycle (contextGuard → autoTracker). Messages are typed structurally because ContextMessage is a private
 * module-local alias in contextGuard.ts (not exported); the generator only reads role/content-like fields. */
export interface ContinuityGuardView {
  generateSessionContinuity?(
    messagesToSummarize: ReadonlyArray<Record<string, unknown>>,
    opts?: { fallbackModelId?: string },
  ): Promise<SessionSummaryData | null>;
  /** 🔹 REVIEW FIX (2026-12-16, FINDING 3): read-and-clear overflow probe — the real ContextGuard exposes this so
   *  the resolve-never-throws generator can still signal engine context-overflow. Optional in the structural view:
   *  hermetic mocks without it simply skip the null+marker backoff arm (thrown-error path stays independent). */
  wasLastContinuityOverflow?(): boolean;
}

/** Caller-side wiring for auto-checkpoint triggers: the live turn's messages + model id exist ONLY at trigger sites. */
export interface AutoCheckpointFullSummaryOpts {
  fullSummaryMessages?: ReadonlyArray<Record<string, unknown>>;
  fallbackModelId?: string;
  /** 28.12: caller supplied an absolute post-offload measured base (delta intentionally 0) — evaluate on the cumulative alone instead of short-circuiting on delta <= 0. */
  zipperEffective?: boolean;
}

export const AutoTrackConfigSchema = z.object({
  // 🔹 REVIEW FIX (16.12, LOW — default contradiction): this default was `false` while the constructor default AND
  // config.ts DEFAULT_CONFIG were `true` — a config parsed through THIS schema silently disabled auto-tracking.
  // Aligned to the constructor value (source of truth; pinned by tests/autoTracker.test.ts "undefined/null config
  // values with defaults" → autoTrackingEnabled === true).
  autoTrackingEnabled: z.boolean().default(true),
  autoTrackTokenThreshold: z.number().min(10).max(100).default(75),
  autoTrackDecisions: z.boolean().default(true),
  autoTrackCompletions: z.boolean().default(true),
  autoTrackErrors: z.boolean().default(true),
  autoSummaryInterval: z.number().min(10).max(200).default(50),
});

export type AutoTrackConfig = z.infer<typeof AutoTrackConfigSchema>;

export interface AutoTrackAction {
  type: 'decision' | 'completion' | 'error_fix';
  content: string;
  originalMessage: string;
  confidence: number; // 0-1 match confidence
}

export interface TrackResult {
  tracked: boolean;
  action?: AutoTrackAction;
  message?: string;
}

// ==================== PATTERN DEFINITIONS ====================

const DECISION_PATTERNS = [
  { pattern: /decided\s+(to|upon)/i, weight: 0.9 },
  { pattern: /conclusion[:\s]+/i, weight: 0.85 },
  { pattern: /final\s+decision/i, weight: 0.9 },
  { pattern: /going\s+with/i, weight: 0.7 },
  { pattern: /settled\s+on/i, weight: 0.75 },
  { pattern: /chose\s+to/i, weight: 0.7 },
];

const COMPLETION_PATTERNS = [
  { pattern: /successfully\s+(completed|finished)/i, weight: 0.9 },
  { pattern: /done\s+with/i, weight: 0.6 },
  { pattern: /completed\s+the/i, weight: 0.75 },
  { pattern: /finished\s+implementing/i, weight: 0.8 },
  { pattern: /implementation\s+complete/i, weight: 0.85 },
];

const ERROR_FIX_PATTERNS = [
  { pattern: /fixed\s+(the|a)/i, weight: 0.8 },
  { pattern: /resolved\s+the/i, weight: 0.8 },
  { pattern: /bug\s+fix/i, weight: 0.75 },
  { pattern: /error.*solved/i, weight: 0.7 },
  { pattern: /issue\s+(resolved|addressed)/i, weight: 0.75 },
];

// ==================== AUTO-TRACKER CLASS (FSM) ====================

export class AutoTracker {
  private config: AutoTrackConfig;
  private messageCount = 0;
  private readonly MIN_CONFIDENCE = 0.6; // Minimum confidence to trigger tracking
  
  // 🔹 FSM State — replaces boolean `lastTokenThresholdCheck`
  private currentState: AutoTrackState = AutoTrackState.IDLE;
  
  // 🔹 Transition history for debugging (capped at 100 entries)
  private transitionHistory: AutoTrackTransition[] = [];

  // 🔹 In-memory buffer for detected actions (flushed on threshold or manually)
  private actionBuffer: AutoTrackAction[] = [];
  
  // 🔹 Guard to prevent concurrent flushes (I/O concurrency, not FSM state)
  private isFlushing = false;
  
  // 🔹 Holds the pending checkpoint warning prompt until consumed by user
  private pendingCheckpointWarning: string | undefined = undefined;

  // 🔹 Optional injected storage manager for testing (avoids dynamic import issues)
  private testStorageManager: unknown = null;

  // 🔹 P1 Optimization #4: Pre-resolved ContextStorageManager module to avoid per-flush overhead
  private contextStorageModule: { ContextStorageManager: new () => IContextStorage } | null = null;

  // 🔹 Prevent repeated near-threshold console spam — only warn once per IDLE→THRESHOLD cycle
  private _nearThresholdWarned = false;

  // 🔹 FIX (token-limit false urgency, 23.12 — BUG-report-token-limit-warning-false-urgency.md, suggested fix #3:
  // "ask at most once per session unless usage crosses a higher threshold"). Effective-token watermark of the last
  // checkpoint ask. After a NO decline the FSM returns to IDLE; without this watermark the very next turn re-fired
  // the YES/NO gate at the SAME usage, stacking a second "⚠️ SESSION WARNING" banner on an unchanged context. We
  // re-ask only once usage grows past a hysteresis floor (max(4096 tokens, 5% of window)) — the same floor shape
  // the F2 mid-loop guard uses. Cleared on below-threshold re-arm, resetCounter(), resetTokenThreshold(), and the
  // onContextCompressed() IDLE-reset path (NOT the RC-1 live-confirmation path — that cycle stays alive).
  private _askedAtEffectiveTokens = 0;

  // 🔹 FIX MED-3 (29.12, BUGREPORT-acknowledged-checkpoint-leak): one-shot "settled" marker. Set when a pending
  // YES/NO warning is consumed at a compression trigger (consumePendingConfirmation from promptPreprocessor PART
  // B-2) — the ask WAS served to the user (injected into the model input), not abandoned. The following
  // onContextCompressed() then keeps the ask watermark instead of re-zeroing it, so the gate cannot regenerate on
  // the very next turn at the same high usage (observed re-fire loop 75→77→80% and repeated F1 checkpoint notices
  // >100%). Consumed (cleared) by the next onContextCompressed(); also cleared in resetCounter()/resetTokenThreshold()
  // so it can never leak across sessions or cycles.
  private _checkpointSettledAtCompression = false;

  // 🔹 FIX #20 (A2): cumulative tokens at which this turn's mid-loop guard already fired.
  // Re-fires only if usage grows beyond that point again (e.g., one more huge tool payload).
  private _midLoopGuardedAt = 0;

  // 🔹 FIX-A-RACE (13.12, owner GO — overflow incident 21:05 tasks 310638/310659): serialization guard around the
  // continuity predict inside autoSaveSessionMemory(). The mid-loop guard is fired fire-and-forget from toolsProvider
  // after EVERY tool result (`void autoTracker.guardMidLoopThreshold(...)`), so a slow generateSessionContinuity()
  // predict can overlap a later evaluation — two full-transcript predicts from THIS plugin, racing any concurrent
  // ctx-zipper reply predict on the engine's KV cache. While in flight, overlapping evaluations skip (the hysteresis
  // floor + next tool result re-evaluate naturally); nothing is lost because the telemetry checkpoint already wrote.
  // 🔹 REVIEW FIX (16.12, M-3 — TOCTOU): the flag is now CLAIMED SYNCHRONOUSLY at the top of guardMidLoopThreshold()'s
  // firing path (after the last early-return check, before the first await) and released in its try/finally — pre-fix
  // it was set only inside autoSaveSessionMemory()'s predict branch, so a second evaluation starting during the
  // earlier flush/save awaits saw it false and ran anyway. autoSaveSessionMemory() keeps its own inner set/release
  // for the checkAndSaveTokenThreshold() caller (both are idempotent; see guardMidLoopThreshold() at the claim site).
  private _continuityInFlight = false;

  // 🔹 FIX-A-RACE backoff (13.12): epoch-ms until which guardMidLoopThreshold() must not fire again after a
  // context-exceeded failure. Without this, saveResult.saved === false resets _midLoopGuardedAt to 0 and the very
  // next tool result re-fires the SAME doomed full-transcript predict against an already-saturated engine (the
  // incident's retry-hammering pattern, mirrored by ctx-zipper's act RETRY on code-500 overflow). Cooldown is time-
  // based so it survives state resets; after it elapses the guard behaves like a first crossing again.
  private _midLoopOverflowBackoffUntil = 0;

  // 🔹 FIX-A (09.10, owner GO): pending one-shot user-visible notice of a mid-loop threshold crossing — armed by
  // guardMidLoopThreshold() on successful checkpoint save and consumed EXACTLY ONCE via takePendingMidLoopNotice(),
  // which preprocess() calls to inject F1-style acknowledgement text into the model input. The FSM stays untouched
  // (documented guard contract), so without this field a crossing that is followed by compression or a context-window
  // increase dropping usage below threshold vanished with ZERO user-visible mention — "notified on next message" was
  // only a console.log promise no state ever carried across turns.
  private _pendingMidLoopNotice: { usagePercent: number; sessionId?: string } | null = null;

  // 🔹 ARC-C FULL-SUMMARY DI (owner request 05.12): one-way getter injected by index.ts at boot (mirrors the existing
  // setContextGuard convention in promptPreprocessor). Stays undefined under Jest / un-booted contexts → the full-summary
  // path degrades to telemetry-only: never throws, never imports contextGuard.js here.
  private continuityGuardGetter: (() => ContinuityGuardView | null) | undefined = undefined;

  /** ARC-C full-summary DI (owner request 05.12): wire the ContextGuard continuity-generator view in from index.ts. */
  setContinuityGuardGetter(getter: () => ContinuityGuardView | null): void {
    this.continuityGuardGetter = getter;
  }

  constructor(config?: Partial<AutoTrackConfig>, testStorageManager?: unknown) {
    this.config = {
      autoTrackingEnabled: true, // ← Matches schema & DEFAULT_CONFIG default (true)
      autoTrackTokenThreshold: 75,
      autoTrackDecisions: true,
      autoTrackCompletions: true,
      autoTrackErrors: true,
      autoSummaryInterval: 50,
      ...config,
    };
    this.testStorageManager = testStorageManager || null; // For testing
    
    debugLog('[INIT] Initialized with config:', this.config);

    // 🔹 P1 #4: Pre-resolve module on construction (cached by V8/module system).
    // SKIPPED under Jest (NODE_ENV=test): tsconfig uses module=NodeNext, so tsc keeps native import()
    // in the CJS output — valid in real Node, but throws ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG
    // inside Jest's vm sandbox without --experimental-vm-modules. Tests inject a mock storage manager
    // via the constructor, so the pre-load is not needed there. In production (LM Studio plugin),
    // NODE_ENV is not 'test' → behavior unchanged.
    if (process.env.NODE_ENV !== 'test') {
      import('./tools/contextManagementTools.js').then(m => {
        this.contextStorageModule = m;
      }).catch(err => {
        console.error('[AutoTracker] Failed to pre-load ContextStorageManager:', err);
      });
    } else {
      debugLog('[INIT] Skipping ContextStorageManager pre-load (test environment — mock storage injected)');
    }
  }

  /** Update configuration dynamically */
  updateConfig(partial: Partial<AutoTrackConfig>): void {
    this.config = { ...this.config, ...partial };
    debugLog('[CONFIG] Config updated:', this.config);
  }

  // ==================== FSM TRANSITION LOGIC ====================

  /**
   * Transition to a new state with logging and history tracking.
   */
  private transitionTo(newState: AutoTrackState, reason?: string): void {
    const oldState = this.currentState;
    
    if (oldState !== newState) {
      debugLog('[STATE]', `${oldState} → ${newState}${reason ? ` (${reason})` : ''}`);
      
      // Append to transition history (capped at 100 entries for memory safety)
      this.transitionHistory.push({ from: oldState, to: newState, reason, timestamp: Date.now() });
      if (this.transitionHistory.length > 100) {
        this.transitionHistory.shift();
      }

      // 🔹 Fix C (removed regression): the blanket "clear pending warning on ANY state change" safety net
      // killed legitimate pending confirmations whenever an unrelated transition fired between the threshold
      // trigger and the user's reply. Warnings are now cleared only at explicit consume sites:
      // consumePendingConfirmation(), processUserReply(), and onContextCompressed(). A stale field in a
      // non-THRESHOLD state is inert because hasPendingWarning() requires currentState === THRESHOLD_REACHED.

      // Reset near-threshold warning flag when leaving IDLE or cycling back to it
      if (this.currentState === AutoTrackState.IDLE || newState === AutoTrackState.IDLE) {
        this._nearThresholdWarned = false;
      }

      this.currentState = newState;
    }
  }

  /**
   * Get current FSM state.
   */
  getState(): AutoTrackState {
    return this.currentState;
  }

  /**
   * Get transition history for debugging/audit (last N entries).
   */
  getTransitionHistory(maxEntries?: number): AutoTrackTransition[] {
    const limit = maxEntries ?? 100;
    return this.transitionHistory.slice(-limit);
  }

  // ==================== TOKEN THRESHOLD CHECKS ====================

  /**
   * Check if token threshold has been reached.
   * @param currentTokens Current token count in the session
   * @param maxTokens Maximum allowed tokens (context window size)
   * @returns true if threshold was triggered and auto-tracking is enabled
   */
  checkTokenThreshold(currentTokens: number, maxTokens: number): boolean {
    if (!this.config.autoTrackingEnabled || !maxTokens || maxTokens <= 0) {
      return false;
    }

    // Subtract ContextGuard's fixed BOS/system overhead for accurate percentage calculation
    const effectiveTokens = Math.max(0, currentTokens - CONTEXT_GUARD_OVERHEAD);
    const usagePercentage = (effectiveTokens / maxTokens) * 100;
    const threshold = this.config.autoTrackTokenThreshold ?? 75;

    // 🔹 P1 #3: Conditional logging in debug mode or near threshold (once per cycle)
    if (DEBUG_MODE) {
      console.log(`[AutoTracker] [THRESHOLD] Check: ${usagePercentage.toFixed(2)}% effective (${currentTokens}/${maxTokens}), limit=${threshold}%`);
    } else if (this.currentState === AutoTrackState.IDLE && usagePercentage >= threshold * 0.95 && !this._nearThresholdWarned) {
      console.log(`[AutoTracker] [THRESHOLD] Near threshold: ${usagePercentage.toFixed(1)}%`);
      this._nearThresholdWarned = true; // Prevent repeated warnings in the same IDLE cycle
    }

    // FSM: IDLE → THRESHOLD_REACHED
    if (this.currentState === AutoTrackState.IDLE && usagePercentage >= threshold) {
      debugLog('[THRESHOLD]', `Threshold reached — transitioning to THRESHOLD_REACHED state`);
      this.transitionTo(AutoTrackState.THRESHOLD_REACHED, `usage=${usagePercentage.toFixed(1)}%`);
      return true;
    }
    // Already in THRESHOLD_REACHED or other states (CONFIRMED, DECLINED) — do not re-trigger per FSM design
    if (this.currentState !== AutoTrackState.IDLE) {
      debugLog('[THRESHOLD]', `Skipped: already in ${this.currentState} state`);
    }

    return false;
  }

  /**
   * Reset token threshold flag (call on new session or after trigger fires).
   */
  resetTokenThreshold(): void {
    // 🔹 FIX (token-limit false urgency, 23.12): a full reset re-arms the ask watermark so the next cycle can ask
    // again. (No production callers today — test-suite beforeEach hygiene; keeps hermetic suites from leaking a
    // stale watermark across cases.)
    this._askedAtEffectiveTokens = 0;
    this._checkpointSettledAtCompression = false; // 🔹 FIX MED-3 (29.12): full reset re-arms the settled marker too
    if (this.currentState !== AutoTrackState.IDLE) {
      debugLog('[RESET]', `Explicit reset from ${this.currentState} → IDLE`);
      this.transitionTo(AutoTrackState.IDLE, 'explicit_reset');
    } else {
      debugLog('[RESET]', 'Already in IDLE state — no action needed');
    }
  }

  /**
   * Check threshold and generate a user-facing prompt if triggered.
   * Returns { triggered, warning? } instead of auto-saving immediately.
   */
  // 🔹 i18n-CONFIRM arc (06.10): optional display-language word pair for the checkpoint question below —
  // defaults to today's exact wording so every other caller/tests stay byte-identical until wired up.
  private confirmationWords: { yes: string; no: string } = { yes: 'YES', no: 'NO' };

  // UNIFIED LANGUAGE v2 (step 4): language of the LAST rendered warning — a locale SET drift while that warning is
  // still pending gets one console.warn per cycle (flag cleared in onContextCompressed() / resetCounter()).
  // 🔹 REVIEW FIX (16.12, LOW — dead field): this was declared but NEVER assigned, so the drift check below always
  // compared against '' (the warn could fire for a same-language re-render and never for a real drift). It is now
  // assigned at the warning-issue site: rtLang in the runtimeTexts branch, 'en' for the legacy English literal.
  private lastWarningLanguage = '';
  private _localeDriftWarned = false;

  checkAndGeneratePrompt(
    currentTokens: number,
    maxTokens: number,
    words?: { yes: string; no: string },
    runtimeTexts?: RuntimeTexts,
  ): { triggered: boolean; warning?: string } {
    // Subtract ContextGuard's fixed BOS/system overhead for accurate percentage calculation
    const effectiveTokens = Math.max(0, currentTokens - CONTEXT_GUARD_OVERHEAD);
    const usagePercentage = (effectiveTokens / maxTokens) * 100;
    const threshold = this.config.autoTrackTokenThreshold ?? 75;
    // i18n-CONFIRM arc (06.10): pick up the display-language words for THIS call (absent → keep current defaults).
    if (words) {
      this.confirmationWords = words;
    }

    if (!this.config.autoTrackingEnabled || !maxTokens || maxTokens <= 0 || usagePercentage < threshold) {
      // 🔹 FIX RC-2: A CONFIRMED state with no live prompt is not a pending warning. If usage dropped
      // below the threshold, the user's previous YES was served — re-arm FSM for the next cycle instead
      // of latching in CONFIRMED until compression/new chat (re-prompt loop / dead trigger).
      if (this.currentState === AutoTrackState.CONFIRMED) {
        debugLog('[PROMPT]', 'CONFIRMED with usage below threshold — resetting to IDLE for next cycle');
        this.transitionTo(AutoTrackState.IDLE, 'confirmed_below_threshold');
      }
      // 🔹 FIX (token-limit false urgency, 23.12): usage fell below threshold → the cycle is over; clear the ask
      // watermark so a later re-crossing asks again (keeps the RC-2 re-arm intact — a fresh ask must not be
      // suppressed by a stale watermark from the previous cycle).
      this._askedAtEffectiveTokens = 0;
      return { triggered: false };
    }

    // 🔹 FIX #21 (re-prompt loop): the checkpoint was ALREADY saved this cycle (user said YES), but
    // context usage is still above threshold — a save does not shrink the context. Re-generating a
    // fresh warning here asked "Save?" again on EVERY subsequent user message until compression ran.
    // While CONFIRMED we stay silent; the one-shot new-session handoff notice (injected by the
    // YES-save path in promptPreprocessor) steers the user to start a fresh session, and the FSM
    // re-arms via onContextCompressed()/resetCounter()/usage-drop below threshold for the next cycle.
    if (this.currentState === AutoTrackState.CONFIRMED) {
      debugLog('[PROMPT]', `CONFIRMED with usage still >= threshold (${usagePercentage.toFixed(1)}%) — NOT re-prompting this cycle`);
      return { triggered: false };
    }

    // FSM transition handled by checkTokenThreshold (called before or in parallel)
    // If we're already in THRESHOLD_REACHED, just return the existing warning
    if (this.currentState === AutoTrackState.THRESHOLD_REACHED && this.pendingCheckpointWarning) {
      debugLog('[PROMPT]', `Returning existing pending warning (${usagePercentage.toFixed(1)}%)`);
      return { triggered: true, warning: this.pendingCheckpointWarning };
    }

    // 🔹 FIX (token-limit false urgency, 23.12 — suggested fix #3): decline-suppress hysteresis. If we already
    // asked at a nearby usage and growth since then is below the floor, do NOT re-ask — a NO decline returns the
    // FSM to IDLE, and without this the next turn would stack a second checkpoint banner on an unchanged context.
    // Floor mirrors the F2 mid-loop guard: max(4096 tokens, 5% of the window). Usage growing past it re-asks.
    const hysteresisFloor = Math.max(MID_LOOP_HYSTERESIS_MIN_TOKENS, Math.round(maxTokens * MID_LOOP_HYSTERESIS_CTX_FRACTION));
    if (this._askedAtEffectiveTokens > 0 && effectiveTokens - this._askedAtEffectiveTokens < hysteresisFloor) {
      debugLog('[PROMPT]', `Checkpoint already asked at ${this._askedAtEffectiveTokens} tokens; growth ${effectiveTokens - this._askedAtEffectiveTokens} < floor ${hysteresisFloor} — suppressing re-prompt`);
      return { triggered: false };
    }

    // First trigger — generate new prompt
    this.transitionTo(AutoTrackState.THRESHOLD_REACHED, `first_trigger=${usagePercentage.toFixed(1)}%`);
    this._askedAtEffectiveTokens = effectiveTokens; // 🔹 record the ask point (23.12 decline-suppress watermark)
    
    const bufferedCount = this.actionBuffer.length;
    // UNIFIED LANGUAGE v2 (step 4): render from per-turn RuntimeTexts when supplied — the pre-v2 literal EXACTLY as
    // fallback keeps every caller/test that passes no texts byte-identical (en bundle renders to it by contract).
    let warning: string;
    if (runtimeTexts) {
      const rtLang = (Object.keys({ en: 1, de: 1, es: 1, 'zh-CN': 1, 'zh-TW': 1 }) as Array<'en' | 'de' | 'es' | 'zh-CN' | 'zh-TW'>).find((code) => getRuntimeTexts(code) === runtimeTexts) ?? 'en'; // identity probe for the drift warn below (bundles are singletons per locale — same instances as promptPreprocessor's)
      warning = fillTemplate(runtimeTexts.sessionWarningHead, { pct: usagePercentage.toFixed(0) }) + '\n\n' +
        fillTemplate(runtimeTexts.bufferedEventsLine, { count: String(bufferedCount) }) + '\n\n' +
        fillTemplate(runtimeTexts.contextSaveQuestion, { yes: this.confirmationWords.yes, no: this.confirmationWords.no });
      if (this.pendingCheckpointWarning !== undefined && this.lastWarningLanguage !== rtLang && !this._localeDriftWarned) {
        console.warn(`[AutoTracker] [UL-v2] Locale drift while a checkpoint warning is still pending (${this.lastWarningLanguage} → ${rtLang}) — the pending text keeps its original language until consumed`);
        this._localeDriftWarned = true; // one warn per cycle (cleared in onContextCompressed() / resetCounter())
      }
      this.lastWarningLanguage = rtLang; // 🔹 REVIEW FIX (16.12, LOW — dead field): record THIS warning's language for the next drift check
    } else {
      warning = `⚠️ SESSION WARNING: You have reached ${usagePercentage.toFixed(0)}% of your token limit. It is highly recommended to save session memory before continuing.\n\nAuto-tracked events in buffer (will be saved with checkpoint): ${bufferedCount}\n\nDo you want to proceed with a context save? Reply '${this.confirmationWords.yes}' to trigger the session memory save, or '${this.confirmationWords.no}' to continue.`;
      this.lastWarningLanguage = 'en'; // legacy literal below is English (runtimeTexts absent → English bundle by contract)
    }

    this.pendingCheckpointWarning = warning;
    debugLog('[PROMPT]', 'Generated checkpoint prompt for user confirmation');

    return { triggered: true, warning };
  }

  /** 
   * Consume and clear the pending warning (call after user replies YES/NO).
   * Returns the warning text so caller can process it.
   */
  consumePendingConfirmation(): string | undefined {
    const warn = this.pendingCheckpointWarning;
    if (warn) {
      debugLog('[CONSUME]', 'Pending warning consumed');
      this.pendingCheckpointWarning = undefined; // 🔹 Clear so it doesn't repeat every turn
      // 🔹 FIX MED-3 (29.12): mark this ask settled — the warning WAS served to the user (injected into the
      // model input), not abandoned. The following onContextCompressed() must keep the ask watermark so the
      // gate cannot regenerate on the next turn at the same usage (see _checkpointSettledAtCompression docs).
      this._checkpointSettledAtCompression = true;
    }
    return warn;
  }

  /** Check if a checkpoint warning is currently waiting for user response */
  hasPendingWarning(): boolean {
    const result = !!this.pendingCheckpointWarning && this.currentState === AutoTrackState.THRESHOLD_REACHED;
    debugLog('[HAS_WARNING]', `${result ? 'Yes' : 'No'} (state=${this.currentState})`);
    return result;
  }

  /**
   * Process user reply to checkpoint prompt. Handles FSM transitions for YES/NO paths.
   * @param reply 'YES' or 'NO'
   */
  processUserReply(reply: 'YES' | 'NO'): void {
    if (this.currentState !== AutoTrackState.THRESHOLD_REACHED) {
      debugLog('[REPLY]', `Ignoring ${reply} — not in THRESHOLD_REACHED state`);
      return;
    }

    const replyUpper = reply.toUpperCase();
    
    if (replyUpper === 'YES') {
      // User confirmed → transition to CONFIRMED, caller will trigger checkpoint save
      debugLog('[REPLY]', `YES received — transitioning to CONFIRMED state`);
      this.transitionTo(AutoTrackState.CONFIRMED, 'user_confirmed');
    } else {
      // User declined → transition to DECLINED, then immediately back to IDLE (Bug #3 fix)
      debugLog('[REPLY]', `NO received — transitioning to DECLINED, then IDLE`);
      this.transitionTo(AutoTrackState.DECLINED, 'user_declined');
      this.transitionTo(AutoTrackState.IDLE, 'post_decline_reset');
    }

    // Clear warning regardless of reply
    this.pendingCheckpointWarning = undefined;
  }

  /**
   * FIX #20 (A2) — Mid-loop overflow guard.
   *
   * preprocess() only runs on user messages, so during an agentic tool loop nothing re-evaluates the
   * token threshold while tools keep returning large payloads. This method is called from the tool
   * wrapper after every tool result: when `baselineTokens` (count at turn start) + `deltaEstTokens`
   * (cumulative mid-loop tool payload, A1 bookkeeping in TokenStatsManager) crosses the configured
   * threshold, a proactive session-memory checkpoint is saved — WITHOUT any user prompt (nobody can
   * answer mid-turn). This closes the overflow window that pre-compression checkpoints alone cannot:
   * compression itself still only runs at the next preprocess(), but by then a clean snapshot exists.
   *
   * Deliberately does NOT touch the FSM: the next turn's checkAndGeneratePrompt() evaluates usage on
   * the natively-recalculated count and drives the normal YES/NO prompt flow as if this never happened.
   * Within a cycle it re-fires only once growth since the last save reaches the hysteresis floor (F2, 17.09 D-1 fix);
   * the FIRST threshold crossing after a reset still fires immediately.
   */
  async guardMidLoopThreshold(
    baselineTokens: number,
    deltaEstTokens: number,
    maxTokens: number,
    opts?: AutoCheckpointFullSummaryOpts, // ARC-C full-summary wiring (owner request 05.12) — forwarded to autoSaveSessionMemory() below
  ): Promise<{ fired: boolean; saved?: boolean; sessionId?: string }> {
    if (!this.config.autoTrackingEnabled || !maxTokens || maxTokens <= 0) {
      return { fired: false };
    }

    const cumulative = Math.max(0, baselineTokens + deltaEstTokens);

    // No new growth this call → nothing to evaluate (also covers the very first tool result when
    // the turn started below threshold and only a tiny payload was added).
    if (deltaEstTokens <= 0 && !opts?.zipperEffective) {
      return { fired: false };
    }

    const effectiveTokens = Math.max(0, cumulative - CONTEXT_GUARD_OVERHEAD);
    const usagePercentage = (effectiveTokens / maxTokens) * 100;
    const threshold = this.config.autoTrackTokenThreshold ?? 75;

    if (usagePercentage < threshold) {
      return { fired: false };
    }

    // 🔹 FIX-A-RACE (13.12, owner GO): serialize against an in-flight continuity predict — see _continuityInFlight
    // docblock. Skipping here leaves _midLoopGuardedAt untouched, so the crossing is re-evaluated on the next tool
    // result once the previous summary predict has finished (no permanent loss).
    if (this._continuityInFlight) {
      debugLog('[MIDLOOP]', `Continuity predict in flight — deferring checkpoint evaluation (~${usagePercentage.toFixed(1)}% usage)`);
      return { fired: false };
    }

    // 🔹 FIX-A-RACE backoff (13.12): after a context-exceeded failure, stay quiet for the cooldown window instead of
    // re-firing the same doomed predict on the very next tool result (incident 21:05 retry-hammering amplifier).
    const nowMs = Date.now();
    if (this._midLoopOverflowBackoffUntil > nowMs) {
      debugLog('[MIDLOOP]', `Overflow backoff active (~${Math.ceil((this._midLoopOverflowBackoffUntil - nowMs) / 1000)}s remaining) — skipping checkpoint evaluation`);
      return { fired: false };
    }

    // 🔹 F2 (17.09 D-1 fix) re-fire hysteresis: after a mid-loop save, fire again only once usage has grown by at
    // least the floor below since that save — previously ANY growth past _midLoopGuardedAt re-fired (~14 full
    // checkpoint saves in one 17.09 session). The FIRST threshold crossing (guard not yet fired this cycle,
    // i.e. _midLoopGuardedAt === 0) still fires immediately; the baseline resets to 0 on compression / new
    // session (onContextCompressed / resetCounter), so every cycle's first crossing stays immediate.
    const hysteresisFloor = Math.max(MID_LOOP_HYSTERESIS_MIN_TOKENS, Math.round(maxTokens * MID_LOOP_HYSTERESIS_CTX_FRACTION));
    if (this._midLoopGuardedAt > 0 && cumulative - this._midLoopGuardedAt < hysteresisFloor) {
      debugLog('[MIDLOOP]', `Within hysteresis floor: guarded at ${this._midLoopGuardedAt}, current ${cumulative} (+${cumulative - this._midLoopGuardedAt} < floor ${hysteresisFloor}) — skipping`);
      return { fired: false };
    }

    // 🔹 REVIEW FIX (16.12, M-3 — TOCTOU in _continuityInFlight): claim the serialization flag SYNCHRONOUSLY
    // here — after the LAST early-return check and BEFORE the first await below. Pre-fix the flag was only set
    // inside autoSaveSessionMemory()'s full-summary branch, i.e. AFTER the flush and the telemetry-addEntry
    // awaits; a second fire-and-forget guardMidLoopThreshold() (toolsProvider fires one after EVERY tool result)
    // starting during those awaits saw the flag still false and issued a second full-transcript predict — the
    // exact overlap the FIX-A-RACE docblock promises to prevent. The try/finally releases it on EVERY exit path,
    // including the telemetry-only save where the inner set/release never runs (without the finally the flag
    // would stick and every later evaluation would defer forever). The inner set/release inside
    // autoSaveSessionMemory() stays for the checkAndSaveTokenThreshold() caller; both releases are idempotent,
    // and no await remains between the inner release and this finally, so no window reopens. Backoff/hysteresis
    // defers above return BEFORE the claim — nothing to release on those paths.
    this._continuityInFlight = true;
    try {
      console.log(`[AutoTracker] [CHECKPOINT] ${threshold}% token threshold reached mid-loop (~${usagePercentage.toFixed(1)}% usage, ${baselineTokens} + ${deltaEstTokens} delta / ${maxTokens}) — notifying user on next message`);
      this._midLoopGuardedAt = cumulative;

      // Flush buffered tracked actions together with the snapshot (same pairing as checkAndSaveTokenThreshold).
      const flushedCount = await this.flushActionsToMemory();
      if (flushedCount > 0) {
        debugLog('[MIDLOOP]', `Flushed ${flushedCount} buffered action(s)`);
      }

      const saveResult = await this.autoSaveSessionMemory(cumulative, maxTokens, this.messageCount, opts);
      if (saveResult.saved) {
        // 🔹 FIX-A (09.10, owner GO): arm the one-shot user-visible notice HERE — previously only the console.log below
        // promised "notified on next message" while no state carried that across turns, so a crossing followed by usage
        // dropping below threshold (compression / context-window increase) was never mentioned to the owner. Rendered +
        // consumed once via takePendingMidLoopNotice() in preprocess(); see its docblock for the one-shot contract.
        this._pendingMidLoopNotice = { usagePercent: usagePercentage, sessionId: saveResult.sessionId }; // raw number — toFixed(1) applied at render time in takePendingMidLoopNotice()
        console.log(`[AutoTracker] [CHECKPOINT] threshold marker saved (${saveResult.sessionId}) — user will be notified on next message (FIX-A notice armed)`);
        return { fired: true, saved: true, sessionId: saveResult.sessionId };
      }

      // Save failed — roll the guard back to "not yet guarded" (0): an immediate retry must behave like the FIRST crossing. F2 note: rolling back only to baselineTokens−1 would leave _midLoopGuardedAt > 0 and let the hysteresis floor swallow the retry until further +4k-tok growth — defeating the rollback's purpose.
      console.error('[AutoTracker] [CHECKPOINT] Mid-loop snapshot FAILED — will retry on next evaluation (guard reset to first-crossing)');
      this._midLoopGuardedAt = 0;
      return { fired: true, saved: false };
    } finally {
      this._continuityInFlight = false; // always release — saved / failed / thrown, no path may leave the flag stuck
    }
  }

  /**
   * 🔹 FIX-A (09.10, owner GO) — consume the pending one-shot notice of a mid-loop threshold crossing, rendered as
   * F1-style informational (no-response directive since the 29.12 leak fix) text for injection into this user message's model input. Returns
   * null when no crossing armed a notice (the common case). One-shot by contract: consumed on first call whether or
   * not the host actually delivers it — never re-injected on later turns (same semantics as F1's checkpointSavedNotice,
   * which lives in exactly one preprocess() run). Deliberately independent of the FSM and of checkAndGeneratePrompt():
   * a mid-loop crossing must not alter the YES/NO prompt state machine. The percent shown is usage AT CROSSING — not
   * the configured threshold (matches the checkpoint record titles; large tool-result jumps cross well past 75%).
   */
  takePendingMidLoopNotice(): string | null {
    const notice = this._pendingMidLoopNotice;
    if (!notice) return null;
    // Consume on first call — one-shot, no re-injection on later turns.
    this._pendingMidLoopNotice = null;
    console.log(`[AutoTracker] [FIX-A] Mid-loop crossing notice consumed for model-input injection (~${notice.usagePercent.toFixed(1)}% at crossing)`);
    const idPart = notice.sessionId ? ` (checkpoint ${notice.sessionId})` : '';
    return '\n\n🔔 MID-LOOP CONTEXT THRESHOLD NOTICE (one-shot — not a prompt):\n' +
      'During the previous turn, context usage crossed your configured save threshold while tools were running mid-loop' + idPart + '.\n' +
      `The automatic session-memory checkpoint saved at that point recorded ~${notice.usagePercent.toFixed(1)}% of the model context window used.\n` +
      // 🔹 FIX (29.12, BUGREPORT-acknowledged-checkpoint-leak): same leak shape as the F1 checkpoint notice —
      // the old "Briefly acknowledge this to the user" demand could spill into chat as model prose;
      // reworded to an explicit no-response directive (informational only).
      'Informational only — do not acknowledge, confirm, summarize, or mention this notice in your reply; no response of any kind is required.';
  }

  /** 🔹 FIX-A (09.10, owner GO) — test/diagnostics hook: true while an unconsumed mid-loop crossing notice is pending. */
  hasPendingMidLoopNotice(): boolean {
    return this._pendingMidLoopNotice !== null;
  }

  /**
   * Flush buffered actions to persistent context storage.
   * Called automatically when token threshold is reached, or manually via tool call.
   */
  async flushActionsToMemory(): Promise<number> {
    // 🔹 FIX #4: Prevent concurrent flushes (race condition with checkpoint save)
    if (this.isFlushing || this.actionBuffer.length === 0) {
      debugLog('[FLUSH]', `Skipped: isFlushing=${this.isFlushing}, bufferLen=${this.actionBuffer.length}`);
      return 0;
    }

    const preFlushCount = this.actionBuffer.length;
    this.isFlushing = true;
    const flushed = this.actionBuffer.splice(0); // 🔹 Clear buffer safely before async I/O
    
    debugLog('[FLUSH]', `Starting flush of ${preFlushCount} action(s)`);

    let savedCount = 0;
    // 🔹 REVIEW FIX (16.12, M-2 — FLUSH DATA LOSS): the splice above removes the WHOLE buffer before any
    // I/O. Pre-fix, if addEntry threw mid-loop the catch only logged — every remaining flushed action was
    // silently and permanently discarded. `loopStarted` distinguishes a mid-loop entry failure from a
    // storage-CONSTRUCTION failure (nothing attempted yet → the entire batch must be re-queued).
    let loopStarted = false;

    try {
      // Use injected storage manager for testing, otherwise pre-resolved module
      let storage;
      if (this.testStorageManager) {
        const Ctor = this.testStorageManager as unknown as new () => { addEntry(e: unknown): Promise<void> };
        storage = new Ctor();
      } else {
        // 🔹 P1 #4: Direct access — no dynamic import overhead!
        if (!this.contextStorageModule) {
          throw new Error('ContextStorageManager module not loaded');
        }
        const { ContextStorageManager } = this.contextStorageModule;
        storage = new ContextStorageManager();
      }

      loopStarted = true;
      for (const action of flushed) {
        await storage.addEntry({
          id: `ctx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
          timestamp: Date.now(),
          type: action.type === 'error_fix' ? 'error' : 
                (action.type === 'completion' ? 'summary' : 'decision'),
          title: `${action.type.charAt(0).toUpperCase() + action.type.slice(1)} Auto-Track`,
          content: `Auto-detected ${action.type}: "${action.content}"\nConfidence: ${(action.confidence * 100).toFixed(0)}%\nOriginal context: "${action.originalMessage.slice(0, 200)}"`,
          tags: ['auto_track', action.type],
        });
        savedCount++; // 🔹 savedCount === index of the NEXT unsaved entry on failure (entries are saved in order)
      }

      debugLog('[FLUSH]', `Completed: ${savedCount}/${preFlushCount} actions flushed to persistent memory`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 🔹 REVIEW FIX (16.12, M-2): re-queue the unsaved tail so the NEXT flush retries it — no silent loss.
      // Mid-loop failure: entries [0, savedCount) are persisted; the entry at index savedCount THREW → drop
      // that one (a persistently failing entry must not retry-loop forever) and keep everything after it.
      // Pre-loop failure (storage construction / module not loaded): nothing was attempted → re-queue all.
      const requeue = loopStarted ? flushed.slice(savedCount + 1) : flushed;
      if (requeue.length > 0) {
        // Re-queued (older) actions go back IN FRONT of anything detected during the failed flush — chronological order preserved.
        this.actionBuffer.unshift(...requeue);
        console.error(`[AutoTracker] [FLUSH] Failed: ${message} — ${savedCount}/${preFlushCount} saved, ${requeue.length} unsaved action(s) re-queued for retry`);
      } else {
        console.error(`[AutoTracker] [FLUSH] Failed: ${message}`);
      }
    } finally {
      // 🔹 Always reset guard, even on failure
      this.isFlushing = false;
    }

    return savedCount;
  }

  /**
   * Auto-save session memory when token threshold is reached.
   * This creates a context entry capturing the session state to prevent data loss.
   */
  async autoSaveSessionMemory(
    currentTokens: number,
    maxTokens: number,
    messageCount: number,
    opts?: AutoCheckpointFullSummaryOpts, // ARC-C full-summary wiring (owner request 05.12) — live turn messages + model id from the trigger site
  ): Promise<{ saved: boolean; sessionId?: string }> {
    if (!this.config.autoTrackingEnabled) {
      debugLog('[CHECKPOINT]', 'Skipped: autoTracking disabled');
      return { saved: false };
    }

    // 🔹 REVIEW FIX (16.12, LOW — missing maxTokens guard): zero/negative maxTokens produced a meaningless usage
    // percentage (Infinity/NaN) and STILL persisted a garbage checkpoint titled "(Infinity% tokens used)" when a
    // caller reached this method directly. Same guard shape as checkTokenThreshold()/checkAndGeneratePrompt()/
    // guardMidLoopThreshold(); all three guarded entry points already filter, so existing flows are unchanged.
    if (!maxTokens || maxTokens <= 0) {
      debugLog('[CHECKPOINT]', `Skipped: invalid maxTokens (${maxTokens}) — usage percentage would be meaningless`);
      return { saved: false };
    }

    // Subtract ContextGuard's fixed BOS/system overhead for accurate display
    const effectiveTokens = Math.max(0, currentTokens - CONTEXT_GUARD_OVERHEAD);
    const usagePercentage = ((effectiveTokens / maxTokens) * 100).toFixed(1);
    const threshold = this.config.autoTrackTokenThreshold ?? 75;

    debugLog('[CHECKPOINT]', `Generating checkpoint at ${usagePercentage}% (${currentTokens}/${maxTokens})`);

    // Generate a session checkpoint entry
    const entryId = `ctx_${Date.now()}_checkpoint`;
    const timestamp = Date.now();

    const contextEntry = {
      id: entryId,
      timestamp,
      type: 'summary' as const,
      title: `Session Memory Checkpoint (${usagePercentage}% tokens used)`,
      content: `Threshold reached mid-loop (~${threshold}% of context) — user will be notified on next message.\n\nMachine telemetry record (auto-written; not a manually saved session memory):\n\nCurrent session state:\n- Tokens used: ${currentTokens} / ${maxTokens} (${usagePercentage}%)\n- Messages in session: ${messageCount}\n- Threshold configured: ${threshold}%\n- Auto-tracked events in buffer: ${this.actionBuffer.length}\n\nUser notification (YES/NO save prompt) fires on the next user message — nobody can answer mid-loop.`,
      tags: ['auto_checkpoint', 'token_threshold'],
      // 🔹 FIX-A (14.10): session scope → mergeEntriesWithTiers applies SESSION_TTL_MS (24h) automatically;
      // checkpoints are machine telemetry for ONE session, not durable memory — pre-fix they were written with
      // the default scope 'global' + no TTL and accumulated forever (370 global entries / 92% of store by 14.10).
      scope: 'session' as const,
    };

    // Save to persistent memory via the storage manager (injected for testing or pre-resolved)
    try {
      let storage;
      if (this.testStorageManager) {
        const Ctor = this.testStorageManager as unknown as new () => { addEntry(e: unknown): Promise<void> };
        storage = new Ctor();
      } else {
        // 🔹 P1 #4: Pre-resolved module access
        if (!this.contextStorageModule) {
          throw new Error('ContextStorageManager module not loaded');
        }
        const { ContextStorageManager } = this.contextStorageModule;
        storage = new ContextStorageManager();
      }
      await storage.addEntry(contextEntry);

      // ARC-C FULL-SUMMARY (owner request 05.12): on trigger, persist a live model-generated full session memory via the
      // canonical save path — REPLACING the former hardcoded boilerplate, which clobbered the canonical `session_summary_latest`
      // slot on every auto-checkpoint. Keep-last-10 exclusion before summarization (Arc-C convention); proceed only when >0
      // messages remain after exclusion AND a generator is wired in (undefined under Jest / un-booted contexts → telemetry-only).
      const liveMessages = opts?.fullSummaryMessages ?? [];
      if (liveMessages.length === 0) {
        debugLog('[CHECKPOINT]', `No fullSummaryMessages supplied by trigger site — telemetry-only checkpoint (${entryId}); canonical summary slot untouched`);
      } else {
        const summarizable = liveMessages.slice(0, Math.max(0, liveMessages.length - 10));
        if (summarizable.length === 0) {
          debugLog('[CHECKPOINT]', `Only ${liveMessages.length} live message(s) available — within the keep-last-10 exclusion window; canonical summary slot untouched`);
        } else {
          const guard = this.continuityGuardGetter?.() ?? null;
          if (!guard || typeof guard.generateSessionContinuity !== 'function') {
            debugLog('[CHECKPOINT]', `No continuity generator wired (continuityGuardGetter unset or incomplete) — telemetry-only checkpoint (${entryId})`);
          } else {
            // 🔹 FIX-A-RACE (13.12, owner GO): serialize the continuity predict — overlapping mid-loop evaluations
            // are deferred via _continuityInFlight in guardMidLoopThreshold() (see its docblock + incident 21:05).
            this._continuityInFlight = true;
            try {
              const summary = await guard.generateSessionContinuity(summarizable, opts?.fallbackModelId ? { fallbackModelId: opts.fallbackModelId } : undefined);
              if (summary) {
                // Canonical persist — same writer the save_session_summary tool uses. Non-fatal by design below.
                await persistGeneratedSessionSummary(summary);
                debugLog('[CHECKPOINT]', `Full model-generated session summary persisted (${summarizable.length} messages summarized, last 10 kept verbatim)`);
              } else {
                // Generator returned null → SKIP persistence entirely; boilerplate must never overwrite a real session summary.
                debugLog('[CHECKPOINT]', `generateSessionContinuity() returned null — canonical summary slot left untouched (telemetry ${entryId} only)`);
                // 🔹 REVIEW FIX (2026-12-16, FINDING 3): the PRODUCTION ContextGuard NEVER throws — its catch-all
                // converts engine context-overflow into `return null`, so the thrown-error backoff in the catch below
                // is dead in production (tests reached it only via injected rejecting generators). Arm the SAME
                // backoff when the generator returned null AND the guard recorded an overflow for this attempt —
                // wasLastContinuityOverflow() is read-and-clear; guards without the method (hermetic mocks) skip.
                if (typeof guard.wasLastContinuityOverflow === 'function' && guard.wasLastContinuityOverflow()) {
                  this._midLoopOverflowBackoffUntil = Date.now() + MID_LOOP_OVERFLOW_BACKOFF_MS;
                  console.warn(`[AutoTracker] [CHECKPOINT] Continuity generation hit engine context overflow (guard recorded null) — backing off ${MID_LOOP_OVERFLOW_BACKOFF_MS / 1000}s before the next mid-loop evaluation (checkpoint entry still saved)`);
                }
              }
            } catch (summaryError) {
              // Non-fatal: a summary failure must never fail the checkpoint itself.
              const errMsg = summaryError instanceof Error ? summaryError.message : String(summaryError);
              if (/context size has been exceeded/i.test(errMsg)) {
                // 🔹 FIX-A-RACE backoff (13.12, owner GO): the engine's KV cache rejected this full-transcript predict
                // (incident 21:05 — concurrent dual-plugin predicts at ~80-85% fill). Arm the time-based quiet window so
                // guardMidLoopThreshold() does not re-fire the same doomed predict on the very next tool result. The
                // telemetry checkpoint entry was already persisted above; only the model-generated summary is deferred.
                this._midLoopOverflowBackoffUntil = Date.now() + MID_LOOP_OVERFLOW_BACKOFF_MS;
                console.warn(`[AutoTracker] [CHECKPOINT] Continuity generation hit engine context overflow — backing off ${MID_LOOP_OVERFLOW_BACKOFF_MS / 1000}s before the next mid-loop evaluation (checkpoint entry still saved)`);
              } else {
                console.error(`[AutoTracker] [CHECKPOINT] Full-summary generation/persist failed (non-fatal): ${errMsg}`);
              }
            } finally {
              this._continuityInFlight = false; // always release the serialization flag, even on failure (mirrors isFlushing discipline)
            }
          }
        }
      }

      debugLog('[CHECKPOINT]', `Saved: ${entryId}`);
      return { saved: true, sessionId: entryId };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[AutoTracker] [CHECKPOINT] Failed to save checkpoint: ${message}`);
      return { saved: false };
    }
  }

  async checkAndSaveTokenThreshold(
    currentTokens: number,
    maxTokens: number,
    messageCount?: number,
    opts?: AutoCheckpointFullSummaryOpts, // ARC-C full-summary wiring (owner request 05.12) — forwarded to autoSaveSessionMemory() below
  ): Promise<{ triggered: boolean; saved: boolean; sessionId?: string }> {
    // 🔹 REVIEW FIX (16.12, LOW — checkpoint/mid-loop overlap): this path never consulted _continuityInFlight, so a
    // user-message checkpoint could issue a full-transcript predict WHILE an in-flight mid-loop predict was running
    // (and symmetrically: its own predict only claimed the flag inside autoSaveSessionMemory()'s summary branch —
    // AFTER the flush awaits — leaving the early window unserialized against a fire-and-forget mid-loop guard).
    // DEFER before the FSM transition, mirroring guardMidLoopThreshold()'s defer semantics: nothing is consumed,
    // the crossing is re-evaluated on the next call, and nothing is lost because the in-flight mid-loop checkpoint
    // already wrote its own telemetry entry. The claim/release around the body mirrors the M-3 synchronous-claim
    // discipline (inner set/release in autoSaveSessionMemory() stays — both releases are idempotent, and no await
    // remains between the inner release and this finally, so no window reopens).
    if (this._continuityInFlight) {
      debugLog('[CHECKANDSAVE]', 'Continuity predict in flight — deferring checkpoint evaluation (mirrors guardMidLoopThreshold defer)');
      return { triggered: false, saved: false };
    }

    const thresholdTriggered = this.checkTokenThreshold(currentTokens, maxTokens);

    if (!thresholdTriggered) {
      return { triggered: false, saved: false };
    }

    this._continuityInFlight = true; // claim synchronously before the first await (M-3 discipline)
    try {
      // Threshold triggered — flush buffered actions and save session memory
      debugLog('[CHECKANDSAVE]', 'Threshold triggered — proceeding to checkpoint');
      
      // Flush any buffered actions as part of the checkpoint save
      const flushedCount = await this.flushActionsToMemory();
      if (flushedCount > 0) {
        debugLog('[CHECKANDSAVE]', `Flushed ${flushedCount} buffered action(s)`);
      }

      const msgCount = messageCount ?? 0;
      const saveResult = await this.autoSaveSessionMemory(currentTokens, maxTokens, msgCount, opts);

      if (saveResult.saved) {
        debugLog('[CHECKANDSAVE]', 'Checkpoint saved successfully — transitioning to CONFIRMED');
        // FSM: THRESHOLD_REACHED → CONFIRMED (checkpoint completed)
        this.transitionTo(AutoTrackState.CONFIRMED, 'auto_checkpoint_saved');
        return { triggered: true, saved: true, sessionId: saveResult.sessionId };
      } else {
        console.error(`[AutoTracker] [CHECKANDSAVE] Checkpoint failed — transitioning to DECLINED`);
        // FSM: THRESHOLD_REACHED → DECLINED (save failed, treat as declined)
        this.transitionTo(AutoTrackState.DECLINED, 'auto_checkpoint_failed');
        return { triggered: true, saved: false };
      }
    } finally {
      this._continuityInFlight = false; // always release — saved / failed / thrown, no path may leave the flag stuck
    }
  }

  /**
   * Analyze a message for auto-tracking triggers.
   * Returns array of detected actions (can be multiple).
   * Actions are ALSO buffered in-memory for later flush to persistent storage.
   */
  analyzeMessage(message: string): AutoTrackAction[] {
    const actions: AutoTrackAction[] = [];

    if (!this.config.autoTrackingEnabled) {
      return actions;
    }

    // Track decisions
    if (this.config.autoTrackDecisions) {
      const decisionMatch = this.detectPattern(message, DECISION_PATTERNS);
      if (decisionMatch) {
        actions.push({
          type: 'decision',
          content: this.extractContent(message, decisionMatch.pattern),
          originalMessage: message.slice(0, 500), // Truncate for storage
          confidence: decisionMatch.weight ?? 0,
        });
      }
    }

    // Track completions
    if (this.config.autoTrackCompletions) {
      const completionMatch = this.detectPattern(message, COMPLETION_PATTERNS);
      if (completionMatch) {
        actions.push({
          type: 'completion',
          content: this.extractContent(message, completionMatch.pattern),
          originalMessage: message.slice(0, 500),
          confidence: completionMatch.weight ?? 0,
        });
      }
    }

    // Track error fixes
    if (this.config.autoTrackErrors) {
      const errorMatch = this.detectPattern(message, ERROR_FIX_PATTERNS);
      if (errorMatch) {
        actions.push({
          type: 'error_fix',
          content: this.extractContent(message, errorMatch.pattern),
          originalMessage: message.slice(0, 500),
          confidence: errorMatch.weight ?? 0,
        });
      }
    }

    // 🔹 NEW: Buffer detected actions for later flush to persistent storage
    if (actions.length > 0) {
      this.actionBuffer.push(...actions);
      debugLog('[BUFFER]', `Added ${actions.length} action(s), total=${this.actionBuffer.length}, state=${this.currentState}`);
      
      // 🔹 Safety cap: auto-flush if buffer grows too large (>50 entries)
      if (this.actionBuffer.length > MAX_BUFFER_SIZE && !this.isFlushing) {
        debugLog('[BUFFER]', `Exceeded safety limit (${MAX_BUFFER_SIZE}), flushing early...`);
        this.flushActionsToMemory().catch(err => console.error('[AutoTracker] [BUFFER] Early flush failed:', err)); // Catch to prevent unhandled rejection
      }
    }

    // Increment message counter for session summaries
    this.messageCount++;
    if (this.messageCount % this.config.autoSummaryInterval === 0) {
      debugLog('[COUNT]', `Session summary interval reached: ${this.messageCount} messages`);
    }

    return actions;
  }

  /**
   * Detect if any pattern matches the text.
   * Returns highest-weight match or null.
   */
  private detectPattern(
    text: string,
    patterns: Array<{ pattern: RegExp; weight: number }>
  ): { pattern: RegExp; weight?: number } | null {
    let bestMatch: { pattern: RegExp; weight?: number } | null = null;

    for (const { pattern, weight } of patterns) {
      if (pattern.test(text)) {
        if (!bestMatch || weight > (bestMatch.weight ?? 0)) {
          bestMatch = { pattern, weight };
        }
      }
    }

    return bestMatch?.weight !== undefined && bestMatch.weight >= this.MIN_CONFIDENCE ? bestMatch : null;
  }

  /**
   * Extract meaningful content around the matched pattern.
   */
  private extractContent(text: string, pattern: RegExp): string {
    const match = text.match(pattern);
    if (!match) return text.slice(0, 200);

    // Get context around the match (up to end of sentence)
    // 🔹 REVIEW FIX (16.12, LOW — wrong indexOf base): the sentence-ending '.' was searched from match[0].LENGTH
    // instead of the match's END position (match.index + match[0].length). For a match late in the text whose own
    // length exceeded the match index, the search restarted in EARLIER text and persisted the WRONG sentence (e.g.
    // "We finished the setup. Then I decided to switch databases." persisted the first sentence for the 'decided'
    // match). No '.' after the match → 200 chars from startPos (the old code relied on indexOf's -1 + 1 === 0 being
    // falsy — made explicit here, same result).
    const matchIndex = (match as RegExpExecArray).index;
    const startPos = Math.max(0, matchIndex - 50);
    const dotIdx = text.indexOf('.', matchIndex + match[0].length);
    const endPos = dotIdx >= 0 ? dotIdx + 1 : startPos + 200;

    return text.slice(startPos, endPos).trim();
  }

  /**
   * Get current message count (for session summary tracking).
   */
  getMessageCount(): number {
    return this.messageCount;
  }

  /**
   * Reset message counter (e.g., new chat session).
   */
  resetCounter(): void {
    this.messageCount = 0;
    this._localeDriftWarned = false; // UNIFIED LANGUAGE v2 (step 4): one drift warn per cycle — new session re-arms it
    this.lastWarningLanguage = '';
    this._midLoopGuardedAt = 0; // FIX #20 A2 — new session, guard re-arms from zero
    this._askedAtEffectiveTokens = 0; // 🔹 FIX (23.12): new session re-arms the checkpoint ask watermark
    this._checkpointSettledAtCompression = false; // 🔹 FIX MED-3 (29.12): a new session must not inherit a settled marker
    // 🔹 REVIEW FIX (16.12, LOW): a new session must NOT carry over a mid-loop crossing notice armed in the previous
    // one — pre-fix the notice survived resetCounter() and preprocess() injected the stale "previous turn" text into
    // the fresh session's first message. (onContextCompressed() deliberately does NOT clear it — pinned by
    // tests/fixA_midLoopNotice.test.ts "survives onContextCompressed()".)
    this._pendingMidLoopNotice = null;
    debugLog('[RESET]', 'Message counter reset');
    // Also reset FSM to IDLE on new session
    if (this.currentState !== AutoTrackState.IDLE) {
      this.transitionTo(AutoTrackState.IDLE, 'new_session');
    }
  }

  /**
   * Get configuration.
   */
  getConfig(): AutoTrackConfig {
    return { ...this.config };
  }
  
  /**
   * Get the current number of buffered actions (for UI/logging).
   */
  getBufferedActionCount(): number {
    return this.actionBuffer.length;
  }

  /**
   * Get diagnostic summary for monitoring/debugging.
   */
  getDiagnosticSummary(): string {
    return [
      `[AutoTracker] Diagnostic:`,
      `  State: ${this.currentState}`,
      `  Buffer: ${this.actionBuffer.length} actions`,
      `  Messages: ${this.messageCount}`,
      `  Flushing: ${this.isFlushing}`,
      `  Pending Warning: ${this.pendingCheckpointWarning ? 'Yes' : 'No'}`,
      `  Transition History (last ${this.transitionHistory.length}): ${JSON.stringify(this.transitionHistory.slice(-5))}`
    ].join('\n');
  }

  /**
   * Handle ContextGuard compression event — resets threshold tracking after context refresh.
   */
  onContextCompressed(): void {
    debugLog('[COMPRESS]', 'ContextGuard triggered compression — resetting AutoTracker state');
    
    // Clear buffer since old actions are now invalid (context was compressed)
    this.actionBuffer = [];
    this._nearThresholdWarned = false;
    this._localeDriftWarned = false; // UNIFIED LANGUAGE v2 (step 4): one drift warn per cycle — fresh context re-arms it
    this.lastWarningLanguage = '';
    this._midLoopGuardedAt = 0; // FIX #20 A2 — fresh context, guard may re-arm on the new baseline
    
    // 🔹 FIX RC-1/RC-3: A live pending confirmation survives compression. The user was already asked
    // YES/NO (prompt injected into model input) — clearing it here made their reply be silently ignored
    // on the next turn, because Step 9 never re-triggers below threshold after a compress.
    if (this.pendingCheckpointWarning && this.currentState === AutoTrackState.THRESHOLD_REACHED) {
      debugLog('[COMPRESS]', 'Pending confirmation kept across compression — buffer wiped, near-threshold flag reset');
      return;
    }

    // Reset FSM to IDLE so threshold can be re-evaluated on the fresh context
    if (this.currentState !== AutoTrackState.IDLE) {
      debugLog('[RESET]', `Explicit reset from ${this.currentState} → IDLE after compression`);
      this.transitionTo(AutoTrackState.IDLE, 'context_compressed');
    } else {
      debugLog('[RESET]', 'Already in IDLE state — no action needed');
    }

    // Clear pending warning so it doesn't trigger again on the fresh context (only when not live)
    this.pendingCheckpointWarning = undefined;
    // 🔹 FIX MED-3 (29.12): the pending warning was consumed at the compression trigger (settled marker set by
    // consumePendingConfirmation) — the ask was SERVED, so keep the ask watermark instead of re-arming it.
    // Zeroing it here made the very next turn regenerate the gate at the same high usage (re-fire loop 75→77→80%,
    // repeated F1 checkpoint notices). The hysteresis floor (max(4096, 5% of window)) still allows a legitimate
    // re-ask once usage grows past it. One-shot: consumed here.
    if (this._checkpointSettledAtCompression) {
      this._checkpointSettledAtCompression = false;
      debugLog('[COMPRESS]', `Ask watermark kept at ${this._askedAtEffectiveTokens} tokens — settled ask must not re-fire the gate`);
      return;
    }
    // 🔹 FIX (token-limit false urgency, 23.12): fresh context → re-arm the ask watermark so a new cycle can ask
    // again. Placed AFTER the RC-1 early return on purpose: a LIVE pending confirmation keeps the cycle alive and
    // must not lose its watermark (the user was already asked; re-asking would stack banners).
    this._askedAtEffectiveTokens = 0;
  }
}

// ==================== SINGLETON INSTANCE ====================

export const autoTracker = new AutoTracker();
