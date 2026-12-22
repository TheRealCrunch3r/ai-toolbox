/**
 * Dedicated Unit Tests for refactorCodeTools.ts
 * Covers: rename_identifier, move_function, extract_function, unused_import_cleanup, dead_code_detection, dry_run mode
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { registerRefactorCodeTools } from '../src/tools/refactorCodeTools.js';
import type { PluginConfig } from '../src/config.js';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';

// Create isolated test directories per suite to prevent cross-contamination
const TEST_ROOT = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ai-toolbox-refactor-'));

describe('refactor_code Tool — rename_identifier', () => {
  const config: PluginConfig = {} as any; // Mock config for tool registration
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(TEST_ROOT, 'rename-'));
    setWorkingDir(tempDir); // refactor_code gates paths against the working dir
    registerRefactorCodeTools(config);
  });

  afterEach(() => {
    resetWorkingDir();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('should rename a standard function declaration', async () => {
    const filePath = path.join(tempDir, 'test.ts');
    fs.writeFileSync(filePath, `function oldName() { return 42; }\nconsole.log(oldName());`);

    const tools = registerRefactorCodeTools(config);
    const tool = tools.find(t => t.name === 'refactor_code');
    expect(tool).toBeDefined();

    await (tool as any).implementation({
      file_path: filePath,
      operation: 'rename_identifier',
      old_name: 'oldName',
      new_name: 'newName'
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain('function newName()');
    expect(updated).toContain('console.log(newName());');
    expect(updated).not.toMatch(/\boldName\b/); // Use word boundary to avoid substring false positives like "oldNames"
  });

  test('should rename variables and identifiers across scope', async () => {
    const filePath = path.join(tempDir, 'scope.ts');
    fs.writeFileSync(filePath, `let count: number; function init() { count = 0; }`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'rename_identifier',
      old_name: 'count',
      new_name: 'counter'
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain('let counter: number');
    expect(updated).toContain('counter = 0');
    // Use word boundary \b to ensure we aren't just checking for the substring "count" inside "counter"
    expect(updated).not.toMatch(/\bcount\b/); 
  });

  test('should NOT rename property keys or object-literal keys (scope-aware rename)', async () => {
    const filePath = path.join(tempDir, 'propkeys.ts');
    fs.writeFileSync(filePath, `const obj = { oldName: 1 };\nconst other = { oldName: 2 };\nfunction oldName() { return 3; }\nconsole.log(obj.oldName, other.oldName, oldName());`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'rename_identifier',
      old_name: 'oldName',
      new_name: 'renamedFn'
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain('function renamedFn()');
    expect(updated).toContain('renamedFn()'); // call reference renamed
    expect(updated).toContain('obj.oldName');   // member-expression property key preserved
    expect(updated).toContain('other.oldName'); // member-expression property key preserved
    expect(updated).toContain('oldName: 1');    // object-literal key preserved
    expect(updated).toContain('oldName: 2');
  });

  test('should NOT rename shadowed bindings with the same name in nested scopes', async () => {
    const filePath = path.join(tempDir, 'shadow.ts');
    fs.writeFileSync(filePath, `const shared = 'outer';\nfunction inner() { const shared = 'inner-shadow'; return shared; }\nconsole.log(shared);`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'rename_identifier',
      old_name: 'shared',
      new_name: 'unique'
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain(`const unique = 'outer'`);
    expect(updated).toContain(`console.log(unique)`);
    // The inner shadowed binding and its reference must be untouched
    expect(updated).toContain(`const shared = 'inner-shadow'`);
    expect(updated).toContain(`return shared`);
  });

  test('should rename JSX component usages of the binding', async () => {
    const filePath = path.join(tempDir, 'jsx.tsx');
    fs.writeFileSync(filePath, `function OldName() { return <span />; }\nexport default function App() { return <OldName />; }`);

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'rename_identifier',
      old_name: 'OldName',
      new_name: 'NewName'
    });

    expect(result.success).toBe(true);
    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain('function NewName()');
    expect(updated).toContain('<NewName');  // JSX usage renamed
    expect(updated).not.toMatch(/\bOldName\b/);
  });

  test('should reject rename when new_name collides with an existing binding', async () => {
    const filePath = path.join(tempDir, 'collision.ts');
    fs.writeFileSync(filePath, `function oldName() { return 1; }\nconst newName = 2;\nconsole.log(oldName(), newName);`);
    const original = fs.readFileSync(filePath, 'utf-8');

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'rename_identifier',
      old_name: 'oldName',
      new_name: 'newName'
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/already exists as a binding/i);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(original); // file untouched on rejection
  });

  test('should fail when old_name is not a binding (e.g. only a property key)', async () => {
    const filePath = path.join(tempDir, 'nobinding.ts');
    fs.writeFileSync(filePath, `const obj = { someProp: 1 };\nconsole.log(obj.someProp);`);

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'rename_identifier',
      old_name: 'someProp',
      new_name: 'otherProp'
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/No binding named/);
  });
});

describe('refactor_code Tool — move_function', () => {
  const config: PluginConfig = {} as any;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(TEST_ROOT, 'move-'));
    setWorkingDir(tempDir);
    registerRefactorCodeTools(config);
  });

  afterEach(() => {
    resetWorkingDir();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('should move a standard function to another file', async () => {
    const sourcePath = path.join(tempDir, 'src.ts');
    const targetPath = path.join(tempDir, 'target.ts');
    fs.writeFileSync(sourcePath, `export function helper() { return "ok"; }\nexport default {}`);
    fs.writeFileSync(targetPath, `const x = 1;`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: sourcePath,
      operation: 'move_function',
      old_name: 'export default {}', // dummy for schema
      function_name: 'helper',
      target_path: targetPath
    });

    const src = fs.readFileSync(sourcePath, 'utf-8');
    const tgt = fs.readFileSync(targetPath, 'utf-8');
    expect(src).not.toContain('function helper()');
    expect(tgt).toContain('function helper()');
  });

  test('should move an arrow function declaration', async () => {
    const sourcePath = path.join(tempDir, 'arrow.ts');
    const targetPath = path.join(tempDir, 'target_arrow.ts');
    fs.writeFileSync(sourcePath, `export const myFn = async (x: number) => x * 2;\nconst y = 1;`);
    fs.writeFileSync(targetPath, `let z = 0;`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: sourcePath,
      operation: 'move_function',
      old_name: 'const y = 1;',
      function_name: 'myFn',
      target_path: targetPath
    });

    const src = fs.readFileSync(sourcePath, 'utf-8');
    expect(src).not.toContain('const myFn');
    expect(fs.readFileSync(targetPath, 'utf-8')).toContain('const myFn');
  });

  test('should move a class method', async () => {
    const sourcePath = path.join(tempDir, 'class.ts');
    const targetPath = path.join(tempDir, 'target_class.ts');
    fs.writeFileSync(sourcePath, `class Calculator {\n  add(a: number) { return a; }\n} export {};`);
    fs.writeFileSync(targetPath, `// target`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: sourcePath,
      operation: 'move_function',
      old_name: 'export {};',
      function_name: 'add',
      target_path: targetPath
    });

    const src = fs.readFileSync(sourcePath, 'utf-8');
    expect(src).not.toContain('add(a'); // Method removed from class
    expect(fs.readFileSync(targetPath, 'utf-8')).toContain('add'); // Added to target
  });
});

describe('refactor_code Tool — extract_function', () => {
  const config: PluginConfig = {} as any;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(TEST_ROOT, 'extract-'));
    setWorkingDir(tempDir);
    registerRefactorCodeTools(config);
  });

  afterEach(() => {
    resetWorkingDir();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('should extract code block into a new function', async () => {
    const filePath = path.join(tempDir, 'extract.ts');
    const codeBlock = `const result = value * 2;\nconsole.log(result);`;
    fs.writeFileSync(filePath, `export default {};\n${codeBlock}\n`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'extract_function',
      old_name: codeBlock, // extracted code block passed here now
      new_name: 'processValue',
      start_line: 2, // 1-based, inclusive: lines 2-3 hold the two statements
      end_line: 3
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain('function processValue()');
    expect(updated).not.toContain(codeBlock); // original lines removed
  });

  test('should preserve trailing code outside the extracted range', async () => {
    const filePath = path.join(tempDir, 'extract-trailing.ts');
    // Lines: 1 export default {}; 2-3 extraction target; 4-5 trailing code that MUST survive
    const codeBlock = `const result = value * 2;\nconsole.log(result);`;
    fs.writeFileSync(filePath, `export default {};\n${codeBlock}\nregisterThing();\nexport const trailing = 1;\n`);

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'extract_function',
      old_name: codeBlock,
      new_name: 'processValue',
      start_line: 2,
      end_line: 3
    });

    expect(result.success).toBe(true);
    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain('function processValue()');
    expect(updated).toContain('registerThing();');            // trailing code preserved
    expect(updated).toContain('export const trailing = 1;');  // trailing export preserved
    expect(updated).toContain('const result = value * 2');    // moved into the new function body
    expect(updated.indexOf('const result = value * 2')).toBeGreaterThan(updated.indexOf('function processValue()'));
  });

  test('should reject extraction when provided code does not match the line range', async () => {
    const filePath = path.join(tempDir, 'extract-mismatch.ts');
    fs.writeFileSync(filePath, `export default {};\nconst result = value * 2;\nconsole.log(result);\n`);
    const original = fs.readFileSync(filePath, 'utf-8');

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'extract_function',
      old_name: `const wrong = 99;`, // does NOT match lines 2-3
      new_name: 'processValue',
      start_line: 2,
      end_line: 3
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/does not match/i);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(original); // file untouched on rejection
  });

  test('should reject extraction when start_line/end_line are missing', async () => {
    const filePath = path.join(tempDir, 'extract-nolocation.ts');
    const codeBlock = `const result = value * 2;\nconsole.log(result);`;
    fs.writeFileSync(filePath, `export default {};\n${codeBlock}\n`);
    const original = fs.readFileSync(filePath, 'utf-8');

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'extract_function',
      old_name: codeBlock,
      new_name: 'processValue'
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/start_line and end_line/);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(original); // destructive fallback removed
  });

  test('should reject extraction when the range cuts through a statement', async () => {
    const filePath = path.join(tempDir, 'extract-cut.ts');
    fs.writeFileSync(filePath, `const multi = {\n  a: 1,\n  b: 2\n};\nconsole.log(multi);\n`);
    const original = fs.readFileSync(filePath, 'utf-8');

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'extract_function',
      old_name: `console.log(multi);`,
      new_name: 'logMulti',
      start_line: 3, // cuts through the multi-line statement spanning lines 1-4
      end_line: 3
    });

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/cuts through/i);
    expect(fs.readFileSync(filePath, 'utf-8')).toBe(original);
  });
});

describe('refactor_code Tool — unused_import_cleanup', () => {
  const config: PluginConfig = {} as any;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(TEST_ROOT, 'import-'));
    setWorkingDir(tempDir);
    registerRefactorCodeTools(config);
  });

  afterEach(() => {
    resetWorkingDir();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('should remove entirely unused imports', async () => {
    const filePath = path.join(tempDir, 'unused.ts');
    fs.writeFileSync(filePath, `import { used } from 'lib';\nimport { unused1, unused2 } from 'other';\nconsole.log(used);`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'unused_import_cleanup'
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain("import { used } from 'lib';");
    expect(updated).not.toContain('unused1');
    expect(updated).not.toContain('unused2');
  });

  test('should remove only dead specifiers from mixed imports', async () => {
    const filePath = path.join(tempDir, 'mixed.ts');
    fs.writeFileSync(filePath, `import { used, dead } from 'lib';\nconsole.log(used);`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'unused_import_cleanup'
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain("import { used } from 'lib';"); // dead removed, used kept
  });

  test('should respect TypeScript import type declarations', async () => {
    const filePath = path.join(tempDir, 'type.ts');
    fs.writeFileSync(filePath, `import type { TypeA, UnusedType } from 'types';\nconst val: TypeA | null = null;`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'unused_import_cleanup'
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain("import type { TypeA } from 'types';");
    expect(updated).not.toContain('UnusedType');
  });

  test('should preserve side-effect imports (zero specifiers) even when the rule fires', async () => {
    const filePath = path.join(tempDir, 'sideeffect.ts');
    // 'unused1' forces the removal branch to run; the zero-specifier imports
    // must still survive (Finding 2026-12-16 #1).
    fs.writeFileSync(filePath, `import './styles.css';\nimport './polyfill';\nimport { used } from 'lib';\nimport { unused1 } from 'other';\nconsole.log(used);`);

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'unused_import_cleanup'
    });

    const updated = fs.readFileSync(filePath, 'utf-8');
    expect(updated).toContain("import './styles.css';");
    expect(updated).toContain("import './polyfill';");
    expect(updated).toContain("import { used } from 'lib';");
    expect(updated).not.toContain('unused1');
  });
});

describe('refactor_code Tool — dry_run mode', () => {
  const config: PluginConfig = {} as any;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(TEST_ROOT, 'dryrun-'));
    setWorkingDir(tempDir);
    registerRefactorCodeTools(config);
  });

  afterEach(() => {
    resetWorkingDir();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('should return diff instead of modifying file on rename_identifier', async () => {
    const filePath = path.join(tempDir, 'test.ts');
    const originalContent = `function oldName() { return 42; }\nconsole.log(oldName());`;
    fs.writeFileSync(filePath, originalContent);

    const tools = registerRefactorCodeTools(config);
    const tool = tools.find(t => t.name === 'refactor_code')!;
    const result = await (tool as any).implementation({
      file_path: filePath,
      operation: 'rename_identifier',
      old_name: 'oldName',
      new_name: 'newName',
      dry_run: true
    });

    expect(result.success).toBe(true);
    expect(result.data.dryRun).toBe(true);
    expect(result.data.diff).toBeDefined();
    expect(result.data.diff).toContain('+ function newName()');
    expect(result.data.diff).toContain('- function oldName()');
    
    // Verify file was NOT modified
    const unchanged = fs.readFileSync(filePath, 'utf-8');
    expect(unchanged).toBe(originalContent);
  });

  test('should return diff instead of modifying file on extract_function', async () => {
    const filePath = path.join(tempDir, 'extract.ts');
    const codeBlock = `const result = value * 2;\nconsole.log(result);`;
    fs.writeFileSync(filePath, `export default {};\n${codeBlock}\n`);
    const originalContent = fs.readFileSync(filePath, 'utf-8');

    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: filePath,
      operation: 'extract_function',
      old_name: codeBlock,
      new_name: 'processValue',
      start_line: 2,
      end_line: 3,
      dry_run: true
    });

    const unchanged = fs.readFileSync(filePath, 'utf-8');
    expect(unchanged).toBe(originalContent); // file untouched in dry run
  });
});

describe('refactor_code Tool — dead_code_detection', () => {
  const config: PluginConfig = {} as any;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(TEST_ROOT, 'deadcode-'));
    setWorkingDir(tempDir);
    registerRefactorCodeTools(config);
  });

  afterEach(() => {
    resetWorkingDir();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('should detect unused exported functions', async () => {
    const file1 = path.join(tempDir, 'a.ts');
    const file2 = path.join(tempDir, 'b.ts');
    
    fs.writeFileSync(file1, `export function used() {} export function deadFn() { return true; }`);
    fs.writeFileSync(file2, `import { used } from './a'; console.log(used());`);

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: tempDir,
      operation: 'dead_code_detection'
    });

    expect(result.success).toBe(true);
    // deadFn is exported but never imported or used elsewhere
    const foundDead = result.data.deadExports.some((e: string) => e.includes('deadFn'));
    expect(foundDead).toBe(true);
  });

  test('should ignore exported functions that are imported elsewhere', async () => {
    const file1 = path.join(tempDir, 'util.ts');
    const file2 = path.join(tempDir, 'main.ts');
    
    fs.writeFileSync(file1, `export function helper() {}`);
    fs.writeFileSync(file2, `import { helper } from './util'; helper();`);

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: tempDir,
      operation: 'dead_code_detection'
    });

    expect(result.success).toBe(true);
    expect(result.data.deadExports.length).toBe(0); // helper is used
  });

  test('should return empty list when no dead code exists', async () => {
    const file1 = path.join(tempDir, 'index.ts');
    fs.writeFileSync(file1, `export function alwaysUsed() {} import { alwaysUsed } from './index';`);

    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: tempDir,
      operation: 'dead_code_detection'
    });

    expect(result.success).toBe(true);
    expect(result.data.deadExports.length).toBe(0);
  });
});

describe('refactor_code Tool — Error Handling', () => {
  const config: PluginConfig = {} as any;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(TEST_ROOT, 'errors-'));
    setWorkingDir(tempDir);
    registerRefactorCodeTools(config);
  });

  afterEach(() => {
    resetWorkingDir();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  test('should fail gracefully when file does not exist', async () => {
    const tools = registerRefactorCodeTools(config);
    const result = await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: path.join(tempDir, 'nonexistent.ts'),
      operation: 'rename_identifier',
      old_name: 'foo',
      new_name: 'bar'
    });
    expect(result.success).toBe(false);
    expect(result.error).toContain('File not found');
  });

  test('should fail when move_function target file is missing (creates it)', async () => {
    const sourcePath = path.join(tempDir, 'src.ts');
    fs.writeFileSync(sourcePath, `export function foo() {}`);
    
    const tools = registerRefactorCodeTools(config);
    await (tools.find((t: any) => t.name === 'refactor_code') as any).implementation({
      file_path: sourcePath,
      operation: 'move_function',
      old_name: '',
      function_name: 'foo',
      target_path: path.join(tempDir, 'new_target.ts')
    });

    expect(fs.existsSync(path.join(tempDir, 'new_target.ts'))).toBe(true);
  });
});

