/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unnecessary-type-assertion */
/* eslint-disable @typescript-eslint/no-unsafe-argument */

import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import type { PluginConfig } from '../config.js';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';  // ← Async operations for crash-resilient writes
import * as path from 'node:path';
import { atomicWriteFile } from '../utils/atomicWrite.js';  // ← Shared atomic write utility
import { validatePath } from '../security.js';
import { getWorkingDir } from '../workingDir.js';
import type { Node, Statement, Program, ArrowFunctionExpression } from '@babel/types';
import traverse from '@babel/traverse';
import * as babelParser from '@babel/parser';
import generator, { type GeneratorOptions } from '@babel/generator';
import { runRecodeEngine } from './recodeTool/recodeEngine';
import { unusedImportsRule } from './recodeTool/rules/unusedImports';

// Safe Babel parser interface
type ParseFunction = (code: string, opts: any) => Node;

/** LRU cache entry for Babel parser */
interface ParserCacheEntry {
  parseFn: ParseFunction;
  timestamp: number;
}

const babelParserLRU = new Map<string, ParserCacheEntry>();
const MAX_PARSER_CACHE_SIZE = 5; // Limit to prevent unbounded memory growth
const PARSER_CACHE_TTL_MS = 60_000; // 1 minute TTL for cache entries

// Global fallback for backward compatibility with existing code (dead_code_detection)
let babelParserCache: ParseFunction | null = null;

async function getBabelParser(): Promise<ParseFunction> {
  const cacheKey = '@babel/parser';
  
  // Check LRU cache first (LRU eviction on access)
  const cached = babelParserLRU.get(cacheKey);
  if (cached && Date.now() - cached.timestamp < PARSER_CACHE_TTL_MS) {
    return cached.parseFn;
  }
  
  // Try global fallback for backward compatibility
  if (babelParserCache) return babelParserCache;
  
  try {
    // @babel/parser default export is the parse function itself
    const parseFn = typeof babelParser === 'function' ? babelParser : (babelParser.parse as ParseFunction);
    if (!parseFn) throw new Error('Could not locate .parse function in @babel/parser');
    
    // Update LRU cache (move to end by delete + reinsert)
    babelParserLRU.delete(cacheKey);
    babelParserLRU.set(cacheKey, { parseFn, timestamp: Date.now() });
    
    // Evict oldest entry if over limit (Map preserves insertion order)
    while (babelParserLRU.size > MAX_PARSER_CACHE_SIZE) {
      const firstKey = babelParserLRU.keys().next().value;
      if (firstKey !== undefined) {
        babelParserLRU.delete(firstKey);
      } else {
        break;
      }
    }
    
    // Also update global fallback for backward compatibility
    babelParserCache = parseFn;
    
    return parseFn;
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    throw new Error(`Babel parser failed to load: ${errorMsg}`);
  }
}

/** Reset babel module caches (for testing) */
export function resetBabelCache(): void {
  babelParserLRU.clear();
  babelParserCache = null;
}

/** 🔹 FINDING 2026-12-16 #4 (MEDIUM): per-extension parser plugins — JSX files (.tsx/.jsx)
 * throw "Unexpected token" when parsed without the 'jsx' plugin. Single source of truth for
 * every parse site in this file (main file, dead-code scan, move_function target).
 * .ts keeps ['typescript'] only: adding 'jsx' there makes <Foo>bar type-assertion syntax ambiguous. */
export function parsePluginsForFile(filePath: string): string[] {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.tsx') return ['typescript', 'jsx'];
  if (ext === '.ts') return ['typescript'];
  if (ext === '.jsx' || ext === '.js') return ['jsx'];
  return [];
}

