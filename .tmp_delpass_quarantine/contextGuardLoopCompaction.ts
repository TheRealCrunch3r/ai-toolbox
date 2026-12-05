/**
 * A4 IN-LOOP COMPACTION (Compaction-Arc AB v2 — P4a, 29.11): PURE chunking + prompt-text primitives for the
 * incremental mid-loop summarization that runs behind config flag `contextGuardCompactionMode` ('off' | 'loop',
 * Default off). The 'off' path never touches this module at all — ulv2BytePin keeps proving byte-identity.
 *
 * OWNER RULING (GO 29.11 ~12:36, chunk sizing = Option A "Prozent + Floor"): each chunk targets 25 % of the
 * compressed span in messages with an absolute floor of 4 — deterministic and pinable in tests, no
 * model-dependent token guessing inside a pure module (density pricing stays behind tailBoundary's seam).
 *
 * Safety contract (mirrors P3a tailBoundary):
 * - A chunk boundary NEVER lands between a tool-call request and its results: when the last message of a planned
 *   chunk still OWNS requests whose results continue in the following chunk, the boundary moves FORWARD past that
 *   whole non-user run — the SAFE-ROUND CUT idiom of computeSafeTailBoundary(), executed with the SAME shared
 *   primitives imported from tailBoundary.js (no second divergent literal).
 * - CallId-Mapping: a repair pushes those owned requests INTO the next chunk; they are emitted exactly once, at
 *   the top of that chunk's prompt text as opaque `[CARRIED-REQUEST n]` markers, so a summarizer never sees an
 *   orphan result and no request is double-counted across chunks.
 * - Reasoning-Handling: best-effort `reasoning` / `thinking` fields ride into the prompt when present
 *   (garbage-tolerant unknown-narrowing, same idiom as tailBoundary's messageChars); their absence changes nothing.
 *
 * Ordering contract with ContextGuard.compressMidLoop(): this module runs AFTER the store-before-prune step —
 * oversized payloads are already pruned to preview + locator before chunking, so a single message cannot blow a
 * chunk out of the summarizer budget (same exposure as the classic single-pass prompt).
 * The incremental LRU disk cache itself is src/compactionChunkCache.ts (A5); this module only PRODUCES the
 * deterministic content hashes it keys on — zero I/O here, jest-testable without mocks.
 */

import { createHash } from 'node:crypto';
import { ownedRequestCountOf } from './tailBoundary.js';

/** Option A floor (owner ruling 29.11): a chunk is never planned with fewer than this many messages. */
export const LOOP_CHUNK_MIN_MESSAGES = 4;

/** Option A target: each chunk aims at this percentage of the compressed span, in MESSAGES (deterministic). */
export const LOOP_CHUNK_TARGET_PCT = 25;

// ==================== Structural message views (ContextMessage carries an index signature) ====================

function roleOfMsg(m: unknown): string | undefined {
  return typeof m === 'object' && m !== null ? ((m as Record<string, unknown>).role as string | undefined) : undefined;
}

/** Best-effort reasoning payload (LM Studio reasoning models expose it as a plain string on the message). */
function reasoningOfMsg(m: unknown): string {
  if (typeof m !== 'object' || m === null) return '';
  const rec = m as Record<string, unknown>;
  for (const key of ['reasoning', 'thinking']) {
    const v = rec[key];
    if (typeof v === 'string') return v;
  }
  return '';
}

/** Best-effort content text — string direct, object with getText() seam next, anything else JSON-stringified. */
function contentTextOfMsg(m: unknown): string {
  const c = typeof m === 'object' && m !== null ? (m as Record<string, unknown>).content : undefined;
  if (typeof c === 'string') return c;
  if (c != null && typeof c === 'object') {
    const t = (c as { getText?: unknown }).getText;
    if (typeof t === 'function') {
      try {
        const out = (t as () => unknown)();
        if (typeof out === 'string') return out;
      } catch { /* fall through */ }
    }
  }
  if (c == null) return '';
  try {
    const s = JSON.stringify(c);
    return typeof s === 'string' ? s : '';
  } catch {
    return '';
  }
}

