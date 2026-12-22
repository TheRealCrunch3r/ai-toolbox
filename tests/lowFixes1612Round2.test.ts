/**
 * 16.12 LOW-FIX round 2 — pinned against the implementation:
 *  A1. screenshot_desktop: the 10s timeout timer is cleared on completion — no leak, no late fire
 *      (jest.getTimerCount() === 0 after settle; a clock race past the deadline cannot kill).
 *  B3. attachmentResolution legacy read() rung: buffer-AWARE decode — binary attachments pass through
 *      byte-for-byte (pre-fix String() utf-8-decoded them into U+FFFD garbage); text behavior unchanged.
 *      (The identical rung in imageProcessingTools.resolveAttachmentFile carries the same fix.)
 *  C4. generate_ui_component charts: all-zero data renders 0px bars, never NaNpx (max === 0 guarded).
 *  C5. extract_ui_data: ALL matches survive per loop (pre-fix only the LAST match survived — tables
 *      now collect as an array of tables; form fields and list items accumulate across matches).
 *  D6. memory_recall: session expiry uses the entry's OWN ttl_ms (24h default fallback) — pre-fix
 *      both index and fetch hardcoded 24h.
 *  D7. memory_recall: truncated_by_per_item_chars is DERIVED from an actual cut — pre-fix the flag
 *      was reported even when no dominant string field existed to cut.
 *  E8. get_plan: zero-step plan → completionPercentage 0 (pre-fix NaN via 0/0).
 *  F9. restore_session_context: max_chars is a HARD budget — the emitted dossier_text never exceeds
 *      it (pre-fix: truncation marker + notes were appended on top of a body already at the cap).
 *  G10. dead_code_detection: ALL export specifiers are recorded (pre-fix only specifiers[0]).
 *  G11. move_function: remaining references to the moved name are reported in the envelope
 *       (danglingReferences + warning); a clean move carries neither.
 *
 * HERMETIC: everything is seeded under os.tmpdir(); the workingDir seam is the globalThis mock
 * (restoreSessionContext precedent 25.09); the repo's live store is never touched.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EventEmitter } from 'events';
import { encode } from '@msgpack/msgpack';

// workingDir seam — a mutable temp dir per test (restoreSessionContext.test.ts precedent).
// resolvePath is provided too: imageProcessingTools/uiGenerationTools/dataVisualizationTools import it.
jest.mock('../src/workingDir', () => ({
  getWorkingDir: (): string => (globalThis as Record<string, unknown>).__lowfix1612b_wd as string,
  getAllowedBases: (): string[] => [(globalThis as Record<string, unknown>).__lowfix1612b_wd as string],
  setWorkingDir: (d: string): boolean => { (globalThis as Record<string, unknown>).__lowfix1612b_wd = d; return true; },
  resetWorkingDir: (): void => { delete (globalThis as Record<string, unknown>).__lowfix1612b_wd; },
  resolvePath: (p: string): string =>
    path.resolve((globalThis as Record<string, unknown>).__lowfix1612b_wd as string, p),
}));

// child_process mock for the screenshot timeout pin (A1).
jest.mock('child_process', () => ({ spawn: jest.fn() }));

import { spawn as mockedSpawn } from 'child_process';

import { DEFAULT_CONFIG } from '../src/config';
import { resolveProjectName } from '../src/stateManager';
import { resolveAttachmentBuffer } from '../src/utils/attachmentResolution';
import { registerImageProcessingTools } from '../src/tools/imageProcessingTools';
import { registerUiGenerationTools } from '../src/tools/uiGenerationTools';
import { registerMemoryRecallTool, __setMemoryRecallTestOverrides } from '../src/tools/memoryRecallTool';
import { registerTaskPlanningTools } from '../src/tools/taskPlanningTools';
import { registerRestoreSessionContextTool } from '../src/tools/restoreSessionContextTool';
import { registerRefactorCodeTools } from '../src/tools/refactorCodeTools';

const _g = globalThis as Record<string, unknown>;

/** Minimal structural view of the SDK Tool object for direct implementation invocation. */
/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyTool = { name?: string; implementation?: (...args: any[]) => Promise<any> };

