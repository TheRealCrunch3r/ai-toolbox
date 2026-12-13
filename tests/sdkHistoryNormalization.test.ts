/**
 * tests/sdkHistoryNormalization.test.ts — 13.12 root-cause fix (owner GO "A"): SDK shape normalization at the
 * promptPreprocessor getMessagesArray() choke point. Pins, with REAL @lmstudio/sdk instances:
 *   P1  instance → plain { role, content } conversion via the SDK's own accessors;
 *   P2  the production hasMeaningfulUserContent gate is FALSE on raw instances (the proven defect) and TRUE on
 *       normalized output — the exact arc-C unblock contract;
 *   P3  plain-object identity passthrough (byte-identical reference — all hermetic fixtures unaffected);
 *   P4  non-object inputs pass through untouched;
 *   P5  accessor throws fall back to the original object (non-fatal contract).
 */
import { ChatMessage } from '@lmstudio/sdk';
import type { ChatMessageData } from '@lmstudio/sdk';
import { normalizeSdkHistoryMessage } from '../src/promptPreprocessor';
import { hasMeaningfulUserContent } from '../src/sessionSummaryPersist';

const userData: ChatMessageData = { role: 'user', content: [{ type: 'text', text: 'switch to ai toolbox' }] };

describe('normalizeSdkHistoryMessage — SDK shape normalization (13.12 arc)', () => {
  it('P1: converts a real ChatMessage instance to plain {role, content} via its accessors', () => {
    const inst = ChatMessage.from(userData);
    // The defect contract itself: instances expose NO own role/content fields.
    expect((inst as unknown as Record<string, unknown>).role).toBeUndefined();
    expect((inst as unknown as Record<string, unknown>).content).toBeUndefined();

    const plain = normalizeSdkHistoryMessage(inst);
    expect(plain.role).toBe('user');
    expect(plain.content).toBe('switch to ai toolbox');
  });

  it('P2: hasMeaningfulUserContent is false on raw instances, true after normalization', () => {
    const inst = ChatMessage.from(userData);
    // Defect proof pin: the gate rejects instance-shaped windows on every message.
    expect(hasMeaningfulUserContent([inst])).toBe(false);
    // Fix contract pin: identical content in normalized shape passes the same production predicate.
    expect(hasMeaningfulUserContent([normalizeSdkHistoryMessage(inst)])).toBe(true);
  });

  it('P3: plain objects pass through byte-identically (same reference)', () => {
    const plainMsg = { role: 'user', content: 'hello there' };
    expect(normalizeSdkHistoryMessage(plainMsg)).toBe(plainMsg);
  });

  it('P4: non-object inputs pass through untouched', () => {
    expect(normalizeSdkHistoryMessage(null)).toBeNull();
    expect(normalizeSdkHistoryMessage('some string')).toBe('some string');
    expect(normalizeSdkHistoryMessage(undefined)).toBeUndefined();
  });

  it('P5: accessor throws fall back to the original object (non-fatal)', () => {
    const hostile = { getRole() { throw new Error('boom'); }, getText: () => 'x' };
    expect(normalizeSdkHistoryMessage(hostile)).toBe(hostile);
  });

  it('P6: non-user roles convert too (assistant/system keep their role value)', () => {
    const assistant = ChatMessage.from({ role: 'assistant', content: [{ type: 'text', text: 'done' }] } as ChatMessageData);
    expect(normalizeSdkHistoryMessage(assistant)).toEqual({ role: 'assistant', content: 'done' });
  });
});