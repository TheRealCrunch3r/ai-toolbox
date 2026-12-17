/**
 * 🔹 REVIEW FIX (16.12, M-1) — switch_context must NEVER redirect context writes into the plugin/install
 * directory.
 *
 * Pre-fix hazard: ProjectRegistryManager.getContextStoragePath() fell back to the plugin-root store
 * (<plugin dir>/.session_context/.ai_toolbox_memory.msgpack) when the target project had NO LOCAL store —
 * common for StateManager-only projects that keep .<projectName>_memory.msgpack instead. switch_context
 * then repointed ContextStorageManager.workingDirPath at that fallback, so every subsequent context write
 * landed in the plugin/install directory: wiped on every `lms dev --install` (REG-MOVE, FIX #29 incident)
 * and exactly what FIX #24 forbids for sessions.json. Secondary effect: load()'s project_path filter then
 * rejected the target project's own stamped entries, so the switch "lost" them.
 *
 * Fix pinned here: the fallback is REFUSED for the switch target (not-found error instead), while the
 * per-project preference and the read-side default fallback stay intact.
 *
 * Hermeticity: the plugin-root fallback path derives from __dirname (not injectable), so the strict-mode
 * tests hold WHETHER OR NOT this repo's live plugin-root store exists; the read-mode test asserts against
 * the actual repo state. Tool-level tests pin the registry via setDataDirOverride (same seam as
 * tests/registryDataDirMove.test.ts) so registerProject writes never touch shared jest state.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { ProjectRegistryManager, registerContextManagementTools } from '../src/tools/contextManagementTools';
import { setDataDirOverride } from '../src/dataDir';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Locate one tool in a registerContextManagementTools() result by name (memoryApiSelfDescription pattern). */
function findToolByName(tools: Array<{ name?: string; implementation?: (args: Record<string, unknown>) => Promise<unknown> }>, name: string): { implementation?: (args: Record<string, unknown>) => Promise<unknown> } | undefined {
  return tools.find(t => t.name === name) as typeof tools[number];
}

describe('REVIEW FIX M-1 — getContextStoragePath plugin-root fallback semantics', () => {
  let tmp: string;
  let mgr: ProjectRegistryManager;

  beforeEach(() => {
    tmp = makeTempDir('switchctxguard-');
    mgr = new ProjectRegistryManager(path.join(tmp, 'project_registry.json'));
  });

  afterEach(() => {
    ProjectRegistryManager._sessionIndexPathOverride = undefined; // hermetic between tests (manageProjects convention)
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  test('project WITH its own local store → local path returned (per-project preference intact in strict mode)', async () => {
    const projDir = path.join(tmp, 'proj');
    const storePath = path.join(projDir, '.session_context', '.ai_toolbox_memory.msgpack');
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(storePath, ''); // getContextStoragePath only checks existence (fs.access)

    const p = await mgr.getContextStoragePath(projDir, { allowPluginRootFallback: false });
    expect(p).toBe(storePath);
  });

  test('project WITHOUT a local store + strict mode → null (NOT the plugin-root store)', async () => {
    const projDir = path.join(tmp, 'noStore');
    fs.mkdirSync(projDir, { recursive: true });

    const p = await mgr.getContextStoragePath(projDir, { allowPluginRootFallback: false });
    expect(p).toBeNull();
  });

  test('default (read mode) still tries the plugin-root fallback (read semantics unchanged)', async () => {
    const projDir = path.join(tmp, 'noStoreRead');
    fs.mkdirSync(projDir, { recursive: true });

    // The module derives the fallback from ITS OWN __dirname — under ts-jest that is src/tools
    // (.. → <repo>/src; under the production tsup bundle it is dist/ → .. → repo root, where the live
    // store sits). Mirror that derivation so the expectation matches this environment's actual state;
    // under jest the fallback location is normally ABSENT (see tests/contextSearch.test.ts convention),
    // so the default call legitimately resolves to null — the strict-mode tests above are the pin that
    // matters for the fix. Never creates files under the source tree (concurrent-suite safety).
    const moduleDir = path.resolve(__dirname, '..', 'src', 'tools');
    const moduleFallback = path.join(path.resolve(moduleDir, '..'), '.session_context', '.ai_toolbox_memory.msgpack');
    const fallbackExists = fs.existsSync(moduleFallback);

    const p = await mgr.getContextStoragePath(projDir); // default — fallback allowed (read semantics unchanged)

    if (fallbackExists) {
      expect(p).toBe(moduleFallback); // legacy read fallback still reachable for read-side callers
    } else {
      expect(p).toBeNull();
    }
  });
});

describe('REVIEW FIX M-1 — switch_context tool end-to-end', () => {
  let tmp: string;
  let dataDir: string;

  beforeEach(() => {
    tmp = makeTempDir('switchctxtool-');
    dataDir = makeTempDir('switchctxdata-');
    setDataDirOverride(dataDir); // registry writes stay in this test's temp dir (registryDataDirMove seam)
  });

  afterEach(() => {
    setDataDirOverride(undefined); // never leak a test override into later suites
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  test('target WITHOUT its own store → not-found error (no redirect into the plugin/install dir)', async () => {
    // StateManager-only project shape: keeps .<projectName>_memory.msgpack-style state, NO .ai_toolbox_memory.msgpack.
    // Pre-fix this silently switched onto the plugin-root store and repointed ALL writes there.
    const projDir = path.join(tmp, 'stateManagerOnlyProj');
    fs.mkdirSync(projDir, { recursive: true });

    const tools = registerContextManagementTools({} as never);
    const toolDef = findToolByName(tools, 'switch_context');
    expect(toolDef?.implementation).toBeDefined();

    const result = (await toolDef!.implementation!({ target_working_dir_path: projDir })) as {
      success: boolean;
      error?: string;
    };

    expect(result.success).toBe(false);
    expect(result.error).toContain('No context storage found');
  });

  test('target WITH its own store → switch succeeds onto the PROJECT-LOCAL store (behavior intact)', async () => {
    const projDir = path.join(tmp, 'withStoreProj');
    const storePath = path.join(projDir, '.session_context', '.ai_toolbox_memory.msgpack');
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(storePath, '');

    const tools = registerContextManagementTools({} as never);
    const toolDef = findToolByName(tools, 'switch_context');

    const result = (await toolDef!.implementation!({ target_working_dir_path: projDir })) as {
      success: boolean;
      error?: string;
      data?: { switched?: boolean; context_storage_path?: string };
    };

    expect(result.success).toBe(true);
    expect(result.data?.switched).toBe(true);
    expect(result.data?.context_storage_path).toBe(storePath); // the project-local store, never the plugin-root fallback
  });
});