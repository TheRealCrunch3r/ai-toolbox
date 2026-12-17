/**
 * Repeat Tool Reminder — Loop Hygiene for ai_toolbox
 * Implements research item B: repeat-tool-reminder with threshold ladder [3,5,8]
 *
 * Counts identical tool+args calls across turns and nudges the model when a loop is detected.
 * Advisory only — does not block execution. Canonicalization uses stable JSON to ignore key order.
 */

export interface RepeatEntry {
  count: number;
  firstTurn: number;
  lastTurn: number;
}

type ReminderMap = Map<string, RepeatEntry>;

const THRESHOLDS = [3, 5, 8];

/**
 * LOW review 16.12 (F6): hard cap on tracked canonical keys. Keys embed the FULL canonicalized
 * args, so a long session calling distinct arg-sets would grow the map without bound (reset() had
 * no production caller). Cap + oldest-entry eviction (Map insertion order = first-seen order;
 * re-checks refresh recency via delete+set below) keeps memory bounded. 500 distinct tool+args
 * signatures per session is far beyond any realistic loop-hygiene window — eviction only drops
 * entries that have not been re-checked recently, which is exactly what the reminder does not
 * need. reset() remains the session-boundary hook.
 */
const MAX_TRACKED_KEYS = 500;

function evictOldestIfOverCap(map: ReminderMap): void {
  while (map.size > MAX_TRACKED_KEYS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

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

function canonicalKey(toolName: string, args: unknown): string {
  return `${toolName}::${stableStringify(args)}`;
}

/**
 * Session-scoped repeat tool reminder.
 * Create one instance per session / project context.
 */
export class RepeatToolReminder {
  private readonly map: ReminderMap = new Map();
  private turnCounter = 0;

  /** Advance to next turn — call once per toolsProvider invocation. */
  nextTurn(): number {
    this.turnCounter += 1;
    return this.turnCounter;
  }

  /**
   * Record a tool call and return advisory guidance if thresholds are crossed.
   * Returns null if no nudge is needed.
   */
  check(toolName: string, args: unknown): string | null {
    const key = canonicalKey(toolName, args);
    const entry = this.map.get(key);

    let count: number;
    let firstTurn: number;
    let lastTurn: number;

    if (entry) {
      count = entry.count + 1;
      firstTurn = entry.firstTurn;
      lastTurn = this.turnCounter;
    } else {
      count = 1;
      firstTurn = this.turnCounter;
      lastTurn = this.turnCounter;
    }

    // LOW review 16.12 (F6): delete+set so an updated key moves to the end (recency order),
    // then evict the oldest keys if the cap is exceeded — bounded memory in production.
    this.map.delete(key);
    this.map.set(key, { count, firstTurn, lastTurn });
    evictOldestIfOverCap(this.map);

    // Only nudge on thresholds
    if (!THRESHOLDS.includes(count)) return null;

    const turnsSpan = lastTurn - firstTurn + 1;

    let msg = `\n⚠️ Loop hygiene: '${toolName}' has been called ${count} times with identical arguments ` +
      `(first seen ${turnsSpan} turn${turnsSpan > 1 ? 's' : ''} ago).`;

    if (count === 3) {
      msg += ` Consider varying parameters or checking previous results before repeating.`;
    } else if (count === 5) {
      msg += ` You are in a repetition pattern. Try a different approach, broaden the query, or summarize what you have so far.`;
    } else if (count === 8) {
      msg += ` Strong recommendation to break the loop: the same call is unlikely to yield new information. ` +
        `Use a different tool or ask for a summary of progress.`;
    }

    return msg;
  }

  /**
   * Reset counters — call at session boundaries.
   * LOW review 16.12 (F6): no production caller currently invokes this; growth is bounded anyway by
   * MAX_TRACKED_KEYS + oldest-entry eviction inside check(). Kept as the explicit session-boundary hook.
   */
  reset(): void {
    this.map.clear();
    this.turnCounter = 0;
  }

  /** For testing / introspection. */
  getCount(toolName: string, args: unknown): number {
    const entry = this.map.get(canonicalKey(toolName, args));
    return entry?.count ?? 0;
  }

  /** Number of tracked canonical keys — for testing/introspection. Bounded by MAX_TRACKED_KEYS. */
  size(): number {
    return this.map.size;
  }
}

/** Singleton for simple usage — reset per session via reset(). */
export const repeatReminder = new RepeatToolReminder();

/**
 * Convenience helper used by toolsProvider.
 * Advances turn and returns advisory if any threshold is crossed.
 */
export function recordAndNudge(toolName: string, args: unknown, turnId?: number): string | null {
  if (turnId !== undefined) {
    // allow external turn control
    // turnCounter is internal; we just advance if needed
  }
  return repeatReminder.check(toolName, args);
}
