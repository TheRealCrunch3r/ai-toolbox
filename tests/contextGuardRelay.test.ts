import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ContextGuard, type ContextGuardConfig } from '../src/contextGuard';
import { TokenStatsManager, estimateTokensFromChars } from '../src/tokenStatsManager';
import {
  resetCtxZipperRelayCachesForTests,
  setBridgeFileForTests,
} from '../src/utils/ctxZipperRelay';

const config: ContextGuardConfig = {
  tokenLimit: 1000,
  compressionPercent: 90,
  smartReading: false,
  summaryModel: 'test-summary-model',
  terminalFilterEnabled: false,
  terminalFilterLength: 0,
};

const messages = [{ role: 'user', content: 'hello' }];

describe('ContextGuard measurement relay scope and window', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-toolbox-context-relay-'));
    file = path.join(dir, 'relay.json');
    setBridgeFileForTests(file);
    resetCtxZipperRelayCachesForTests();
    TokenStatsManager.resetMidLoopDelta();
    TokenStatsManager.markTurnRelayStart(0);
  });

  afterEach(() => {
    setBridgeFileForTests(null);
    resetCtxZipperRelayCachesForTests();
    TokenStatsManager.resetMidLoopDelta();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('uses only a matching scope and model window, otherwise retains estimation', async () => {
    const guard = new ContextGuard(config);
    const payload = { v: 1, historyHash: 'scope-a', measuredUsed: 500, limit: 1000, stampMs: Date.now() };
    fs.writeFileSync(file, JSON.stringify(payload), 'utf8');

    await expect(guard.countTokens(messages, 0, undefined, undefined, 100, 'scope-a')).resolves.toBe(500);

    fs.writeFileSync(file, JSON.stringify({ ...payload, limit: 2000 }), 'utf8');
    await expect(guard.countTokens(messages, 0, undefined, undefined, 100, 'scope-a'))
      .resolves.toBe(estimateTokensFromChars(100));

    fs.writeFileSync(file, JSON.stringify(payload), 'utf8');
    await expect(guard.countTokens(messages, 0, undefined, undefined, 100))
      .resolves.toBe(estimateTokensFromChars(100));
  });

  it('rejects a matching relay written before the current turn', async () => {
    const guard = new ContextGuard(config);
    const now = Date.now();
    const payload = { v: 1, historyHash: 'scope-a', measuredUsed: 500, limit: 1000, stampMs: now - 1000 };
    fs.writeFileSync(file, JSON.stringify(payload), 'utf8');

    TokenStatsManager.markTurnRelayStart(now - 500);
    await expect(guard.countTokens(messages, 0, undefined, undefined, 100, 'scope-a'))
      .resolves.toBe(estimateTokensFromChars(100));

    TokenStatsManager.markTurnRelayStart(now - 1000);
    await expect(guard.countTokens(messages, 0, undefined, undefined, 100, 'scope-a'))
      .resolves.toBe(500);
  });
});