function findImpl(tools: AnyTool[], name: string): (...args: any[]) => Promise<any> {
  const t = tools.find((x) => x.name === name);
  if (!t || typeof t.implementation !== 'function') throw new Error(`tool '${name}' not found`);
  return t.implementation;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

// ─── A1 — screenshot_desktop timeout hygiene ────────────────────────────────────────────────────────────

describe('A1 — screenshot_desktop clears its 10s timeout on completion', () => {
  test('no timer survives a successful capture; a clock race past the deadline cannot kill the proc', async () => {
    jest.useFakeTimers();
    try {
      const outPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lowfix1612b-shot-')), 'shot.png');
      fs.writeFileSync(outPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const proc = new EventEmitter() as EventEmitter & { kill: jest.Mock };
      (proc as EventEmitter & { kill: jest.Mock }).kill = jest.fn();
      const spawnMock = mockedSpawn as unknown as jest.Mock;
      spawnMock.mockImplementation(() => {
        // Emit 'close' AFTER the promise executor finished attaching handlers (a native promise microtask
        // runs after the current synchronous execution — the spawn call happens inside the executor).
        // NOT queueMicrotask(): jest.useFakeTimers() fakes queueMicrotask, so a queued emit never fires and
        // the capture promise never settles (22.12: this pin hung instead of measuring the timeout path).
        Promise.resolve().then(() => proc.emit('close', 0));
        return proc;
      });

      const impl = findImpl(registerImageProcessingTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'screenshot_desktop');
      const promise = impl({ outputPath: outPath, format: 'png', quality: 90 });
      const result = await promise;

      expect(result.success).toBe(true);
      // Pre-fix: the 10s setTimeout survived completion → exactly one pending timer remained.
      expect(jest.getTimerCount()).toBe(0);

      // Even if the clock races past the old deadline, nothing may kill after completion.
      jest.advanceTimersByTime(15_000);
      expect((proc as EventEmitter & { kill: jest.Mock }).kill).not.toHaveBeenCalled();

      spawnMock.mockReset();
    } finally {
      jest.useRealTimers();
    }
  });
});

// ─── B3 — attachmentResolution buffer-aware legacy read rung ────────────────────────────────────────────

describe('B3 — attachmentResolution legacy read rung: buffer-aware decode', () => {
  test('binary read() results pass through byte-for-byte (pre-fix: U+FFFD garbage)', async () => {
    const binary = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0xd8, 0x80, 0x42]);
    const handle = {
      name: 'bin.pdf',
      getFilePath: async () => { throw new Error('remote namespace'); }, // force the legacy rung
      read: async () => binary,
    };
    const buf = await resolveAttachmentBuffer(handle);
    expect(buf).not.toBeNull();
    expect((buf as Buffer).equals(binary)).toBe(true);
    // The pre-fix rung produced Buffer.from(String(binary)) — utf-8-decoding the invalid byte run
    // (0xff 0xd8 0x80 …) into U+FFFD replacements and re-encoding → CORRUPTED bytes. Post-fix output
    // must differ from that corrupted form (these bytes are not valid utf-8, so the pre-fix decode
    // cannot round-trip them; equals(binary) above is the positive proof).
    const prefixCorrupted = Buffer.from(String(binary));
    expect((buf as Buffer).equals(prefixCorrupted)).toBe(false);
  });

  test('string read() results keep the identical utf-8 behavior (text attachments unchanged)', async () => {
    const handle = { name: 'note.txt', read: async () => 'hello wörld — utf-8 stays intact' };
    const buf = await resolveAttachmentBuffer(handle);
    expect((buf as Buffer).toString('utf-8')).toBe('hello wörld — utf-8 stays intact');
  });

  test('Uint8Array read() results pass through byte-for-byte', async () => {
    const bytes = new Uint8Array([0x00, 0x01, 0xfe, 0xff]);
    const handle = { name: 'raw.bin', read: async () => bytes };
    const buf = await resolveAttachmentBuffer(handle);
    expect(Buffer.from(buf as Buffer).equals(Buffer.from(bytes))).toBe(true);
  });
});

