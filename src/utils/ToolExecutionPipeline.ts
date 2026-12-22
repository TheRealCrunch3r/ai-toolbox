/**
 * Tool Execution Pipeline – Pipeline Hygiene for ai_toolbox
 * Implements research item D: tool-execution-pipeline hygiene
 * - Distinct monotonic-guard outcomes: success / error / deny / abstain
 * - finalizeContent invariant: tool-owned content always finalized before surface
 * - FAIL-LOUD invariants at load and runtime
 */

export type ToolOutcomeKind = 'success' | 'error' | 'deny' | 'abstain';

export interface ToolSuccess {
  kind: 'success';
  data: unknown;
}

export interface ToolError {
  kind: 'error';
  error: string;
  code?: string;
}

export interface ToolDeny {
  kind: 'deny';
  reason: string;
}

export interface ToolAbstain {
  kind: 'abstain';
  reason: string;
}

export type ToolOutcome = ToolSuccess | ToolError | ToolDeny | ToolAbstain;

export type FinalizeContent = (raw: unknown, outcome: ToolOutcome) => {
  content: string;
  metadata?: Record<string, string>;
};

export interface PipelineOptions {
  /** Enable monotonic guard – prevent repeat identical calls within a turn */
  enableMonotonicGuard?: boolean;
  /** Custom finalizeContent hook per tool or default */
  defaultFinalizer?: FinalizeContent;
}

/**
 * Canonical key for monotonic guard. Deep canonicalization via stable JSON.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map(stableStringify).join(',') + ']';
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const entries = keys.map(k => JSON.stringify(k) + ':' + stableStringify(obj[k]));
  return '{' + entries.join(',') + '}';
}

function canonicalArgsKey(name: string, args: unknown): string {
  const stable = stableStringify(args);
  return `${name}::${stable}`;
}

/**
 * Safely render an unknown error value as text without relying on Object's
 * default stringification ('[object Object]').
 *
 * EXPORTED per LOW review 16.12 (F4): the project's canonical error-surfacing helper — utils-family
 * modules (e.g. fileSearch.ts) use this instead of raw `String(e)` fallbacks.
 */
export function describeError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  try {
    const json = JSON.stringify(err);
    if (json !== undefined) return json;
  } catch {
    // circular or non-serializable value – fall through to generic fallback
  }
  return 'Unknown error';
}

/**
 * Central pipeline enforcing outcome taxonomy and finalizeContent invariant.
 */
export class ToolExecutionPipeline {
  private readonly opts: Required<PipelineOptions>;
  private readonly seen = new Set<string>();
  private readonly finalizers = new Map<string, FinalizeContent>();

  constructor(opts: PipelineOptions = {}) {
    this.opts = {
      enableMonotonicGuard: true,
      defaultFinalizer: this.defaultFinalizer.bind(this),
      ...opts,
    };
    // FAIL-LOUD at load
    if (typeof this.opts.defaultFinalizer !== 'function') {
      throw new Error('[ToolExecutionPipeline] FAIL-LOUD: defaultFinalizer must be a function');
    }
  }

  registerFinalizer(toolName: string, fn: FinalizeContent) {
    this.finalizers.set(toolName, fn);
  }

  /**
   * Execute a tool with pipeline hygiene.
   */
  async execute(
    toolName: string,
    args: unknown,
    impl: () => unknown,
    finalizer?: FinalizeContent
  ): Promise<{ success: boolean; data?: unknown; error?: string; kind: ToolOutcomeKind; content?: string; metadata?: Record<string, string> }> {
    // Monotonic guard
    if (this.opts.enableMonotonicGuard) {
      const key = canonicalArgsKey(toolName, args);
      if (this.seen.has(key)) {
        const outcome: ToolOutcome = {
          kind: 'abstain',
          reason: `Monotonic guard: identical call to ${toolName} already executed this turn`,
        };
        return this.wrapResult(outcome, this.safeFinalize(toolName, finalizer, outcome));
      }
      this.seen.add(key);
    }

    let outcome: ToolOutcome;
    try {
      const raw = await impl();
      // Normalize legacy { success, data/error } shapes — but ONLY when the object
      // actually looks like a legacy envelope (has 'data' or 'error' keys).
      // FIX (review 16.12.2026, finding 6): most tools return plain envelopes like
      // { success: true, message, backups }; the old check assumed a 'data' key existed,
      // destroying the payload (undefined content) and mapping { success: false, message }
      // to "Unknown error". Anything that is not a legacy envelope is the payload itself.
      if (raw && typeof raw === 'object' && 'success' in raw) {
        const legacy = raw as Record<string, unknown>;
        const looksLikeLegacyEnvelope = 'data' in legacy || 'error' in legacy;
        if (looksLikeLegacyEnvelope) {
          if (legacy.success) {
            outcome = { kind: 'success', data: legacy.data };
          } else {
            outcome = { kind: 'error', error: describeError(legacy.error) };
          }
        } else {
          outcome = { kind: 'success', data: raw };
        }
      } else {
        outcome = { kind: 'success', data: raw };
      }
    } catch (e) {
      outcome = {
        kind: 'error',
        error: e instanceof Error ? e.message : String(e),
        code: 'UNHANDLED_EXCEPTION',
      };
    }

    // finalizeContent invariant — the finalized output is INCLUDED in the wrapped result
    // (finding 7: previously computed then discarded), and the finalizer call is wrapped
    // in try/catch so a throwing finalizer cannot lose an already-successful tool result.
    const finalized = this.safeFinalize(toolName, finalizer, outcome);

    // FAIL-LOUD if finalizer returns empty content for success
    if (outcome.kind === 'success' && (!finalized.content || finalized.content.length === 0)) {
      console.warn(`[ToolExecutionPipeline] FAIL-LOUD: finalizeContent returned empty content for ${toolName}`);
    }

    return this.wrapResult(outcome, finalized);
  }