/** Minimal Unified Diff Generator */
function generateUnifiedDiff(oldText: string, newText: string): string {
  // Performance guard: limit diff calculation to prevent O(n²) on large files
  const MAX_DIFF_LINES = 100;
  if (oldText.split('\n').length > MAX_DIFF_LINES || newText.split('\n').length > MAX_DIFF_LINES) {
    return '(Diff truncated — file too large for unified diff preview. Max 100 lines.)';
  }
  
  const oldLines = oldText.split('\n');
  const newLines = newText.split('\n');
  
  const m = oldLines.length;
  const n = newLines.length;
  const dp: number[][] = Array(m + 1).fill(null).map(() => new Array(n + 1).fill(0) as number[]);
  
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (oldLines[i - 1] === newLines[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
      else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
    }
  }
  
  let i = m, j = n;
  const ops: { type: 'ctx' | 'del' | 'add', content: string }[] = [];
  
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) {
      ops.unshift({ type: 'ctx', content: oldLines[i - 1] });
      i--; j--;
    } else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) {
      ops.unshift({ type: 'add', content: newLines[j - 1] });
      j--;
    } else {
      ops.unshift({ type: 'del', content: oldLines[i - 1] });
      i--;
    }
  }
  
  let output = '';
  for (let k = 0; k < ops.length; k++) {
    const op = ops[k];
    if (op.type === 'ctx') {
      output += ` ${op.content}\n`;
    } else {
      let startI = k, endI = k;
      while (endI < ops.length && ops[endI].type !== 'ctx') endI++;
      
      const contextStart = Math.max(0, startI - 3);
      let ctxCount = 0;
      for (let c = contextStart; c < startI; c++) { if (ops[c].type === 'ctx') ctxCount++; }
      
      output += `--- Original\n+++ Modified\n@@ -${startI - ctxCount + 1},${endI - startI} @@\n`;
      for (let c = contextStart; c < ops.length && ops[c].type === 'ctx'; c++) {
        if (c >= startI) break;
        output += ` ${ops[c].content}\n`;
      }
      
      for (let x = startI; x < endI; x++) {
        if (ops[x].type === 'del') output += `- ${ops[x].content}\n`;
        else output += `+ ${ops[x].content}\n`;
      }
      
      k = endI - 1;
    }
  }
  
  return output || '(No changes detected)';
}

/** Typed params interface */
interface RefactorCodeParams {
  file_path: string;
  operation: 'rename_identifier' | 'move_function' | 'extract_function' | 'unused_import_cleanup' | 'dead_code_detection';
  old_name?: string;
  new_name?: string;
  function_name?: string;
  target_path?: string;
  extraction_lines?: string;
  start_line?: number;
  end_line?: number;
  dry_run?: boolean;
}

