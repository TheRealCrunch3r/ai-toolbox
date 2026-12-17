import type { Program } from '@babel/types';
import generator from '@babel/generator';
// Static import (NOT dynamic): the CJS Jest transform cannot resolve `await import(...)`
// without --experimental-vm-modules (throws ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG).
// No circular-dependency risk: this module only imports @babel/* packages and node builtins.
import * as babelParser from '@babel/parser';
import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';
import * as path from 'node:path';
// 🔹 FINDING 2026-12-16 (low-priority): the previous "ASYNC atomic write" comment sat on a
// direct fsp.writeFile overwrite — not atomic at all. The write below is now genuinely atomic
// (temp file + rename). Inline instead of importing src/utils/atomicWrite.js: the jest
// moduleNameMapper has no entry for this module's '../../utils/…' specifier form, and the
// shared utility adds nothing here (single small text write).
import type { RuleContext, RecodeRule, RecodeConfig } from './recodeTypes.js';

// Safe Babel parser interface (mirroring refactorCodeTools.ts)
type ParseFunction = (code: string, opts: unknown) => unknown;

let babelParserCache: ParseFunction | null = null;

async function getBabelParser(): Promise<ParseFunction> {
  if (babelParserCache) return babelParserCache;
  
  // Static import (NOT dynamic): the CJS Jest transform cannot resolve `await import(...)`
  // without --experimental-vm-modules. See the comment at the top of this file.
  const parseFn = typeof babelParser === 'function' ? babelParser : (babelParser.parse as ParseFunction);
  
  if (!parseFn) throw new Error('Could not locate .parse function in @babel/parser');
  babelParserCache = parseFn;
  return babelParserCache;
}

/** 🔹 FINDING 2026-12-16 #4 (MEDIUM): per-extension parser plugins — parse() used only
 * ['typescript'], so .tsx/.jsx files threw "Unexpected token". Mirrors parsePluginsForFile()
 * in refactorCodeTools.ts. .ts keeps ['typescript'] only ('jsx' + TS makes <Foo>bar type
 * assertions ambiguous); .tsx/.js/.jsx get 'jsx' so JSX parses. */
function parsePluginsForFile(filePath: string): string[] {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.tsx') return ['typescript', 'jsx'];
  if (ext === '.ts') return ['typescript'];
  if (ext === '.jsx' || ext === '.js') return ['jsx'];
  return [];
}