  /**
   * Resolve and invoke the effective finalizer for an outcome, falling back to the
   * default finalizer if the registered one throws (finding 7: fn(...) previously sat
   * outside try/catch — a throwing finalizer rejected execute() AFTER the tool ran).
   */
  private safeFinalize(
    toolName: string,
    finalizer: FinalizeContent | undefined,
    outcome: ToolOutcome
  ): { content: string; metadata?: Record<string, string> } {
    const fn = finalizer ?? this.finalizers.get(toolName) ?? this.opts.defaultFinalizer;
    const raw = outcome.kind === 'success' ? outcome.data : undefined;
    try {
      return fn(raw, outcome);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.warn(`[ToolExecutionPipeline] Finalizer for ${toolName} threw (${message}) — falling back to defaultFinalizer`);
      if (fn === this.defaultFinalizer) {
        return { content: outcome.kind === 'success' ? (typeof raw === 'string' ? raw : raw === undefined ? '' : JSON.stringify(raw)) : `Tool ${outcome.kind}: ${outcome.kind === 'error' ? outcome.error : outcome.reason}`, metadata: { outcome: outcome.kind } };
      }
      try {
        return this.defaultFinalizer(raw, outcome);
      } catch (fallbackError) {
        const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        console.warn(`[ToolExecutionPipeline] defaultFinalizer fallback also threw (${fallbackMessage}) — using safe content`);
        return { content: outcome.kind === 'success' ? (typeof raw === 'string' ? raw : raw === undefined ? '' : JSON.stringify(raw)) : `Tool ${outcome.kind}`, metadata: { outcome: outcome.kind } };
      }
    }
  }

  private defaultFinalizer(raw: unknown, outcome: ToolOutcome) {
    const base = (() => {
      switch (outcome.kind) {
        case 'success':
          return typeof raw === 'string' ? raw : JSON.stringify(raw);
        case 'error':
          return `Tool error: ${outcome.error}`;
        case 'deny':
          return `Tool denied: ${outcome.reason}`;
        case 'abstain':
          return `Tool abstained: ${outcome.reason}`;
      }
    })();
    // Tool-owned content invariant
    return { content: base, metadata: { outcome: outcome.kind } };
  }

  private wrapResult(
    outcome: ToolOutcome,
    finalized: { content: string; metadata?: Record<string, string> }
  ) {
    // Finding 7: carry the finalized content/metadata through to the caller so
    // registered per-tool finalizers actually take effect.
    const withFinalized = finalized.metadata
      ? { content: finalized.content, metadata: finalized.metadata }
      : { content: finalized.content };
    switch (outcome.kind) {
      case 'success':
        return { success: true, data: outcome.data, kind: 'success' as const, ...withFinalized };
      case 'error':
        return { success: false, error: outcome.error, kind: 'error' as const, ...withFinalized };
      case 'deny':
        return { success: false, error: `DENY: ${outcome.reason}`, kind: 'deny' as const, ...withFinalized };
      case 'abstain':
        return { success: false, error: `ABSTAIN: ${outcome.reason}`, kind: 'abstain' as const, ...withFinalized };
    }
  }

  resetGuard() {
    this.seen.clear();
  }
}

/**
 * Helper to create a deny outcome for policy checks.
 */
export function deny(reason: string): ToolDeny {
  return { kind: 'deny', reason };
}

/**
 * Helper to create an abstain outcome for capability gaps.
 */
export function abstain(reason: string): ToolAbstain {
  return { kind: 'abstain', reason };
}
