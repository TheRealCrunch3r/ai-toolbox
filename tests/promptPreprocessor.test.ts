/**
 * F1 (17.09 G-B fix) — unit tests for the PURE checkpoint-notice helper exported from promptPreprocessor.ts.
 * No SDK mocks needed by design: buildCheckpointSavedNotice() takes plain values and returns string | null.
 * Context: 17.09 log verdict (memory_1789659390790) — the threshold prompt generated at 17:16:31 was consumed in
 * the same preprocess run with zero user-visible acknowledgement; this helper + its PART B wiring close gap G-B.
 *
 * 🔹 REVIEW FIX (2026-12-16, FINDING 4) — the second half of this file drives the REAL preprocess() end-to-end to
 * pin the raw-text parsing fix: the per-turn answer-language line (and every other notice) is appended to the
 * string RETURNED to the model, but the PARSING consumers (normalizeConfirmationReply / decideProjectSwitch /
 * detectProjectKeyword / detectDirectoryPath / analyzeMessage) must see the user's RAW message. Pre-fix, a
 * production "yes" became "yes\n\nRespond to the user in English." → strict single-word confirmation matching
 * never fired (checkpoint warning re-served every turn; confirmed project switches silently expired) and the
 * polluted text could phantom-match project keywords / directory paths.
 */

// ── FINDING 4 harness mocks (hoisted above the imports below by ts-jest; factory closures only run during tests,
//    after the mockEnv holder is initialized — every referenced holder starts with 'mock' per the hoist rule) ──
jest.mock('../src/sessionSummaryPersist', () => ({ persistGeneratedSessionSummary: jest.fn() }));
jest.mock('../src/updateChecker', () => ({ getPendingUpdateAnnouncement: () => null, LOCAL_VERSION: '0.0.0' }));
jest.mock('../src/uiLabelBake', () => ({ persistConcretePick: () => {} }));
// getStateManager() → undefined keeps executeProjectSwitch()'s identity-rebind off (no StateManager side effects).
jest.mock('../src/toolsProvider', () => ({ getStateManager: () => undefined }));

const mockEnv: { projects: Array<{ name: string; path: string; lastSeen?: number }>; cwd: string } = {
  projects: [],
  cwd: '/fake/current/cwd',
};
jest.mock('../src/workingDir', () => ({
  getWorkingDir: jest.fn(() => mockEnv.cwd),
  setWorkingDir: jest.fn(() => true),
  resolvePath: jest.fn((p: string) => p),
  listRegisteredProjects: jest.fn(() => mockEnv.projects),
  resetWorkingDir: jest.fn(),
}));

import * as os from 'os';
import * as fs from 'fs';
import * as path from 'path';
import { buildCheckpointSavedNotice, detectDirectoryPath, preprocess, setContextGuard } from '../src/promptPreprocessor';
import { autoTracker } from '../src/autoTracker';
import { setCtxZipperDetectedForTests } from '../src/utils/ctxZipperDetector';
import { setWorkingDir } from '../src/workingDir';
// CTX-ZIPPER DEFER (11.12): pin the companion detector to NOT-installed so PART B's native path runs regardless
// of host-machine state (hermetic suites must not depend on installed plugins) — same idiom as the arcC suite.
setCtxZipperDetectedForTests(false);

