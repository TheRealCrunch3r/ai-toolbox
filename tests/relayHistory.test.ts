import { fingerprintRelayHistory, relayProcessingScope } from '../src/utils/relayHistory.js';

function message(role: string, text: string) {
  return {
    getRole: () => role,
    getText: () => text,
    getToolCallRequests: () => [],
    getToolCallResults: () => [],
  };
}

describe('relay history fingerprint', () => {
  it('matches the ctx-zipper snapshotVersion 2 SHA-256 prefix', () => {
    expect(fingerprintRelayHistory([message('user', 'hello')])).toBe('fd09d117b5bf9bc0');
  });

  it('changes when a tool payload changes', () => {
    const base = message('assistant', 'working');
    const withTool = {
      ...base,
      getToolCallResults: () => [{ toolCallId: 'call-1', content: 'first' }],
    };
    const changed = {
      ...base,
      getToolCallResults: () => [{ toolCallId: 'call-1', content: 'second' }],
    };
    expect(fingerprintRelayHistory([withTool])).not.toBe(fingerprintRelayHistory([changed]));
  });

  it('captures only a nonempty SDK processing-context scope', () => {
    expect(relayProcessingScope({ connector: { processingContextIdentifier: 'turn-42' } })).toBe('pci:turn-42');
    expect(relayProcessingScope({ connector: {} })).toBeNull();
    expect(relayProcessingScope({ connector: { processingContextIdentifier: '' } })).toBeNull();
    expect(relayProcessingScope(null)).toBeNull();
  });

  it('matches the ctx-zipper fingerprint for raw SDK text, tool, and file content', () => {
    const content = [
      { type: 'text', text: 'working' },
      { type: 'toolCallResult', toolCallResult: { toolCallId: 'call-1', content: 'first' } },
      { type: 'file', file: { identifier: 'file-1', content: 'abc' } },
    ];
    const sdkMessage = { getRaw: () => ({ role: 'assistant', content }) };
    expect(fingerprintRelayHistory([sdkMessage])).toBe('35cf8c90f892b41e');
  });
});