// ─── C4/C5 — uiGenerationTools ──────────────────────────────────────────────────────────────────────────

describe('C4 — chart generation guards the zero-max division', () => {
  test('all-zero data renders finite 0px bars, never NaNpx', async () => {
    const impl = findImpl(registerUiGenerationTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'generate_ui_component');
    const result = await impl({ component_type: 'chart', chart_data: [{ label: 'a', value: 0 }, { label: 'b', value: 0 }] });
    expect(result.success).toBe(true);
    const html: string = result.data.html;
    expect(html).not.toContain('NaN');
    expect(html).toContain('height: 0px');
  });

  test('non-zero data still scales relative to the max', async () => {
    const impl = findImpl(registerUiGenerationTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'generate_ui_component');
    const result = await impl({ component_type: 'chart', chart_data: [{ label: 'a', value: 10 }, { label: 'b', value: 5 }] });
    expect(result.success).toBe(true);
    const html: string = result.data.html;
    expect(html).toContain('height: 200px');
    expect(html).toContain('height: 100px');
  });
});

describe('C5 — extract_ui_data collects ALL matches', () => {
  test('two tables both survive (pre-fix: only the last match survived)', async () => {
    const impl = findImpl(registerUiGenerationTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'extract_ui_data');
    const result = await impl({
      html_content: '<table><tr><td>one</td></tr></table><table><tr><td>two</td></tr></table>',
      extraction_type: 'table',
    });
    expect(result.success).toBe(true);
    const tables = result.data.tables as string[][][];
    expect(tables).toHaveLength(2);
    expect(tables[0][0][0]).toBe('one');
    expect(tables[1][0][0]).toBe('two');
  });

  test('fields from two forms merge (pre-fix: only the last form)', async () => {
    const impl = findImpl(registerUiGenerationTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'extract_ui_data');
    const result = await impl({
      html_content: '<form><input name="a" type="text"/></form><form><input name="b" type="email"/></form>',
      extraction_type: 'form',
    });
    expect(result.success).toBe(true);
    const fields = result.data.formFields as Array<{ name: string; type: string }>;
    expect(fields).toHaveLength(2);
    expect(fields.map((f) => f.name)).toEqual(['a', 'b']);
    expect(fields[1].type).toBe('email');
  });

  test('items from two lists merge (pre-fix: only the last list)', async () => {
    const impl = findImpl(registerUiGenerationTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'extract_ui_data');
    const result = await impl({
      html_content: '<ul><li>x</li></ul><ol><li>y</li></ol>',
      extraction_type: 'list',
    });
    expect(result.success).toBe(true);
    expect(result.data.items).toEqual(['x', 'y']);
  });
});

// ─── D6/D7 — memoryRecallTool ───────────────────────────────────────────────────────────────────────────

