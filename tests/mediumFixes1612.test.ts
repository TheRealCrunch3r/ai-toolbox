/**
 * MEDIUM findings 2026-12-16 — regression pins for the six fixes + two low-priority items:
 *  #1 taskPlanningTools: save() no longer swallows write failures — tools surface success:false.
 *  #2 refactorCodeTools move_function: dry-run never creates the target file (preview touches no disk).
 *  #3 refactorCodeTools dead_code_detection: bounded async scan — node_modules/.git excluded,
 *     file-count + per-file byte caps, scan info reported additively.
 *  #4 recodeEngine + refactorCodeTools: JSX-capable parse plugins (.tsx/.jsx parse instead of
 *     throwing) + JSXIdentifier nodes counted as usage in dead-code and unusedImports scans.
 *  #5 recodeEngine: no-op recodes return original content verbatim — no write, no .bak side effect.
 *  #6 recodeEngine: dry-run diff capped at 100 lines (no uncapped O(m·n) DP on huge files).
 *  low: unusedImports consecutive-unused-specifier removal (splice-during-forEach skipped them).
 *
 * Conventions: hermetic fixtures under os.tmpdir (see taskPlanningTools.test.ts); resetWorkingDir()
 * in afterEach — never leak CWD state between tests.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { registerTaskPlanningTools } from '../src/tools/taskPlanningTools';
import { registerRefactorCodeTools } from '../src/tools/refactorCodeTools';
import { runRecodeEngine } from '../src/tools/recodeTool/recodeEngine';
import { unusedImportsRule } from '../src/tools/recodeTool/rules/unusedImports';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';
import type { PluginConfig } from '../src/config';

type Envelope = { success?: boolean; error?: unknown; data?: Record<string, unknown>; dryRun?: boolean };

const config = {} as PluginConfig;

// ==================== Finding #1 — plan save failures are surfaced ====================

describe('Finding #1 — plan persistence failures surface success:false (no silent loss)', () => {
  let tmpDir: string;

  const invoke = async (name: string, args: Record<string, unknown> = {}): Promise<Envelope> => {
    const tools = registerTaskPlanningTools(config) as unknown as Array<{ name: string; implementation?: (a: Record<string, unknown>) => Promise<Envelope> }>;
    const t = tools.find(x => x.name === name);
    if (!t?.implementation) throw new Error(`tool '${name}' missing`);
    return t.implementation(args);
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plansavefail-'));
    // Make persistence impossible: .session_context exists but is a FILE, so the plan path
    // <wd>/.session_context/.ai_toolbox_plans.json can never be written (write fails, no mkdir).
    fs.writeFileSync(path.join(tmpDir, '.session_context'), 'not-a-directory');
    expect(setWorkingDir(tmpDir)).toBe(true);
  });

  afterEach(() => {
    resetWorkingDir();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('create_plan returns success:false when the plan cannot be persisted (previously success:true with the plan lost)', async () => {
    const res = await invoke('create_plan', { goal: 'g', steps: ['step one'] });
    expect(res.success).toBe(false);
    expect(String(res.error).length).toBeGreaterThan(0);
    expect(String(res.error)).toMatch(/persist|create plan/i);
  });
});

// ==================== Finding #2 — move_function dry-run touches no disk ====================

describe('Finding #2 — move_function dry-run never touches the workspace', () => {
  let tempDir: string;

  const impl = async (args: Record<string, unknown>): Promise<Envelope> => {
    const tools = registerRefactorCodeTools(config) as unknown as Array<{ name: string; implementation: (a: Record<string, unknown>) => Promise<Envelope> }>;
    return tools.find(t => t.name === 'refactor_code')!.implementation(args);
  };

  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'movedry-')); setWorkingDir(tempDir); });
  afterEach(() => { resetWorkingDir(); fs.rmSync(tempDir, { recursive: true, force: true }); });

  it('dry_run previews WITHOUT creating the target file or modifying the source', async () => {
    const sourcePath = path.join(tempDir, 'src.ts');
    const targetPath = path.join(tempDir, 'new_target.ts');
    fs.writeFileSync(sourcePath, `export function helper() { return "ok"; }\nexport default {}`);
    const sourceBefore = fs.readFileSync(sourcePath, 'utf-8');

    const result = await impl({
      file_path: sourcePath,
      operation: 'move_function',
      function_name: 'helper',
      target_path: targetPath,
      dry_run: true,
    });

    expect(result.success).toBe(true);
    expect(result.data?.dryRun).toBe(true);
    expect(fs.existsSync(targetPath)).toBe(false);              // the "preview" must not create files
    expect(fs.readFileSync(sourcePath, 'utf-8')).toBe(sourceBefore); // source untouched
    // The preview still says WHAT WOULD happen:
    expect(String(result.data?.diffTargetFile ?? '')).toContain('function helper()');
  });

  it('non-dry-run still creates the target and moves the function (regression guard)', async () => {
    const sourcePath = path.join(tempDir, 'src2.ts');
    const targetPath = path.join(tempDir, 'new_target2.ts');
    fs.writeFileSync(sourcePath, `export function helper() { return "ok"; }\nexport default {}`);

    const result = await impl({
      file_path: sourcePath,
      operation: 'move_function',
      function_name: 'helper',
      target_path: targetPath,
    });

    expect(result.success).toBe(true);
    expect(fs.existsSync(targetPath)).toBe(true);
    expect(fs.readFileSync(targetPath, 'utf-8')).toContain('function helper()');
    expect(fs.readFileSync(sourcePath, 'utf-8')).not.toContain('function helper()');
  });
});

// ==================== Finding #3 — dead_code_detection bounded scan ====================

describe('Finding #3 — dead_code_detection scan is bounded and skips dependency/VCS dirs', () => {
  let tempDir: string;

  const impl = async (args: Record<string, unknown>): Promise<Envelope> => {
    const tools = registerRefactorCodeTools(config) as unknown as Array<{ name: string; implementation: (a: Record<string, unknown>) => Promise<Envelope> }>;
    return tools.find(t => t.name === 'refactor_code')!.implementation(args);
  };

  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deadscan-')); setWorkingDir(tempDir); });
  afterEach(() => { resetWorkingDir(); fs.rmSync(tempDir, { recursive: true, force: true }); });

  it('node_modules content does NOT count as usage (excluded from the scan)', async () => {
    fs.writeFileSync(path.join(tempDir, 'a.ts'), `export function deadFn() { return true; }\n`);
    const nm = path.join(tempDir, 'node_modules', 'pkg');
    fs.mkdirSync(nm, { recursive: true });
    fs.writeFileSync(path.join(nm, 'consumer.ts'), `import { deadFn } from '../a'; console.log(deadFn());\n`);

    const result = await impl({ file_path: tempDir, operation: 'dead_code_detection' });
    expect(result.success).toBe(true);
    expect((result.data?.deadExports as string[]).some(e => e.includes('deadFn'))).toBe(true);
  });

  it('.git content does NOT count as usage (excluded from the scan)', async () => {
    fs.writeFileSync(path.join(tempDir, 'b.ts'), `export function gitOnly() { return 1; }\n`);
    const gitDir = path.join(tempDir, '.git', 'hooks');
    fs.mkdirSync(gitDir, { recursive: true });
    fs.writeFileSync(path.join(gitDir, 'consumer.ts'), `import { gitOnly } from '../../b'; console.log(gitOnly());\n`);

    const result = await impl({ file_path: tempDir, operation: 'dead_code_detection' });
    expect(result.success).toBe(true);
    expect((result.data?.deadExports as string[]).some(e => e.includes('gitOnly'))).toBe(true);
  });

  it('files above the per-file byte cap are skipped (usage inside them is not counted)', async () => {
    fs.writeFileSync(path.join(tempDir, 'a.ts'), `export function bigOnly() {}\n`);
    // ~600 KB — above the 512 KB per-file cap; valid TS so the OLD code would have counted the usage.
    const padding = 'x'.repeat(600_000);
    fs.writeFileSync(path.join(tempDir, 'big.ts'), `import { bigOnly } from './a';\nexport const pad = '${padding}';\n`);

    const result = await impl({ file_path: tempDir, operation: 'dead_code_detection' });
    expect(result.success).toBe(true);
    expect((result.data?.deadExports as string[]).some(e => e.includes('bigOnly'))).toBe(true);
  });

  it('JSX-tagged usages count as usage (component only used inside JSX is NOT reported dead)', async () => {
    fs.writeFileSync(path.join(tempDir, 'comp.tsx'), `export function Card() { return null; }\nexport function Page() { return <Card />; }\n`);

    const result = await impl({ file_path: tempDir, operation: 'dead_code_detection' });
    expect(result.success).toBe(true);
    expect((result.data?.deadExports as string[]).some(e => e.includes('Card'))).toBe(false);
  });

  it('scan info is reported additively (filesScanned / truncated)', async () => {
    fs.writeFileSync(path.join(tempDir, 'solo.ts'), `export function only() {}\n`);
    const result = await impl({ file_path: tempDir, operation: 'dead_code_detection' });
    const scan = result.data?.scan as { filesScanned?: number; truncated?: boolean };
    expect(scan).toBeDefined();
    expect(typeof scan.filesScanned).toBe('number');
    expect(scan.truncated).toBe(false);
  });
});

// ==================== Finding #4 — JSX files parse + JSX usage counting ====================

describe('Finding #4 — JSX-capable parsing in recodeEngine and refactorCodeTools', () => {
  let tempDir: string;

  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsxparse-')); setWorkingDir(tempDir); });
  afterEach(() => { resetWorkingDir(); fs.rmSync(tempDir, { recursive: true, force: true }); });

  it('recodeEngine parses .tsx without throwing', async () => {
    const f = path.join(tempDir, 'app.tsx');
    fs.writeFileSync(f, `export default function App() {\n  return <div className="x"><span>hi</span></div>;\n}\n`);

    const res = await runRecodeEngine(f, [], { dryRun: true, backup: false }) as Envelope;
    expect(res.success).toBe(true);
    const data = res.data as { changes?: { diff?: string } };
    expect(data?.changes?.diff).toBe('(No changes detected)');
  });

  it('unusedImports does NOT remove a component used only inside JSX', async () => {
    const f = path.join(tempDir, 'jsxcomp.tsx');
    fs.writeFileSync(f, `import { Card } from './card';\nexport default function Page() { return <Card />; }\n`);

    const res = await runRecodeEngine(f, [{ name: 'unusedImports', rule: unusedImportsRule }], { dryRun: false, backup: false }) as Envelope;
    expect(res.success).toBe(true);
    expect(fs.readFileSync(f, 'utf-8')).toContain('import { Card }');
  });

  it('refactor_code rename_identifier works on plain .jsx files (previously threw Unexpected token)', async () => {
    const f = path.join(tempDir, 'comp.jsx');
    fs.writeFileSync(f, `function OldName() { return <span />; }\nexport default function App() { return <OldName />; }\n`);

    const tools = registerRefactorCodeTools(config) as unknown as Array<{ name: string; implementation: (a: Record<string, unknown>) => Promise<Envelope> }>;
    const result = await tools.find(t => t.name === 'refactor_code')!.implementation({
      file_path: f,
      operation: 'rename_identifier',
      old_name: 'OldName',
      new_name: 'NewName',
    });

    expect(result.success).toBe(true);
    const updated = fs.readFileSync(f, 'utf-8');
    expect(updated).toContain('function NewName()');
    expect(updated).toContain('<NewName');
    expect(updated).not.toMatch(/\bOldName\b/);
  });
});

// ==================== Finding #5 — no-op recodes leave the file byte-identical ====================

describe('Finding #5 — no-op recodes never overwrite the file', () => {
  let tempDir: string;

  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nooprecode-')); setWorkingDir(tempDir); });
  afterEach(() => { resetWorkingDir(); fs.rmSync(tempDir, { recursive: true, force: true }); });

  it('real mode with no changes: file stays byte-identical (CRLF preserved), no .bak side effect', async () => {
    const f = path.join(tempDir, 'noop.ts');
    // CRLF on purpose — the Babel generator would normalize EOLs if it rewrote the file.
    fs.writeFileSync(f, 'const a = 1;\r\nconst b = 2;\r\n');
    const before = fs.readFileSync(f);

    const res = await runRecodeEngine(f, [], { dryRun: false, backup: true }) as Envelope;
    expect(res.success).toBe(true);
    expect(fs.readFileSync(f).equals(before)).toBe(true);       // byte-identical — no rewrite
    expect(fs.existsSync(f + '.bak')).toBe(false);              // no backup side effect either
    expect(String((res.data as { message?: string })?.message ?? '')).toContain('No changes');
  });

  it('dry-run no-op reports the original content verbatim', async () => {
    const f = path.join(tempDir, 'noopdry.ts');
    fs.writeFileSync(f, 'const a = 1;\r\nconst b = 2;\r\n');

    const res = await runRecodeEngine(f, [], { dryRun: true, backup: true }) as Envelope;
    expect(res.success).toBe(true);
    const changes = (res.data as { changes?: { original?: string; modified?: string; diff?: string } })?.changes;
    expect(changes?.original).toBe(changes?.modified);
    expect(changes?.diff).toBe('(No changes detected)');
    expect(fs.existsSync(f + '.bak')).toBe(false);
  });

  it('a REAL change still writes the file and creates the .bak (regression guard)', async () => {
    const f = path.join(tempDir, 'realchange.ts');
    fs.writeFileSync(f, `import { unused1 } from 'lib';\nconsole.log('x');\n`);

    const res = await runRecodeEngine(f, [{ name: 'unusedImports', rule: unusedImportsRule }], { dryRun: false, backup: true }) as Envelope;
    expect(res.success).toBe(true);
    expect(fs.existsSync(f + '.bak')).toBe(true);
    expect(fs.readFileSync(f, 'utf-8')).not.toContain('unused1');
  });
});

// ==================== Finding #6 — dry-run diff capped at 100 lines ====================

describe('Finding #6 — recodeEngine dry-run diff is capped (no uncapped DP)', () => {
  let tempDir: string;

  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'diffcap-')); setWorkingDir(tempDir); });
  afterEach(() => { resetWorkingDir(); fs.rmSync(tempDir, { recursive: true, force: true }); });

  it('>100-line file with a real change gets a truncation summary instead of the full diff', async () => {
    const f = path.join(tempDir, 'big.ts');
    const filler = Array.from({ length: 140 }, (_, i) => `const filler${i} = ${i};`).join('\n');
    fs.writeFileSync(f, `import { dead } from 'lib';\n${filler}\n`);

    const res = await runRecodeEngine(f, [{ name: 'unusedImports', rule: unusedImportsRule }], { dryRun: true, backup: false }) as Envelope;
    expect(res.success).toBe(true);
    const changes = (res.data as { changes?: { diff?: string } })?.changes;
    expect(String(changes?.diff ?? '')).toContain('Diff truncated');
  });

  it('small files still get a real unified diff', async () => {
    const f = path.join(tempDir, 'small.ts');
    fs.writeFileSync(f, `import { dead } from 'lib';\nconsole.log('x');\n`);

    const res = await runRecodeEngine(f, [{ name: 'unusedImports', rule: unusedImportsRule }], { dryRun: true, backup: false }) as Envelope;
    expect(res.success).toBe(true);
    const changes = (res.data as { changes?: { diff?: string } })?.changes;
    expect(String(changes?.diff ?? '')).toMatch(/- import \{ dead \} from 'lib';/);
  });
});

// ==================== Low-priority — consecutive unused specifiers ====================

describe('Low-priority — unusedImports removes ALL consecutive unused specifiers', () => {
  let tempDir: string;

  beforeEach(() => { tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'consecutive-')); setWorkingDir(tempDir); });
  afterEach(() => { resetWorkingDir(); fs.rmSync(tempDir, { recursive: true, force: true }); });

  it('import { used, dead1, dead2, dead3 } keeps only used (splice-during-forEach previously kept dead2)', async () => {
    const f = path.join(tempDir, 'multi.ts');
    fs.writeFileSync(f, `import { used, dead1, dead2, dead3 } from 'lib';\nconsole.log(used);\n`);

    const res = await runRecodeEngine(f, [{ name: 'unusedImports', rule: unusedImportsRule }], { dryRun: false, backup: false }) as Envelope;
    expect(res.success).toBe(true);
    const updated = fs.readFileSync(f, 'utf-8');
    expect(updated).toContain("import { used } from 'lib';");
    expect(updated).not.toContain('dead1');
    expect(updated).not.toContain('dead2');
    expect(updated).not.toContain('dead3');
  });
});