describe('buildCheckpointSavedNotice (F1 G-B fix, 17.09)', () => {
  it('returns a one-shot notice when the checkpoint saved while a warning was live', () => {
    const out = buildCheckpointSavedNotice({
      snapshotSaved: true,
      warningWasLive: true,
      usagePercent: 183.912,
      sessionId: 'sess_abc123',
    });
    expect(typeof out).toBe('string');
    expect(out).toContain('AUTO-CHECKPOINT SAVED BEFORE COMPRESSION');
    expect(out).toContain('~183.9% of context'); // one-decimal rounding
    expect(out).toContain('(checkpoint sess_abc123)');
    expect(out).not.toContain('<SYSTEM_INSTRUCTION>'); // informational notice, not a YES/NO prompt block
    // 29.12 leak fix (BUGREPORT-acknowledged-checkpoint-leak): regression pin — the notice must carry an
    // explicit no-response directive and must NOT demand a user-visible acknowledgment (that demand leaked
    // into chat as model prose: "Acknowledged — the auto checkpoint ran before compression…").
    expect(out).toContain('Informational only — do not acknowledge');
    expect(out).not.toContain('acknowledge to the user');
  });

  it('returns null when the snapshot did NOT save (warning path behavior unchanged)', () => {
    const out = buildCheckpointSavedNotice({ snapshotSaved: false, warningWasLive: true, usagePercent: 90 });
    expect(out).toBeNull();
  });

  it('returns null when no warning was live in this run', () => {
    const out = buildCheckpointSavedNotice({ snapshotSaved: true, warningWasLive: false, usagePercent: 90, sessionId: 'x' });
    expect(out).toBeNull();
  });

  it('omits unknown/non-finite percent and missing session id gracefully but still notifies', () => {
    for (const pct of [null, Number.NaN]) {
      const out = buildCheckpointSavedNotice({ snapshotSaved: true, warningWasLive: true, usagePercent: pct });
      expect(out).not.toBeNull();
      expect(out).toContain('AUTO-CHECKPOINT SAVED BEFORE COMPRESSION');
      expect(out).not.toContain('% of context');
    }
    const noId = buildCheckpointSavedNotice({ snapshotSaved: true, warningWasLive: true, usagePercent: 50 });
    expect(noId).not.toBeNull();
    expect(noId).not.toContain('(checkpoint ');
  });
});

// ==================== REVIEW FIX (2026-12-16, FINDING 4) — raw-text parsing vs. model-facing notices ====================

