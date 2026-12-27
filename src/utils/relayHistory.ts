/**
 * History identity shared with ai-toolbox-ctx-zipper's measurement relay.
 *
 * Keep snapshotVersion 2 and the SHA-256 prefix in sync with compaction.ts:fingerprint(). The fallback
 * scope is a content snapshot, not a host chat id; when the runtime exposes an optional processing
 * context id, both sides use that scope and the consumer also applies a turn-start timestamp gate.
 */

import { createHash } from 'node:crypto';

/**
 * Return the SDK's per-processing-context scope when the installed runtime exposes it.
 * The public controller API has no stable chat id; this optional internal field is only an
 * optimization. Without it, the content fingerprint remains the fallback and a mismatch disables
 * relay consumption instead of risking another turn's measurement.
 */
export function relayProcessingScope(ctl: unknown): string | null {
  const candidate = ctl as { connector?: { processingContextIdentifier?: unknown } } | null;
  const id = candidate?.connector?.processingContextIdentifier;
  return typeof id === 'string' && id.trim() !== '' ? `pci:${id}` : null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

class CircularMessageError extends Error {}

function canonicalScalar(value: unknown): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'undefined') return { $type: 'undefined', value: 'undefined' };
  if (typeof value === 'bigint') return { $type: 'bigint', value: value.toString() };
  if (typeof value === 'symbol') return { $type: 'symbol', value: value.toString() };
  if (typeof value === 'function') return { $type: 'function', value: value.toString() };
  return { $type: typeof value, value: '<unsupported>' };
}

function canonicalAcyclic(value: unknown, seen: Set<object>): unknown {
  if (value === null || typeof value !== 'object') return canonicalScalar(value);
  if (seen.has(value)) throw new CircularMessageError();
  seen.add(value);
  let result: unknown;
  if (Array.isArray(value)) {
    result = value.map(item => canonicalAcyclic(item, seen));
  } else {
    const source = value as Record<string, unknown>;
    const target: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      target[key] = canonicalAcyclic(source[key], seen);
    }
    result = target;
  }
  seen.delete(value);
  return result;
}

function canonicalGraph(value: unknown): unknown {
  const ids = new Map<object, number>();
  let nextId = 0;
  const visit = (input: unknown): unknown => {
    if (input === null || typeof input !== 'object') return canonicalScalar(input);
    if (ids.has(input)) return { $ref: ids.get(input) as number };
    const id = nextId;
    nextId += 1;
    ids.set(input, id);
    if (Array.isArray(input)) return { $array: id, items: input.map(item => visit(item)) };
    const source = input as Record<string, unknown>;
    return {
      $object: id,
      entries: Object.keys(source).sort().map(key => [key, visit(source[key])]),
    };
  };
  return visit(value);
}

function canonicalize(value: unknown): unknown {
  try {
    return canonicalAcyclic(value, new Set<object>());
  } catch (error) {
    if (error instanceof CircularMessageError) return canonicalGraph(value);
    throw error;
  }
}

interface SnapshotMessage {
  getRaw?: () => unknown;
  getText?: () => string;
  getRole?: () => string;
  getToolCallRequests?: () => ReadonlyArray<unknown>;
  getToolCallResults?: () => ReadonlyArray<unknown>;
  hasFiles?: () => boolean;
}

/** Structural mirror of sdkPort.messageSnapshot(), including ordered tool/file parts. */
function snapshotMessage(message: unknown): { role: string; content: unknown } {
  const candidate = message as SnapshotMessage | null;
  let raw: unknown;
  try {
    raw = typeof candidate?.getRaw === 'function' ? candidate.getRaw() : undefined;
  } catch {
    raw = undefined;
  }
  if (isObject(raw) && typeof raw.role === 'string' && Array.isArray(raw.content)) {
    return { role: raw.role, content: canonicalize(raw.content) };
  }

  // Lightweight adapters and tests may provide plain data rather than SDK accessors.
  if (isObject(message) && typeof message.role === 'string' && message.content !== undefined) {
    return { role: message.role, content: canonicalize(message.content) };
  }
  if (candidate === null || typeof candidate.getRole !== 'function' || typeof candidate.getText !== 'function') {
    return { role: '', content: canonicalize(message) };
  }

  const parts: unknown[] = [];
  const text = candidate.getText();
  if (text !== '') parts.push({ type: 'text', text });
  for (const request of candidate.getToolCallRequests?.() ?? []) {
    parts.push({ type: 'toolCallRequest', toolCallRequest: request });
  }
  for (const result of candidate.getToolCallResults?.() ?? []) {
    parts.push({ type: 'toolCallResult', toolCallResult: result });
  }
  if (candidate.hasFiles?.() === true) {
    parts.push({ type: 'file', file: { identifier: 'unavailable', content: 'requires-sdk-client' } });
  }
  return { role: candidate.getRole(), content: canonicalize(parts) };
}

/** Must produce the same value as ctx-zipper fingerprint(messages) with its default namespace. */
export function fingerprintRelayHistory(messages: readonly unknown[]): string {
  const identity = JSON.stringify({
    namespace: '',
    snapshotVersion: 2,
    turns: messages.map(message => {
      const snapshot = snapshotMessage(message);
      return [snapshot.role, JSON.stringify(snapshot.content)];
    }),
  });
  return createHash('sha256').update(identity, 'utf8').digest('hex').substring(0, 16);
}