/** Opaque, stable identifier for one owned tool-call request (call id first, then name/args fingerprint). */
function callIdOfRequest(req: unknown, position: number): string {
  if (typeof req === 'object' && req !== null) {
    const r = req as Record<string, unknown>;
    const explicit = r.callId ?? r.toolCallId ?? r.id;
    if (typeof explicit === 'string' && explicit.length > 0) return explicit.slice(0, 64);
    try {
      // restrict-template-expressions: unknown fields are narrowed to string BEFORE entering the template.
      const namePart = typeof r.name === 'string' ? r.name : '';
      return createHash('sha1').update(`${position}:${namePart}:${JSON.stringify(r.args ?? r.input ?? {})}`).digest('hex').slice(0, 24);
    } catch { /* fall through */ }
  }
  return `pos${position}`;
}

/** All owned tool-call requests of a message (array field first, then the raw-history method seam) — pairing parity with tailBoundary. */
function ownedRequestsOf(m: unknown): Array<{ id: string; name?: string }> {
  if (typeof m !== 'object' || m === null) return [];
  const rec = m as Record<string, unknown>;
  let raw: unknown = rec.toolCallRequests;
  if (!Array.isArray(raw)) {
    try {
      const f = rec.getToolCallRequests;
      if (typeof f === 'function') raw = (f as () => unknown)();
    } catch { /* method seam threw → treat as no owned requests */ }
  }
  if (!Array.isArray(raw)) return [];
  return raw.map((r, i) => ({ id: callIdOfRequest(r, i), name: typeof (r as Record<string, unknown>)?.name === 'string' ? (r as Record<string, unknown>).name as string : undefined }));
}

/** Deterministic canonical serialization of a chunk's messages — the single input to both hash and text. */
function canonicalChunkEntries(messages: readonly unknown[]): Array<{ role: string; content: string; reasoning: string; ownedIds: string[] }> {
  return messages.map((m) => ({
    role: (roleOfMsg(m) || 'user').toUpperCase(),
    content: contentTextOfMsg(m),
    reasoning: reasoningOfMsg(m),
    ownedIds: ownedRequestsOf(m).map((r) => r.id),
  }));
}

// ==================== Chunk planning ====================

/** One planned chunk — indices into the ORIGINAL span (start inclusive, end exclusive). */
export interface LoopChunk {
  start: number;
  end: number;
  /** Deterministic content hash over the canonical entries + carried ids — cache key material for A5. */
  contentHash: string;
  /** Request ids that entered THIS chunk because a safe-round repair pushed them past an earlier boundary. */
  carriedCallIds: string[];
}

export interface LoopChunkPlan {
  chunks: Array<LoopChunk>;
  /** True when at least one planned boundary was moved forward by the SAFE-ROUND CUT repair. */
  adjustedForRound: boolean;
}

function hashEntries(entries: Array<{ role: string; content: string; reasoning: string; ownedIds: string[] }>, carried: readonly string[]): string {
  const payload = JSON.stringify({ e: entries, c: [...carried] });
  return createHash('sha256').update(payload).digest('hex');
}

/**
 * Plan the chunks for ONE compressed span. PURE + deterministic: identical inputs → identical plans (no clock,
 * no randomness, no I/O). Option A sizing (owner ruling 29.11): target = max(4, floor(span × 25 %)); boundaries
 * at every multiple of the target; each boundary is then repaired forward past any owned-request run whose
 * results would be split — mirroring computeSafeTailBoundary's SAFE-ROUND CUT on the shared tailBoundary seam.
 */