describe('FINDING 4 — language line must not pollute confirmation/detection parsing', () => {
  const MAX_TOKENS = 30_000;
  const setWorkingDirMock = setWorkingDir as unknown as jest.Mock;

  /** Minimal ContextGuard surface — counts BELOW threshold so no compression runs; the answer-language line is
   *  appended on every turn regardless (Step 0.5 tail), which is exactly the pollution this fix must survive. */
  function makeGuard(): unknown {
    return {
      updateConfig: () => {},
      countTokens: async () => 5_000,
      getTokenLimit: () => MAX_TOKENS,
      getThreshold: () => 25_000,
      compressHistory: async () => [],
      resetTokenCache: () => {},
    };
  }

  function makeEmptyHistory(): Record<string, unknown> {
    return {
      append: () => {},
      pop: () => {},
      getLength: () => 0,
      at: () => null,
      getMessagesArray: () => [],
    };
  }

  function makeCtl(): Parameters<typeof preprocess>[0] {
    const values: Record<string, unknown> = {
      contextGuardCompressionPercent: 90,
      documentRAG: false,
      temporalAwareness: false,   // deterministic return strings
      language: 'en',             // deterministic turnLang → answer line "Respond to the user in English."
      autoTrackingEnabled: true,
      autoTrackTokenThreshold: 75,
    };
    return {
      client: undefined,
      abortSignal: new AbortController().signal,
      pullHistory: async () => makeEmptyHistory(),
      getGlobalPluginConfig: (_schematics: unknown) => ({ get: (k: string): unknown => values[k] }),
    } as unknown as Parameters<typeof preprocess>[0];
  }

  function makeUserMessage(text: string): Parameters<typeof preprocess>[1] {
    return { getText: async () => text, getFiles: () => [] } as unknown as Parameters<typeof preprocess>[1];
  }

  let originalCwd: string;
  let flushSpy: jest.SpyInstance;
  let saveSpy: jest.SpyInstance;

  beforeEach(() => {
    originalCwd = process.cwd();
    mockEnv.projects = [];
    mockEnv.cwd = '/fake/current/cwd';
    setWorkingDirMock.mockClear();
    // Hygiene: the autoTracker singleton must start each case in IDLE with no pending warning.
    autoTracker.resetTokenThreshold();
    autoTracker.consumePendingConfirmation();
    // Deterministic storage seams — the YES-save path must not touch any real store.
    flushSpy = jest.spyOn(autoTracker, 'flushActionsToMemory').mockResolvedValue(0);
    saveSpy = jest.spyOn(autoTracker, 'autoSaveSessionMemory').mockResolvedValue({ saved: true, sessionId: 'sess_test' });
  });

  afterEach(() => {
    flushSpy.mockRestore();
    saveSpy.mockRestore();
    setContextGuard(null);
    if (process.cwd() !== originalCwd) {
      try { process.chdir(originalCwd); } catch { /* best-effort restore */ }
    }
  });

  it('a checkpoint confirmation reply WITH the language line present is still recognized as YES (consumed)', async () => {
    setContextGuard(makeGuard() as never);
    // Arm the real FSM: IDLE → THRESHOLD_REACHED with a live pending checkpoint warning.
    autoTracker.updateConfig({ autoTrackingEnabled: true, autoTrackTokenThreshold: 75 });
    autoTracker.checkTokenThreshold(80_000, 100_000);
    const armed = autoTracker.checkAndGeneratePrompt(80_000, 100_000);
    expect(armed.triggered).toBe(true);
    expect(autoTracker.hasPendingWarning()).toBe(true);

    const result = await preprocess(makeCtl(), makeUserMessage('yes'));

    // The reply was recognized: FSM moved to CONFIRMED and the warning is consumed (not re-served).
    expect(autoTracker.getState()).toBe('CONFIRMED');
    expect(autoTracker.hasPendingWarning()).toBe(false);
    expect(saveSpy).toHaveBeenCalled(); // the YES path ran the checkpoint save
    // Premise proof: the answer-language line IS on the model-facing string this turn — pre-fix this very
    // pollution is what made normalizeConfirmationReply() miss the single-word 'yes'.
    expect(typeof result).toBe('string');
    expect(result).toContain('Respond to the user in English');
  });

  it('a confirmed project switch executes on a bare "yes" even with the language line present', async () => {
    setContextGuard(makeGuard() as never);
    // Real temp dir as the switch target: process.chdir() inside executeProjectSwitch must succeed hermetically.
    const targetDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aibx-finding4-'));
    mockEnv.projects = [{ name: 'AlphaProject', path: targetDir }];

    try {
      // Turn 1: keyword detection → confirm-first banner; NO switch yet.
      const banner = await preprocess(makeCtl(), makeUserMessage('let me work on AlphaProject'));
      expect(typeof banner).toBe('string');
      expect(banner).toContain('REGISTERED PROJECT DETECTED');
      expect(setWorkingDirMock).not.toHaveBeenCalled();

      // Turn 2: bare "yes" (no keyword) → pending offer must be consumed and the switch executed.
      const result = await preprocess(makeCtl(), makeUserMessage('yes'));
      expect(setWorkingDirMock).toHaveBeenCalledWith(targetDir);
      expect(typeof result).toBe('string');
      // The model-facing string still carries the language line (notices reach the model, parsers saw raw text).
      expect(result).toContain('Respond to the user in English');
    } finally {
      // executeProjectSwitch chdir'd INTO the temp dir — leave it first or Windows refuses to delete it (EPERM).
      try { process.chdir(originalCwd); } catch { /* best-effort */ }
      fs.rmSync(targetDir, { recursive: true, force: true });
    }
  });

  it('detection never sees injected text — a project named like the language line cannot phantom-match', async () => {
    setContextGuard(makeGuard() as never);
    // 'English' appears inside the injected answer line ("Respond to the user in English."). Pre-fix,
    // detectProjectKeyword() ran on the POLLUTED prompt and would match it → phantom switch banner on a bare "yes".
    mockEnv.projects = [{ name: 'English', path: '/projects/english' }];

    const result = await preprocess(makeCtl(), makeUserMessage('yes'));

    expect(typeof result).toBe('string');
    expect(result).not.toContain('REGISTERED PROJECT DETECTED'); // no phantom banner — parsers saw raw 'yes'
    expect(setWorkingDirMock).not.toHaveBeenCalled();            // nothing switched
    expect(result).toContain('Respond to the user in English');  // the line still reaches the model
  });

  // ── 16.12 MEDIUM fix, FINDING 3 — YES-reply checkpoint must normalize SDK-shaped history ──
  it('YES-reply checkpoint maps history through normalizeSdkHistoryMessage before saving', async () => {
    setContextGuard(makeGuard() as never);
    autoTracker.updateConfig({ autoTrackingEnabled: true, autoTrackTokenThreshold: 75 });
    autoTracker.checkTokenThreshold(80_000, 100_000);
    autoTracker.checkAndGeneratePrompt(80_000, 100_000);

    // SDK shape: accessor-only message (role/content behind getRole()/getText(), fields live under .data on
    // live hosts) plus a plain legacy object — the helper converts accessors and passes plain through.
    const sdkUser = { getRole: () => 'user', getText: () => 'refactor the parser module' };
    const plainAssistant = { role: 'assistant', content: 'plain legacy shape' };
    const ctl = makeCtl();
    ctl.pullHistory = async () => ({
      ...makeEmptyHistory(),
      getMessagesArray: () => [sdkUser, plainAssistant],
    });

    await preprocess(ctl, makeUserMessage('yes'));

    expect(saveSpy).toHaveBeenCalled();
    const lastOpts = saveSpy.mock.calls[saveSpy.mock.calls.length - 1][3] as
      | { fullSummaryMessages?: { role?: string; content?: unknown }[] }
      | undefined;
    // Pre-fix the raw instances were passed through → role/content undefined downstream (ARC-C degraded to
    // telemetry-only). Post-fix both entries are plain normalized objects.
    expect(lastOpts?.fullSummaryMessages).toEqual([
      { role: 'user', content: 'refactor the parser module' },
      plainAssistant,
    ]);
  });
});