describe('D6/D7 — memory_recall: per-entry TTL + derived truncation flag', () => {
  const mrTmp = path.join(os.tmpdir(), 'lowfix1612b-mr-');
  const storePath = path.join(mrTmp, 'store.msgpack');
  const sessionsPath = path.join(mrTmp, 'sessions.json');
  const nowMr = Date.now();
  const H = 3_600_000;
  const D = 86_400_000;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let mrImpl: (...args: any[]) => Promise<any>;

  beforeAll(() => {
    fs.mkdirSync(mrTmp, { recursive: true });
    const records: unknown[] = [
      // Custom SHORT ttl (1s) at 2h age → expired (pre-fix: fresh — 2h < hardcoded 24h)
      { id: 'ctx_short_ttl', timestamp: nowMr - 2 * H, date: 'd', type: 'decision', title: 'Short custom TTL, 2h old', content: 'c1', scope: 'session', ttl_ms: 1000, project_path: storePath },
      // Custom LONG ttl (100d) at 48h age → fresh (pre-fix: expired — 48h > hardcoded 24h)
      { id: 'ctx_long_ttl', timestamp: nowMr - 48 * H, date: 'd', type: 'decision', title: 'Long custom TTL, 48h old', content: 'c2', scope: 'session', ttl_ms: 100 * D, project_path: storePath },
      // No ttl_ms at 48h age → expired via the 24h DEFAULT fallback
      { id: 'ctx_no_ttl', timestamp: nowMr - 48 * H, date: 'd', type: 'decision', title: 'No TTL, 48h old', content: 'c3', scope: 'session', project_path: storePath },
      // Big content for the D7 positive direction
      { id: 'ctx_big', timestamp: nowMr - H, date: 'd', type: 'pattern', title: 'Big content entry', content: 'C'.repeat(300), scope: 'global', project_path: storePath },
      // Structured (non-string) value over the cap but with NO cuttable dominant field — D7 negative direction
      { key: 'memory_struct', value: { nested: 'x'.repeat(300) }, timestamp: nowMr },
    ];
    fs.writeFileSync(storePath, encode(records));
    fs.writeFileSync(sessionsPath, JSON.stringify({ sessions: [], total_count: 0, last_updated: nowMr }));
    __setMemoryRecallTestOverrides({ storePaths: [storePath], sessionsIndexPathOverride: sessionsPath });
    mrImpl = findImpl(registerMemoryRecallTool(DEFAULT_CONFIG) as unknown as AnyTool[], 'memory_recall');
  });

  afterAll(() => {
    __setMemoryRecallTestOverrides(undefined);
    fs.rmSync(mrTmp, { recursive: true, force: true });
  });

  test('D6 index: expiry follows the entry ttl_ms (24h default fallback intact)', async () => {
    const res = await mrImpl({ mode: 'index' });
    expect(res.success).toBe(true);
    const rows = res.data.rows as Array<{ id: string; expired?: boolean }>;
    const short = rows.find((r) => r.id === 'ctx_short_ttl');
    const long = rows.find((r) => r.id === 'ctx_long_ttl');
    const noTtl = rows.find((r) => r.id === 'ctx_no_ttl');
    expect(short?.expired).toBe(true);      // 2h > 1s custom TTL (pre-fix: not expired)
    expect(long?.expired).toBeUndefined();  // 48h < 100d custom TTL (pre-fix: expired)
    expect(noTtl?.expired).toBe(true);      // 48h > 24h default (fallback preserved)
  });

  test('D6 fetch: _status expired flag follows the entry ttl_ms', async () => {
    const res = await mrImpl({ mode: 'fetch', ids: ['ctx_short_ttl', 'ctx_long_ttl'] });
    expect(res.success).toBe(true);
    const found = res.data.found as Array<{ id: string; record: Record<string, unknown> }>;
    const shortHit = found.find((f) => f.id === 'ctx_short_ttl');
    const longHit = found.find((f) => f.id === 'ctx_long_ttl');
    expect(shortHit?.record._status).toBe('expired_session_ttl');
    expect(longHit?.record._status).toBeUndefined();
  });

  test('D7: over-cap record with NO cuttable dominant field is NOT flagged as truncated', async () => {
    const res = await mrImpl({ mode: 'fetch', ids: ['memory_struct'], per_item_chars: 100 });
    expect(res.success).toBe(true);
    const hit = (res.data.found as Array<Record<string, unknown>>).find((f) => f.id === 'memory_struct');
    expect(hit).toBeDefined();
    // Pre-fix: truncated_by_per_item_chars:true + original_chars while the record went out UNCHANGED.
    expect(hit?.truncated_by_per_item_chars).toBeUndefined();
    expect(hit?.original_chars).toBeUndefined();
    const value = (hit?.record as { value?: { nested?: string } }).value;
    expect(value?.nested).toHaveLength(300); // untouched
  });

  test('D7: a genuinely cut record still carries the flag (positive direction intact)', async () => {
    const res = await mrImpl({ mode: 'fetch', ids: ['ctx_big'], per_item_chars: 100 });
    expect(res.success).toBe(true);
    const hit = (res.data.found as Array<Record<string, unknown>>).find((f) => f.id === 'ctx_big');
    expect(hit?.truncated_by_per_item_chars).toBe(true);
    expect(typeof hit?.original_chars).toBe('number');
    expect((hit?.record as { _truncated_field?: string })._truncated_field).toBe('content');
    expect(((hit?.record as { content?: string }).content ?? '').length).toBeLessThanOrEqual(100);
  });
});