export async function runRecodeEngine(
  filePath: string, 
  rules: Array<{ name: string; rule: RecodeRule }>, 
  config: RecodeConfig
): Promise<unknown> {
  const resolvedPath = path.resolve(filePath);
  if (!fs.existsSync(resolvedPath)) return { success: false, error: `File not found: ${resolvedPath}` };

  let content = fs.readFileSync(resolvedPath, 'utf-8');
  // 🔹 FINDING 2026-12-16 #5/#6: the ORIGINAL bytes — rules replace `content` with their
  // generator output as they run, so the dry-run diff and no-op return must key off THIS,
  // not the post-rule working copy (otherwise the diff compares modified-vs-regenerated and
  // never shows what the rules actually changed).
  const originalContent = content;
  const isTypeScript = resolvedPath.endsWith('.ts') || resolvedPath.endsWith('.tsx');
  const parsePlugins = parsePluginsForFile(resolvedPath);

  // 🔹 FINDING 2026-12-16 #5 (MEDIUM): backup moved to the actual-write path below — a no-op
  // recode previously created a .bak side-effect even when nothing changed.
  const parser = await getBabelParser();
  let ast: Program = parser(content, { sourceType: 'module', plugins: parsePlugins }) as Program;

  // 🔹 FINDING 2026-12-16 #5: track whether any rule actually changed anything — no-op recodes
  // must never regenerate/rewrite the file (the generator rewrites EOLs/formatting as a side
  // effect of what should be a pure preview).
  let changed = false;

  for (const r of rules) {
    const ctx: RuleContext = { filePath, content, ast, isTypeScript };
    let ruleConfig: Record<string, unknown>;
    if (config.ruleConfigs?.[r.name]) {
      ruleConfig = config.ruleConfigs[r.name] as Record<string, unknown>;
    } else {
      ruleConfig = {};
    }
    
    // Pass a mutable AST reference so rules can modify it if needed
    const result = await r.rule(ctx, ruleConfig);
    
    if (!result.success) return result;

    // If the rule modifies the content/AST, update our working state
    if (result.changes?.modified) {
      if (result.changes.modified !== content) changed = true;
      ast = parser(result.changes.modified, { sourceType: 'module', plugins: parsePlugins }) as Program;
      content = result.changes.modified;
    } else if ((result.data as Record<string, unknown>)?.ast) {
      // If the rule returns a modified AST directly
      ast = (result.data as Record<string, unknown>).ast as Program;
      content = generator(ast, { compact: false }).code;
      changed = true;
    }
  }

  const finalContent = generator(ast, { compact: false, comments: true, jsescOption: { minimal: true } }).code;
  
  if (config.dryRun) {
    // 🔹 FINDING 2026-12-16 #6 (MEDIUM): the inline LCS diff had NO line guard while
    // refactorCodeTools.generateUnifiedDiff caps at 100 lines — huge files produced an
    // uncapped O(m·n) DP blowup in the dry-run path. Same cap + summary fallback here.
    const MAX_DIFF_LINES = 100;
    const oldLines = originalContent.split('\n');
    const newLines = finalContent.split('\n');

    let diff: string;
    if (!changed || oldLines.length > MAX_DIFF_LINES || newLines.length > MAX_DIFF_LINES) {
      // No changes at all, or beyond the cap — summarize instead of running the quadratic DP.
      diff = changed
        ? '(Diff truncated — file too large for unified diff preview. Max 100 lines.)'
        : '(No changes detected)';
    } else {
      const m = oldLines.length, n = newLines.length;
      const dp: number[][] = Array(m + 1).fill(null).map(() => new Array(n + 1).fill(0) as number[]);
      
      for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
          if (oldLines[i - 1] === newLines[j - 1]) dp[i][j] = dp[i - 1][j - 1] + 1;
          else dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1]);
        }
      }
      
      let ops: Array<{ type: 'ctx' | 'del' | 'add', content: string }> = [];
      let i = m, j = n;
      while (i > 0 || j > 0) {
        if (i > 0 && j > 0 && oldLines[i - 1] === newLines[j - 1]) { ops.unshift({ type: 'ctx', content: oldLines[i - 1] }); i--; j--; }
        else if (j > 0 && (i === 0 || dp[i][j - 1] >= dp[i - 1][j])) { ops.unshift({ type: 'add', content: newLines[j - 1] }); j--; }
        else { ops.unshift({ type: 'del', content: oldLines[i - 1] }); i--; }
      }

      diff = '';
      for (let k = 0; k < ops.length; k++) {
        const op = ops[k];
        if (op.type === 'ctx') diff += ` ${op.content}\n`;
        else {
          let startI = k, endI = k;
          while (endI < ops.length && ops[endI].type !== 'ctx') endI++;
          const contextStart = Math.max(0, startI - 3);
          let ctxCount = 0;
          for (let c = contextStart; c < startI; c++) { if (ops[c].type === 'ctx') ctxCount++; }
          diff += `--- Original\n+++ Modified\n@@ -${startI - ctxCount + 1},${endI - startI} @@\n`;
          for (let c = contextStart; c < ops.length && ops[c].type === 'ctx'; c++) { if (c >= startI) break; diff += ` ${ops[c].content}\n`; }
          for (let x = startI; x < endI; x++) { if (ops[x].type === 'del') diff += `- ${ops[x].content}\n`; else diff += `+ ${ops[x].content}\n`; }
          k = endI - 1;
        }
      }
    }

    // No-op dry-run reports the ORIGINAL bytes verbatim as `modified` (finding #5) — the
    // generator would otherwise surface reformatted content for a rule that changed nothing.
    return { success: true, data: { dryRun: true, changes: { original: originalContent, modified: changed ? finalContent : originalContent, diff: diff || '(No changes detected)' }, message: 'Dry run complete.' } };
  }

  // 🔹 FINDING 2026-12-16 #5 (MEDIUM): NO-OP RECODES NO LONGER OVERWRITE — when no rule reported
  // a change, the file is left untouched: no backup, no write, original content returned verbatim
  // (previously the engine regenerated and rewrote the file, silently rewriting EOLs/formatting).
  // NOTE: keyed ONLY off `changed` — a byte-compare here would misfire: rules replace `content`
  // with generator output, so finalContent === content holds even for REAL changes.
  if (!changed) {
    return { success: true, data: { message: `Recode engine applied ${rules.length} rule(s) to ${filePath}. No changes — file left byte-identical.`, modifiedContent: originalContent } };
  }

  // Real change: backup first, then genuinely ATOMIC write (temp file + rename — either the
  // full new content lands or the original survives; the old code's "atomic" comment was false).
  if (config.backup) {
    fs.copyFileSync(resolvedPath, resolvedPath + '.bak');
  }
  const tempPath = `${resolvedPath}.tmp.${Date.now()}`;
  try {
    await fsp.writeFile(tempPath, finalContent, 'utf-8');
    await fsp.rename(tempPath, resolvedPath); // atomic on all major OSes
  } catch (err) {
    await fsp.unlink(tempPath).catch(() => {}); // no orphaned temp residue
    throw err;
  }
  return { success: true, data: { message: `Recode engine applied ${rules.length} rule(s) to ${filePath}.`, modifiedContent: finalContent } };
}