// ── 16.12 MEDIUM fixes, FINDINGS 1–2 — detectDirectoryPath regexes (pure function, no mocks needed) ──
describe('16.12 findings 1–2 — detectDirectoryPath Windows/Unix path regexes', () => {
  it('FINDING 1: Windows path with trailing prose stops at the whitespace', () => {
    expect(detectDirectoryPath('work in C:\\projects\\app now')).toBe('C:\\projects\\app');
    expect(detectDirectoryPath('open C:\\code\\my-app\\src to edit')).toBe('C:\\code\\my-app\\src');
    expect(detectDirectoryPath('cd C:\\dev')).toBe('C:\\dev');
  });

  it('FINDING 2: Unix multi-segment paths are detected whole (not truncated at first segment)', () => {
    expect(detectDirectoryPath('check /var/log')).toBe('/var/log');
    expect(detectDirectoryPath('ls /home/user/docs, done')).toBe('/home/user/docs');
    expect(detectDirectoryPath('/etc/nginx/nginx.conf')).toBe('/etc/nginx/nginx.conf');
  });

  it('regressions: single-segment Unix paths and URL rejection unchanged', () => {
    expect(detectDirectoryPath('look at /tmp')).toBe('/tmp');
    expect(detectDirectoryPath('see https://medium.com/some/story')).toBeNull(); // URL stripped, no path left
  });
});

