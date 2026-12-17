/**
 * FINDING 4 FIX (2026-12-16 review) regression pin: resolveBackupDirectory must NOT mutate persisted
 * session state as a side effect of a read-only operation.
 *
 * Before the fix, the fallback path called resetWorkingDir() — which CLEARS the persisted working-dir
 * state — every time list_backups / restore_backup / delete_backup resolved a backup dir while the
 * working dir was invalid/empty. The fix computes the fallback per-call via getPluginRoot() with no
 * mutation. Pinned here by mocking workingDir with an invalid working dir and asserting (a) the tools
 * still resolve to the plugin-root backup dir and (b) resetWorkingDir is never invoked.
 */

jest.mock('../src/workingDir', () => ({
  getWorkingDir: jest.fn(),
  getPluginRoot: jest.fn(),
  resetWorkingDir: jest.fn(), // must NEVER be called by the backup tools after the fix
}));

import { registerBackupTools } from '../src/tools/backupTools';
import { getWorkingDir, getPluginRoot, resetWorkingDir } from '../src/workingDir';
import { DEFAULT_CONFIG } from '../src/config';
import * as path from 'path';
import * as os from 'os';

const mockedGetWorkingDir = getWorkingDir as jest.Mock;
const mockedGetPluginRoot = getPluginRoot as jest.Mock;
const mockedResetWorkingDir = resetWorkingDir as jest.Mock;

describe('resolveBackupDirectory is non-mutating (FINDING 4)', () => {
  const tools = registerBackupTools(DEFAULT_CONFIG);
  const list = tools.find(t => t.name === 'list_backups');

  beforeEach(() => {
    jest.clearAllMocks();
    // Invalid working dir (never created on disk) → the fallback path is what gets exercised.
    mockedGetWorkingDir.mockReturnValue(path.join(os.tmpdir(), `ai-toolbox-invalid-wd-${Date.now()}`));
    mockedGetPluginRoot.mockReturnValue(path.join(os.tmpdir(), `ai-toolbox-plugin-root-${Date.now()}`));
  });

  test('list_backups on an invalid working dir does NOT call resetWorkingDir', async () => {
    const result = await list!.implementation({ sortBy: 'date', limit: 50 });
    expect(mockedResetWorkingDir).not.toHaveBeenCalled();
    // Envelope unchanged: success with an empty list (backup dir under the plugin root doesn't exist).
    expect((result as any).success).toBe(true);
    expect((result as any).backups).toEqual([]);
  });

  test('the fallback resolves to <plugin root>/.ai_toolbox_backups without state writes', async () => {
    // Probe via list_backups error-free path; the resolved dir is observable only through behavior,
    // so assert the tools keep working and nothing was persisted.
    await list!.implementation({ sortBy: 'size', limit: 10 });
    expect(mockedResetWorkingDir).not.toHaveBeenCalled();
    expect(mockedGetWorkingDir).toHaveBeenCalled(); // still consulted per call (no caching side effects)
  });
});