export function planLoopChunks(span: readonly unknown[]): LoopChunkPlan {
  const n = span.length;
  if (n === 0) return { chunks: [], adjustedForRound: false };

  const target = Math.max(LOOP_CHUNK_MIN_MESSAGES, Math.floor((n * LOOP_CHUNK_TARGET_PCT) / 100));
  let adjustedForRound = false;

  // Candidate boundaries before repair: every multiple of the target strictly inside the span.
  const cuts: number[] = [];
  for (let c = target; c < n; c += target) cuts.push(c);

  // SAFE-ROUND CUT, left→right so a repaired boundary cannot be pushed backwards by a later one: if the message
  // that would become LAST in chunk k still owns requests, its results start at/after the cut → extend the cut
  // forward past that request's whole non-user run (request + following results up to next user turn / end).
  for (let i = cuts.length - 1; i >= 0; i -= 1) {
    let cut = cuts[i];
    while (cut > 0 && ownedRequestCountOf(span[cut - 1]) > 0) {
      let runEnd = cut - 1;
      while (runEnd < n && roleOfMsg(span[runEnd]) !== 'user') runEnd += 1;
      const repaired = Math.min(runEnd, n);
      if (repaired <= cut) break; // no progress possible — defensive
      cut = repaired;
      adjustedForRound = true;
    }
    if (cut >= n) {
      cuts.splice(i, 1); // repair consumed the rest of the span — drop this boundary entirely
    } else {
      cuts[i] = cut; // WRITE-BACK: a repaired forward position replaces the raw candidate in place
      // A forward repair may swallow LATER (unprocessed, right-side) candidate boundaries — prune them now.
      let j = i + 1;
      while (j < cuts.length && cuts[j] <= cut) j += 1;
      if (j > i + 1) cuts.splice(i + 1, j - i - 1);
    }
  }

  const bounds: number[] = [0];
  for (const c of cuts) if (c < n && (bounds.length === 1 || c > bounds[bounds.length - 1])) bounds.push(c);
  bounds.push(n);

  const chunks: Array<LoopChunk> = [];
  let prevLastIndex = -1; // index of the message LAST in the previous chunk (-1 before the first)
  for (let k = 0; k + 1 < bounds.length; k += 1) {
    const start = bounds[k];
    const end = bounds[k + 1];
    const carried: string[] = [];
    if (prevLastIndex >= 0 && ownedRequestCountOf(span[prevLastIndex]) > 0) {
      // The previous chunk's last message still owns requests that continue here → this chunk CARRIES their ids.
      for (const r of ownedRequestsOf(span[prevLastIndex])) carried.push(r.id);
    }
    chunks.push({ start, end, contentHash: hashEntries(canonicalChunkEntries(span.slice(start, end)), carried), carriedCallIds: carried });
    prevLastIndex = end - 1;
  }
  return { chunks, adjustedForRound };
}

// ==================== Prompt text for one chunk ====================

/**
 * Deterministic prompt text for ONE planned chunk — the same `[ROLE] content` flattening compressHistory() uses
 * (idiom parity), extended with: carried-request markers FIRST (CallId-Mapping contract) and best-effort
 * reasoning lines. PURE; the summarizer call itself lives in ContextGuard (wiring A4.2, cache A5).
 */
export function chunkToPromptText(span: readonly unknown[], chunk: LoopChunk): string {
  const carriedLines = chunk.carriedCallIds.length > 0
    ? `CARRIED TOOL-REQUEST REFERENCES from the previous compressed span (their results appear in THIS section):\n${chunk.carriedCallIds.map((id, i) => `[CARRIED-REQUEST ${i + 1}] id=${id}`).join('\n')}\n\n`
    : '';
  const entries = canonicalChunkEntries(span.slice(chunk.start, chunk.end));
  const body = entries
    .map(({ role, content, reasoning }) => {
      const reasoningLine = reasoning ? `REASONING: ${reasoning}\n` : '';
      return `${reasoningLine}[${role}] ${content}`;
    })
    .join('\n\n');
  return carriedLines + body;
}