// ── 16.12 LOW fixes, FINDINGS 6–7 — detectDirectoryPath relative-path regexes (pure function, no mocks needed) ──
describe('16.12 findings 6–7 — detectDirectoryPath relative-path regexes', () => {
  it('FINDING 6: relative path with trailing prose stops at the whitespace (no prose pollution)', () => {
    // Pre-fix the char class contained a space → "work in ./app now" detected "./app now" (same defect class as 1–2).
    expect(detectDirectoryPath('work in ./app now')).toBe('./app');
    expect(detectDirectoryPath('open ../config/settings.json to edit')).toBe('../config/settings.json');
    expect(detectDirectoryPath('cd ./src')).toBe('./src');
  });

  it('FINDING 7: the Windows-relative alternative was dead — ../ and ..\\ now match', () => {
    // Pre-fix the second option `\.\\.\/` tokenized as "." + escaped BACKSLASH + any-char + "/" and NEVER matched
    // any real relative form: 'cd ../parent/dir' and 'cd ..\dir' both returned null.
    expect(detectDirectoryPath('cd ../parent/dir')).toBe('../parent/dir');
    expect(detectDirectoryPath('cd ..\\dir')).toBe('..\\dir');
    expect(detectDirectoryPath('cd .\\sub')).toBe('.\\sub');
  });

  it('regressions: non-path prose and bare dots stay null', () => {
    expect(detectDirectoryPath('see A.B/C')).toBeNull();   // no ./ or ../ prefix — not a relative path
    expect(detectDirectoryPath('cd ..')).toBeNull();        // bare ".." without a separator — not a path candidate
    expect(detectDirectoryPath('look at /tmp')).toBe('/tmp'); // absolute branch untouched by the relative fixes
  });
});

describe('21.12 quoted/log contexts — detectDirectoryPath must not treat a quoted path as a switch request', () => {
  it('fenced log quoting a Windows path returns null', () => {
    expect(detectDirectoryPath('here is the log:\n```\nEPERM: rmSync C:\\\\Source Code\\\\LM Studio Plugins\\\\ai_toolbox\n```\nwhat does this mean?')).toBeNull();
    expect(detectDirectoryPath('```\ncd /var/log\n```')).toBeNull();
    expect(detectDirectoryPath('unclosed fence:\n```\nC:\\\\dev')).toBeNull();
  });
  it('blockquote and indented code return null; prose path still detects', () => {
    expect(detectDirectoryPath('> error in C:\\\\Source Code\\\\app')).toBeNull();
    expect(detectDirectoryPath('    C:\\\\dev')).toBeNull();
    expect(detectDirectoryPath('work in C:\\\\projects\\\\app now\n```\nC:\\\\Source\n```')).toBe('C:\\\\projects\\\\app');
  });
});

// ==================== TOKEN-LIMIT FALSE URGENCY (23.12) — fresh-session checkpoint suppression ====================
// Pins suggested fix #2 ("skip the warning when the session has few/no turns"). The reported repro fired the 77%
// checkpoint YES/NO gate on the OPENING turn of a fresh session, where occupancy is almost entirely fixed
// structural overhead. The Step 0.5b gate now counts user-role messages and skips checkAndGeneratePrompt() until
// the session is past its opening turn (≥ CHECKPOINT_MIN_USER_MESSAGES = 2). The spy asserts the gate decision
// directly; tokenCount stays low (5_000) so no compression or forced save interferes.