export function registerRefactorCodeTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  tools.push(tool({
    name: 'refactor_code',
    description: 'Perform AST-based code refactoring operations. Supports renaming identifiers (scope-aware: only binding references are renamed, property keys and shadowed bindings are preserved, JSX usages included), moving functions (including Arrow Functions and Class Methods), extracting code blocks into new functions (REQUIRES start_line/end_line: 1-based inclusive line range of the top-level statement(s) to extract in the target file), cleaning up unused imports, and detecting dead code.',
    parameters: {
      file_path: z.string().describe('Path to the file or directory to refactor'),
      operation: z.enum(['rename_identifier', 'move_function', 'extract_function', 'unused_import_cleanup', 'dead_code_detection']).describe('Refactoring operation to perform'),
      old_name: z.string().optional().describe('Old identifier/function name (required for rename and move); for extract_function, the source code text that must match the statements at start_line..end_line'),
      new_name: z.string().optional().describe('New function name (required for extract)'),
      function_name: z.string().optional().describe('Function name to move'),
      target_path: z.string().optional().describe('Target file path for moving functions'),
      extraction_lines: z.string().optional().describe('Line range to extract — deprecated, use old_name with start_line/end_line instead.'),
      start_line: z.number().int().positive().optional().describe('REQUIRED for extract_function: 1-based start line of the first top-level statement to extract (inclusive)'),
      end_line: z.number().int().positive().optional().describe('REQUIRED for extract_function: 1-based end line of the last top-level statement to extract (inclusive). The range must align to full top-level statements and the provided code (old_name) must match them.'),
      dry_run: z.boolean().optional().default(false).describe('If true, return a unified diff preview without modifying files'),
    },
    implementation: async ({ file_path, operation, old_name, new_name, function_name, target_path, start_line, end_line, dry_run }: RefactorCodeParams) => {
      try {
        if (!validatePath(file_path, getWorkingDir())) return { success: false, error: `Path outside working directory: ${file_path}` };
        if (target_path && !validatePath(target_path, getWorkingDir())) return { success: false, error: `Target path outside working directory: ${target_path}` };
        if (operation === 'dead_code_detection') {
          const resolvedPath = path.resolve(file_path);

          let targetDir: string;
          try {
            const st = await fsp.stat(resolvedPath);
            targetDir = st.isFile() ? path.dirname(resolvedPath) : resolvedPath;
          } catch {
            return { success: false, error: `Directory not found: ${resolvedPath}` };
          }

          // 🔹 FINDING 2026-12-16 #3 (MEDIUM): bounded scan — previously walked the whole tree
          // synchronously with no exclusions (node_modules/.git) and no bounds. Now: skip
          // dependency/VCS/build dirs, cap file count + per-file bytes, async IO (siblings' convention).
          const EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage', '.next', '.cache', 'vendor', '.venv', '__pycache__']);
          const MAX_SCAN_FILES = 2000;
          const MAX_SCAN_FILE_BYTES = 512 * 1024; // skip files larger than 512 KB
          const allFiles: string[] = [];
          let scanTruncated = false;
          async function scan(dir: string): Promise<void> {
            if (allFiles.length >= MAX_SCAN_FILES) { scanTruncated = true; return; }
            let entries: fs.Dirent[];
            try {
              entries = await fsp.readdir(dir, { withFileTypes: true });
            } catch { return; } // unreadable dir — skip, never fail the whole scan
            for (const entry of entries) {
              if (allFiles.length >= MAX_SCAN_FILES) { scanTruncated = true; return; }
              const p = path.join(dir, entry.name);
              if (entry.isDirectory()) {
                if (EXCLUDED_DIRS.has(entry.name)) continue; // dependency/VCS/build dirs never scanned
                await scan(p);
              } else if (/\.(ts|tsx|js|jsx)$/i.test(entry.name)) {
                allFiles.push(p);
              }
            }
          }
          await scan(targetDir);

          const exportMap = new Map<string, { name: string; file: string }[]>();
          const usageSet = new Set<string>();

          for (const f of allFiles) {
            try {
              const st = await fsp.stat(f);
              if (st.size > MAX_SCAN_FILE_BYTES) continue; // byte cap — huge files are skipped, never parsed
              const code = await fsp.readFile(f, 'utf-8');

              let localParser: ParseFunction | null = babelParserCache;
              if (!localParser) {
                try {
                  const parseFn = typeof babelParser === 'function' ? babelParser : (babelParser.parse as ParseFunction);
                  if (!parseFn) throw new Error('Could not locate .parse function in @babel/parser');
                  localParser = parseFn;
                  babelParserCache = localParser;
                } catch (err) {
                  throw new Error(`Babel parser unavailable: ${err instanceof Error ? err.message : String(err)}`);
                }
              }

              // 🔹 FINDING 2026-12-16 #4: per-extension plugins — .tsx/.jsx files parsed without
              // 'jsx' threw "Unexpected token" and were silently dropped from the usage scan.
              const ast = localParser(code, { sourceType: 'module', plugins: parsePluginsForFile(f) }) as Program;
              
              // Single-pass optimization: combine export collection + usage tracking in one traversal
              traverse(ast, {
                ExportNamedDeclaration(path) {
                  if (path.node.declaration?.type === 'FunctionDeclaration' || 
                      path.node.declaration?.type === 'ClassDeclaration') {
                    const name = path.node.declaration.id?.name;
                    if (name) exportMap.set(name, [...(exportMap.get(name) || []) as { name: string; file: string }[], { name, file: f }]);
                  } else {
                    // 🔹 LOW fix 16.12 (FINDING 10): record ALL export specifiers — pre-fix only
                    // specifiers[0] was recorded, so `export { a, b, c }` lost b and c from the
                    // dead-export map (never tracked, never correctly reported dead/alive).
                    for (const spec of path.node.specifiers ?? []) {
                      if (spec.type === 'ExportSpecifier') {
                        const name = (spec as any).local?.name;
                        if (name) exportMap.set(name, [...(exportMap.get(name) || []) as { name: string; file: string }[], { name, file: f }]);
                      }
                    }
                  }
                },
                ExportDefaultDeclaration(path) {
                  const decl = path.node.declaration as any;
                  if (decl?.type === 'FunctionDeclaration' || decl?.type === 'ClassDeclaration') {
                    const name = decl.id?.name;
                    if (name && name !== 'default') exportMap.set(name, [...(exportMap.get(name) || []) as { name: string; file: string }[], { name, file: f }]);
                  }
                },
                ImportDeclaration(path) {
                  path.node.specifiers.forEach((s: any) => usageSet.add(s.local.name));
                },
                Identifier(p) {
                  if (p.node.name !== 'default') {
                    // Check if identifier is inside an export declaration using Babel parentPath API
                    let current: any = p.parentPath;
                    let isInsideExport = false;
                    while (current && current.node) {
                      const nodeType = current.node.type;
                      if (nodeType === 'ExportNamedDeclaration' || nodeType === 'ExportDefaultDeclaration') {
                        isInsideExport = true;
                        break;
                      }
                      current = current.parentPath;
                    }
                    
                    if (!isInsideExport) {
                      usageSet.add(p.node.name);
                    }
                  }
                },
                JSXIdentifier(p: any) {
                  // 🔹 FINDING 2026-12-16 #4: JSX-tagged identifiers (<Component/>) are usages too —
                  // without this visitor a component only referenced inside JSX was reported as dead.
                  if (p.node.name !== 'default') usageSet.add(p.node.name);
                },
              });

            } catch (err: any) {
              console.error(`Error parsing ${f}:`, err.message);
            }
          }

          const deadExports: string[] = [];
          for (const [name, locs] of exportMap.entries()) {
            if (!usageSet.has(name)) deadExports.push(`${name} (${locs.map(l => path.relative(targetDir, l.file)).join(', ')})`);
          }

          // Additive scan transparency (FINDING #3): how much was actually scanned and whether bounds truncated it.
          const scanInfo = { filesScanned: allFiles.length, truncated: scanTruncated, maxFiles: MAX_SCAN_FILES, maxFileBytes: MAX_SCAN_FILE_BYTES };
          if (deadExports.length === 0) return { success: true, data: { operation, message: 'No dead code detected.', dryRun: !!dry_run, deadExports: [], scan: scanInfo } };
          
          const msg = `Found ${deadExports.length} unused export(s):\n${deadExports.join('\n')}${scanTruncated ? `\n(Note: scan hit the ${MAX_SCAN_FILES}-file bound — results may be incomplete.)` : ''}`;
          return { success: true, data: { operation, message: msg, dryRun: !!dry_run, deadExports, scan: scanInfo } };
        }

        const resolvedPath = path.resolve(file_path);
        if (!fs.existsSync(resolvedPath)) {
          return { success: false, error: `File not found: ${resolvedPath}` };
        }

        const content = fs.readFileSync(resolvedPath, 'utf-8');
        const genOpts: GeneratorOptions = { compact: false, comments: true, jsescOption: { minimal: true } };

        const parser = await getBabelParser();
        // 🔹 FINDING 2026-12-16 #4: per-extension plugins via parsePluginsForFile() — 'jsx' for
        // .tsx/.jsx (so JSXIdentifier usages parse and scope-aware rename covers <OldName/>),
        // previously .js/.jsx files parsed with NO plugins and threw "Unexpected token".
        const parsePlugins: string[] = parsePluginsForFile(resolvedPath);
        let ast = parser(content, { sourceType: 'module', plugins: parsePlugins }) as Program;

        // Perform the operation
        let success = false;
        let message = '';
        let newContent = content;
        let extraData: any = {};

        if (operation === 'rename_identifier' && old_name && new_name) {
          if (old_name === new_name) {
            return { success: true, data: { operation, message: `Identifier '${old_name}' is already named '${new_name}'; no changes made.`, dryRun: !!dry_run } };
          }

          // Scope-aware rename (Finding 2026-12-16 #2):
          // Use Babel scope analysis so ONLY references to the binding of old_name
          // are renamed. Property keys (obj.old → obj.new), object-literal keys and
          // shadowed bindings with the same name in nested scopes are preserved;
          // JSXIdentifier usages (<OldName/>) are renamed via the same binding
          // references. The outermost binding (program scope preferred) is renamed;
          // inner shadowed bindings are left untouched.
          const bindingCandidates: unknown[] = [];
          traverse(ast as any, {
            Scope(path: any) {
              // Traversal is top-down, so the first candidate is the outermost binding.
              const b = path.scope.getOwnBinding(old_name);
              if (b && !bindingCandidates.includes(b)) bindingCandidates.push(b);
            },
          } as any);

          if (bindingCandidates.length === 0) {
            return { success: false, error: `No binding named '${old_name}' found in ${resolvedPath}. rename_identifier only renames actual bindings (references and JSX usages included; property keys and unrelated same-name bindings are untouched).` };
          }

          const binding: any = bindingCandidates[0];

          // Collision check: reject if new_name is already bound in the
          // binding's scope or any ancestor scope (scope.rename itself does
          // not check for conflicts).
          let checkScope: any = binding.scope;
          while (checkScope) {
            if (checkScope.hasBinding(new_name)) {
              return { success: false, error: `Cannot rename '${old_name}' to '${new_name}': '${new_name}' already exists as a binding in an enclosing scope. Choose a different name.` };
            }
            checkScope = checkScope.parent;
          }

          binding.scope.rename(old_name, new_name);

          newContent = generator(ast, genOpts).code;
          success = true; message = `Renamed identifier '${old_name}' to '${new_name}'`;
        } else if (operation === 'move_function' && function_name && target_path) {
          const resolvedTarget = path.resolve(target_path);
          
          let funcNode: Node | null = null;
          
          traverse(ast, {
            FunctionDeclaration(path) { if (path.node.id?.name === function_name) { funcNode = path.node; path.remove(); } },
            ArrowFunctionExpression(path: any) {
              const arrowFn = path.node as unknown as ArrowFunctionExpression;
              if (arrowFn.body.type === 'BlockStatement') {
                const parentNode = path.parentPath?.node as any;
                if (parentNode && parentNode.id?.name === function_name) { funcNode = path.node; path.remove(); }
              } else {
                const declarator = path.parentPath?.node as any;
                if ((declarator?.kind === 'const' || declarator?.kind === 'let' || declarator?.kind === 'var') && declarator.declarations?.[0]?.id?.name === function_name) { funcNode = path.node; path.remove(); }
              }
            },
          });

          // Fallback for variable declarations with Arrow Functions
          if (!funcNode) {
            traverse(ast, { VariableDeclaration(path: any) { const decl = path.node as any; if ((decl.kind === 'const' || decl.kind === 'let' || decl.kind === 'var') && decl.declarations?.[0]?.id?.name === function_name) { funcNode = path.node; path.remove(); } } });
          }

          // Handle class methods safely by filtering the body array directly
          if (!funcNode) {
            traverse(ast, { ClassBody(path: any) { 
              const methodIdx = path.node.body.findIndex((m: any) => m.key?.name === function_name && m.kind !== 'constructor');
              if (methodIdx !== -1) {
                funcNode = path.node.body[methodIdx];
                path.node.body.splice(methodIdx, 1);
              }
            }});
          }

          if (!funcNode) return { success: false, error: `Function '${function_name}' not found in ${resolvedPath}` };

          let targetContent = '';
          const actualTargetPath = target_path || '';
          if (fs.existsSync(actualTargetPath)) {
            targetContent = fs.readFileSync(actualTargetPath, 'utf-8');
          } else if (!dry_run) {
            // 🔹 FINDING 2026-12-16 #2 (MEDIUM): dry-run must not touch disk — the preview branch
            // previously created the empty target file (atomicWriteFile('')), mutating the workspace
            // on a "preview". Only the non-dry-run path creates it; the real content write happens
            // in FINALIZE WRITES below (non-dry-run only).
            await atomicWriteFile(actualTargetPath, '');
          }

          // 🔹 FINDING 2026-12-16 #4: target file parsed with ITS OWN extension's plugins.
          const targetAst = parser(targetContent || 'export {}', { sourceType: 'module', plugins: parsePluginsForFile(actualTargetPath) }) as Program;
          traverse(targetAst, { Program(path) { if (funcNode) path.node.body.push(funcNode as Statement); } });

          newContent = generator(ast, genOpts).code;
          const newTargetContent = generator(targetAst, genOpts).code;

          // 🔹 LOW fix 16.12 (FINDING 11): dangling-reference report — the move removes the definition
          // but leaves callers behind. Scan the post-move SOURCE for remaining references to the moved
          // name and report them in the envelope (dry-run AND final) so the caller can update them or
          // import the function from the target file. Full cross-file rewriting stays out of scope;
          // references in OTHER files (imports elsewhere) are explicitly flagged as unscanned.
          const escapedName = function_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const refPattern = new RegExp(`\\b${escapedName}\\b`);
          const danglingReferences: Array<{ line: number; text: string }> = [];
          const sourceLines = newContent.split('\n');
          for (let li = 0; li < sourceLines.length; li++) {
            if (refPattern.test(sourceLines[li])) {
              danglingReferences.push({ line: li + 1, text: sourceLines[li].trim() });
            }
          }
          if (danglingReferences.length > 0) {
            extraData.danglingReferences = danglingReferences;
            extraData.warning = `Function '${function_name}' was moved, but ${danglingReferences.length} reference(s) to its name remain in the SOURCE file (${resolvedPath}) — update them or import the function from the target file (${resolvedTarget}). References in OTHER files (e.g. import statements elsewhere) were NOT scanned by this operation.`;
          }

          extraData.diffSourceFile = generateUnifiedDiff(content, newContent);
          extraData.diffTargetFile = generateUnifiedDiff(targetContent || '', newTargetContent);
          extraData.newTargetContent = newTargetContent; 
          
          success = true; message = `Moved function '${function_name}' from ${resolvedPath} to ${resolvedTarget}`;
        } else if (operation === 'extract_function' && new_name) {
          const extractedCode = old_name || '';
          if (!extractedCode.trim()) return { success: false, error: 'No code provided for extraction. Please provide the function body as a string.' };

          // Finding 2026-12-16 #3: extraction requires an explicit source location.
          // Without start_line/end_line the old implementation deleted the LAST N
          // top-level statements, silently destroying unrelated trailing code.
          if (start_line === undefined || end_line === undefined) {
            return { success: false, error: 'extract_function requires explicit source location: provide start_line and end_line (1-based, inclusive) identifying the top-level statement(s) to extract in the target file.' };
          }
          if (end_line < start_line) {
            return { success: false, error: `Invalid line range: end_line (${end_line}) must be >= start_line (${start_line}).` };
          }

          try {
            // Parse extracted code directly by wrapping in an IIFE to safely extract body statements without module overhead
            const parserOpts = { sourceType: 'module', plugins: parsePlugins };
            
            const wrapperCode = `(function() {\n${extractedCode}\n})`; 
            const extractedAst = parser(wrapperCode, parserOpts) as Program;
            
            // Extract the function body statements from the IIFE wrapper using traversal
            let extractedStmts: Statement[] = [];
            traverse(extractedAst as any, { FunctionExpression(path) {
              if (path.node.body?.type === 'BlockStatement') {
                extractedStmts = path.node.body.body as Statement[];
              }
            }});

            if (!extractedStmts || extractedStmts.length === 0) return { success: false, error: 'Extracted code block contains no valid statements.' };

            // Locate the top-level statements covering exactly [start_line, end_line]
            // (the parsed root is a File node; reach the Program body via the visitor)
            let programBody: Statement[] | null = null;
            traverse(ast as any, { Program(path: any) { programBody = path.node.body as Statement[]; } });
            if (!programBody) return { success: false, error: `Could not read top-level statements of ${resolvedPath}.` };
            const body = programBody as Statement[];
            const selectedIndexes: number[] = [];
            for (let i = 0; i < body.length; i++) {
              const loc = (body[i] as any).loc;
              if (!loc) continue;
              const stmtStart: number = loc.start.line;
              const stmtEnd: number = loc.end.line;
              if (stmtStart >= start_line && stmtEnd <= end_line) {
                selectedIndexes.push(i);
              } else if (stmtStart <= end_line && stmtEnd >= start_line) {
                return { success: false, error: `Line range ${start_line}-${end_line} cuts through a top-level statement spanning lines ${stmtStart}-${stmtEnd}. Provide a range aligned to complete top-level statements.` };
              }
            }
            if (selectedIndexes.length === 0) {
              return { success: false, error: `No top-level statements found within lines ${start_line}-${end_line} of ${resolvedPath}.` };
            }

            // Verify the provided code corresponds to the located statements
            // (normalized source comparison, comments and formatting ignored)
            const normalize = (code: string) => code.replace(/\s+/g, ' ').trim();
            const cmpOpts: GeneratorOptions = { ...genOpts, comments: false };
            const fileStmtCode = selectedIndexes.map(i => generator(body[i], cmpOpts).code).join('\n');
            const extractedStmtCode = extractedStmts.map(s => generator(s, cmpOpts).code).join('\n');
            if (normalize(fileStmtCode) !== normalize(extractedStmtCode)) {
              return { success: false, error: `The provided code does not match the statements at lines ${start_line}-${end_line} of ${resolvedPath}. Provide the exact source of those top-level statement(s).` };
            }

            const tempFn = parser(`function ${new_name}() {}`, parserOpts);
            let newFunctionNode: Node | null = null;

            traverse(tempFn as Program, { FunctionDeclaration(path) { if (path.node.body?.type === 'BlockStatement') { path.node.body.body = extractedStmts; newFunctionNode = path.node; } } });

            if (!newFunctionNode) return { success: false, error: `Could not create function '${new_name}' from extracted code.` };

            // Remove ONLY the located statements (never trailing/other code), then append the new function
            for (let k = selectedIndexes.length - 1; k >= 0; k--) {
              body.splice(selectedIndexes[k], 1);
            }
            body.push(newFunctionNode as Statement);

            newContent = generator(ast, genOpts).code;
            
            success = true; message = `Successfully extracted code into function '${new_name}'. Removed ${selectedIndexes.length} statement(s) from lines ${start_line}-${end_line}.`;
          } catch (err: any) {
            const errorMsg = err.message || String(err);
            return { success: false, error: `Failed to parse extracted code block: ${errorMsg}. Ensure the provided code contains valid JavaScript/TypeScript statements.` };
          }
        } else if (operation === 'unused_import_cleanup') {
          // Use the new Recode Engine for unused import cleanup
          const result = await runRecodeEngine(resolvedPath, [
            { name: 'unusedImports', rule: unusedImportsRule }
          ], { dryRun: !!dry_run, backup: true });

          return result as Record<string, unknown>;
        } else {
          return { success: false, error: `Invalid parameters for operation '${operation}'. Check required fields.` };
        }

        // FINALIZE WRITES (for operations not handled by the engine)
        if (success && !dry_run) {
          const backupPath = resolvedPath + '.bak';
          fs.copyFileSync(resolvedPath, backupPath);
          let targetBackupPath: string | undefined;
          if (operation === 'move_function' && extraData.newTargetContent && target_path) {
            const resolvedFinalTarget = path.resolve(target_path);
            if (fs.existsSync(resolvedFinalTarget)) {
              targetBackupPath = resolvedFinalTarget + '.bak';
              fs.copyFileSync(resolvedFinalTarget, targetBackupPath);
            }
          }

          // Write source file — ASYNC atomic write for crash resilience
          try {
            await atomicWriteFile(resolvedPath, newContent);

            // Write target file for move_function if calculated — ASYNC atomic write
            if (operation === 'move_function' && extraData.newTargetContent && target_path) {
              const resolvedFinalTarget = path.resolve(target_path);
              await atomicWriteFile(resolvedFinalTarget, extraData.newTargetContent);
            }
          } catch (writeErr) {
            // Restore from backup on write failure to prevent corruption
            try {
              fs.copyFileSync(backupPath, resolvedPath);
              if (operation === 'move_function' && extraData.newTargetContent) {
                const resolvedFinalTarget = path.resolve(target_path || '');
                const targetBackup = resolvedFinalTarget + '.bak';
                if (fs.existsSync(targetBackup)) {
                  fs.copyFileSync(targetBackup, resolvedFinalTarget);
                }
              }
            } catch {}
            return { success: false, error: `Write failed: ${(writeErr as Error).message}. Restored from backup.` };
          }

          return { success: true, data: { operation, message, backupPath, ...extraData } };
        } else if (success && dry_run) {
          extraData.diff = generateUnifiedDiff(content, newContent);
          return { success: true, data: { operation, message, dryRun: true, ...extraData } };
        } else {
          return { success: false, error: `Refactoring failed: ${message}` };
        }
      } catch (error: any) {
        const message = error.message || String(error);
        return { success: false, error: `Refactoring failed: ${message}` };
      }
    },
  }));

  return tools;
}