// ─── E8 — taskPlanningTools zero-step progress ──────────────────────────────────────────────────────────

describe('E8 — get_plan guards the zero-step division', () => {
  test('zero-step plan reports completionPercentage 0, never NaN', async () => {
    const wd = fs.mkdtempSync(path.join(os.tmpdir(), 'lowfix1612b-plan-'));
    _g.__lowfix1612b_wd = wd;
    try {
      fs.mkdirSync(path.join(wd, '.session_context'), { recursive: true });
      fs.writeFileSync(
        path.join(wd, '.session_context', '.ai_toolbox_plans.json'),
        JSON.stringify({
          version: 1,
          plans: { plan_zero: { goal: 'Zero-step plan', steps: [], createdAt: Date.now(), updatedAt: Date.now() } },
        }),
      );

      const impl = findImpl(registerTaskPlanningTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'get_plan');
      const res = await impl({});
      expect(res.success).toBe(true);
      expect(res.data.progress.totalSteps).toBe(0);
      // Pre-fix: Math.round(0/0 * 100) → NaN.
      expect(res.data.progress.completionPercentage).toBe(0);
      expect(Number.isFinite(res.data.progress.completionPercentage)).toBe(true);
    } finally {
      fs.rmSync(wd, { recursive: true, force: true });
    }
  });
});

// ─── F9 — restoreSessionContextTool hard budget ─────────────────────────────────────────────────────────

describe('F9 — restore_session_context enforces max_chars as a hard budget', () => {
  test('dossier never exceeds max_chars when sections are omitted (marker/notes stay inside the cap)', async () => {
    const wd = fs.mkdtempSync(path.join(os.tmpdir(), 'lowfix1612b-rsc-'));
    _g.__lowfix1612b_wd = wd;
    try {
      const sessionCtxDir = path.join(wd, '.session_context');
      fs.mkdirSync(sessionCtxDir, { recursive: true });
      const STORE_STAMP = path.join(sessionCtxDir, '.ai_toolbox_memory.msgpack');
      const STORE_PROJECT = resolveProjectName(); // seam already points at wd
      const now = Date.now();

      // StateManager-format file: a sizeable summary + a sizeable fact.
      fs.writeFileSync(
        path.join(sessionCtxDir, `.${STORE_PROJECT}_memory.msgpack`),
        encode([
          { key: 'session_summary_latest', timestamp: now, value: {
              task_description: 'S'.repeat(400), accomplishments: 'a', pending_tasks: 'p',
              decisions_made: 'd', context_for_next_session: 'c', timestamp: now, date: 'today' } },
          { key: `memory_${now}`, timestamp: now, value: { fact: 'F'.repeat(400), timestamp: now, date: 'today' } },
        ]),
      );

      // Context store: 8 small substantive entries (dense packing near the cap) + one checkpoint.
      const ctxRecords: unknown[] = [];
      for (let i = 0; i < 8; i++) {
        ctxRecords.push({ id: `ctx_${i}`, timestamp: now - i * 1000, date: 'd', type: 'decision',
          title: `Decision ${i}`, content: 'X'.repeat(60), tags: ['t'], scope: 'global', project_path: STORE_STAMP });
      }
      ctxRecords.push({ id: 'ctx_cp', timestamp: now, date: 'cp', type: 'summary',
        title: 'Checkpoint (50.0%)', content: 'peak (50.0%) usage', tags: ['auto_checkpoint'], scope: 'global', project_path: STORE_STAMP });
      fs.writeFileSync(STORE_STAMP, encode(ctxRecords));

      fs.writeFileSync(path.join(sessionCtxDir, 'sessions.json'), JSON.stringify({
        sessions: [{ task_description: 'sess', timestamp: now, date: 'today' }], total_count: 1, last_updated: now,
      }));

      const impl = findImpl(registerRestoreSessionContextTool(DEFAULT_CONFIG) as unknown as AnyTool[], 'restore_session_context');
      const res = await impl({ max_chars: 1000 });
      expect(res.success).toBe(true);
      const data = res.data as Record<string, unknown>;
      const dossier = data.dossier_text as string;

      expect(data.truncated).toBe(true);
      // THE hard-cap property: pre-fix the dossier could exceed 1000 by marker + notes.
      expect(dossier.length).toBeLessThanOrEqual(1000);
      expect(dossier).toContain('[TRUNCATED at max_chars=1000');
    } finally {
      fs.rmSync(wd, { recursive: true, force: true });
    }
  });
});