describe('Checkpoint fresh-session suppression (token-limit false urgency, 23.12 — fix #2)', () => {
  const MAX_TOKENS = 30_000;
  let flushSpy: jest.SpyInstance;
  let saveSpy: jest.SpyInstance;

  /** Minimal ContextGuard — counts BELOW the compression threshold so no compression runs; the gate is what we pin. */
  function makeGuard(): unknown {
    return {
      updateConfig: () => {},
      countTokens: async () => 5_000,
      getTokenLimit: () => MAX_TOKENS,
      getThreshold: () => 25_000,
      compressHistory: async () => [],
      resetTokenCache: () => {},
    };
  }

  /** History whose getMessagesArray() holds `pastUserMessages` past user turns (each paired with an assistant
   *  reply); append() adds the CURRENT turn's user message, mirroring preprocess()'s history.append(userMessage). */
  function makeHistoryWithUserCount(pastUserMessages: number): Record<string, unknown> {
    const msgs: Array<{ role?: string; content?: unknown; getText?: () => string }> = [];
    for (let i = 0; i < pastUserMessages; i++) {
      msgs.push({ role: 'user', content: `past user ${i}`, getText: () => `past user ${i}` });
      msgs.push({ role: 'assistant', content: `past reply ${i}`, getText: () => `past reply ${i}` });
    }
    return {
      append: () => { msgs.push({ role: 'user', content: 'current turn', getText: () => 'current turn' }); },
      pop: () => msgs.pop(),
      getLength: () => msgs.length,
      at: (i: number) => msgs[i] ?? null,
      getMessagesArray: () => msgs,
    };
  }

  function makeCtl(history: Record<string, unknown>): Parameters<typeof preprocess>[0] {
    const values: Record<string, unknown> = {
      contextGuardCompressionPercent: 90,
      documentRAG: false,
      temporalAwareness: false,
      language: 'en',
      autoTrackingEnabled: true,
      autoTrackTokenThreshold: 75,
    };
    return {
      client: undefined,
      abortSignal: new AbortController().signal,
      pullHistory: async () => history,
      getGlobalPluginConfig: (_schematics: unknown) => ({ get: (k: string): unknown => values[k] }),
    } as unknown as Parameters<typeof preprocess>[0];
  }

  function makeUserMessage(text: string): Parameters<typeof preprocess>[1] {
    return { getText: async () => text, getFiles: () => [] } as unknown as Parameters<typeof preprocess>[1];
  }

  beforeEach(() => {
    mockEnv.projects = [];
    mockEnv.cwd = '/fake/current/cwd';
    autoTracker.resetTokenThreshold();
    autoTracker.consumePendingConfirmation();
    flushSpy = jest.spyOn(autoTracker, 'flushActionsToMemory').mockResolvedValue(0);
    saveSpy = jest.spyOn(autoTracker, 'autoSaveSessionMemory').mockResolvedValue({ saved: true, sessionId: 'sess_test' });
  });

  afterEach(() => {
    flushSpy.mockRestore();
    saveSpy.mockRestore();
    setContextGuard(null);
  });

  it('does NOT call checkAndGeneratePrompt on the opening turn (1 user message)', async () => {
    setContextGuard(makeGuard() as never);
    const spy = jest.spyOn(autoTracker, 'checkAndGeneratePrompt');
    // Fresh session: only the current user message → 1 user-role message → gate floor (2) not met.
    await preprocess(makeCtl(makeHistoryWithUserCount(0)), makeUserMessage('hello'));
    expect(spy).not.toHaveBeenCalled();
    expect(autoTracker.hasPendingWarning()).toBe(false); // nothing armed on the opening turn
    spy.mockRestore();
  });

  it('calls checkAndGeneratePrompt once the session has 2 user messages', async () => {
    setContextGuard(makeGuard() as never);
    const spy = jest.spyOn(autoTracker, 'checkAndGeneratePrompt');
    // One past user turn + the current message → 2 user-role messages → gate floor met.
    await preprocess(makeCtl(makeHistoryWithUserCount(1)), makeUserMessage('hello'));
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

describe('21.12 plain server-log paste — timestamped [Plugin] stdout: lines are data, not a switch request', () => {
  it('exact 20:07:44 log quoting C:\\\\Source Code path returns null', () => {
    const log = [
      '2026-12-21 20:07:44  [INFO]',
      " [Plugin(crunch3r/ai-toolbox)] stdout: [StateManager] Resolved memory file for 'ai_toolbox': C:\\\\Source Code\\\\LM Studio Plugins\\\\ai_toolbox\\\\.session_context\\\\.ai_toolbox_memory.msgpack",
      '',
      '2026-12-21 20:07:44  [INFO]',
      ' [Plugin(crunch3r/ai-toolbox)] stdout: [SchemaMinifier] Minified 108 tool schemas',
    ].join('\n');
    expect(detectDirectoryPath(log)).toBeNull();
  });
  it('a prose path in the same message still detects (log lines filtered, prose kept)', () => {
    expect(detectDirectoryPath('work in C:\\\\projects\\\\app — see this log:\n2026-12-21 20:07:44  [INFO]\n [Plugin(x)] stdout: C:\\\\Source')).toBe('C:\\\\projects\\\\app');
  });
});