// ─── G10/G11 — refactorCodeTools ────────────────────────────────────────────────────────────────────────

describe('G10 — dead_code_detection records ALL export specifiers', () => {
  test('every specifier of a re-export is tracked (pre-fix: only the first)', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowfix1612b-dead-'));
    _g.__lowfix1612b_wd = tempDir;
    try {
      fs.writeFileSync(path.join(tempDir, 'defs.ts'), 'export function alpha() { return 1; }');
      fs.writeFileSync(path.join(tempDir, 'consumer.ts'), "import { alpha } from './defs';\nconsole.log(alpha);");
      // Barrel re-exports two names that are never used anywhere in the scan.
      fs.writeFileSync(path.join(tempDir, 'barrel.ts'), "export { ghost1, ghost2 } from './defs';");

      const impl = findImpl(registerRefactorCodeTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'refactor_code');
      const result = await impl({ file_path: tempDir, operation: 'dead_code_detection' });
      expect(result.success).toBe(true);
      const dead: string[] = result.data.deadExports;
      expect(dead.some((e) => e.includes('ghost1'))).toBe(true);
      expect(dead.some((e) => e.includes('ghost2'))).toBe(true); // pre-fix: never recorded
      expect(dead.some((e) => e.includes('alpha'))).toBe(false); // alpha is imported/used
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe('G11 — move_function reports dangling references', () => {
  test('remaining references to the moved name are reported in the envelope', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowfix1612b-move-'));
    _g.__lowfix1612b_wd = tempDir;
    try {
      const sourcePath = path.join(tempDir, 'src.ts');
      const targetPath = path.join(tempDir, 'target.ts');
      fs.writeFileSync(sourcePath, 'function helper() { return 1; }\nconsole.log(helper());\nexport default {};\n');
      fs.writeFileSync(targetPath, '// target\n');

      const impl = findImpl(registerRefactorCodeTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'refactor_code');
      const result = await impl({ file_path: sourcePath, operation: 'move_function', function_name: 'helper', target_path: targetPath });
      expect(result.success).toBe(true);
      expect(fs.readFileSync(sourcePath, 'utf-8')).not.toContain('function helper()');
      expect(fs.readFileSync(targetPath, 'utf-8')).toContain('helper');

      const dangling = result.data.danglingReferences as Array<{ line: number; text: string }>;
      expect(Array.isArray(dangling)).toBe(true);
      expect(dangling.length).toBeGreaterThanOrEqual(1);
      expect(dangling.some((d) => d.text.includes('helper'))).toBe(true);
      expect(typeof result.data.warning).toBe('string');
      expect(result.data.warning).toContain('helper');
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  test('a clean move (no remaining references) carries no dangling report', async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lowfix1612b-move-clean-'));
    _g.__lowfix1612b_wd = tempDir;
    try {
      const sourcePath = path.join(tempDir, 'src.ts');
      const targetPath = path.join(tempDir, 'target.ts');
      fs.writeFileSync(sourcePath, 'export function solo() { return 1; }\nexport default {};\n');
      fs.writeFileSync(targetPath, '// target\n');

      const impl = findImpl(registerRefactorCodeTools(DEFAULT_CONFIG) as unknown as AnyTool[], 'refactor_code');
      const result = await impl({ file_path: sourcePath, operation: 'move_function', function_name: 'solo', target_path: targetPath });
      expect(result.success).toBe(true);
      expect(result.data.danglingReferences).toBeUndefined();
      expect(result.data.warning).toBeUndefined();
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});