/* eslint-disable @typescript-eslint/no-explicit-any */
/* eslint-disable @typescript-eslint/no-unsafe-member-access */
/* eslint-disable @typescript-eslint/no-unsafe-call */
/* eslint-disable @typescript-eslint/no-unsafe-assignment */
/* eslint-disable @typescript-eslint/no-unsafe-argument */

import traverse from '@babel/traverse';
import generator from '@babel/generator';
import type { RecodeRule } from '../recodeTypes.js';

export const unusedImportsRule: RecodeRule = async (ctx) => {
  const { ast, content } = ctx;
  
  const importsToCheck: Array<{ name: string; importedName: string; isTypeOnly: boolean }> = [];
  const usedIdentifiers = new Set<string>();

  // 1. Collect Imports
  traverse(ast as any, {
    ImportDeclaration(path) {
      const decl = path.node as any;
      decl.specifiers.forEach((specifier: any) => {
        if (specifier.type === 'ImportDefaultSpecifier' || specifier.type === 'ImportSpecifier') {
          importsToCheck.push({ name: specifier.local.name, importedName: specifier.imported?.name || 'default', isTypeOnly: decl.importKind === 'type' });
        } else if (specifier.type === 'ImportNamespaceSpecifier') {
          importsToCheck.push({ name: specifier.local.name, importedName: '*', isTypeOnly: decl.importKind === 'type' });
        }
      });
    },
  });

  // 2. Collect Usage (excluding import declarations)
  traverse(ast as any, {
    Identifier(p) {
      if (p.node.name !== 'default') {
        const parent = p.parentPath?.node;
        // Explicitly check for known import specifier types to exclude them from usage
        if (parent && (parent.type === 'ImportSpecifier' || parent.type === 'ImportDefaultSpecifier')) {
          return; 
        }
        usedIdentifiers.add(p.node.name);
      }
    },
    JSXIdentifier(p: any) {
      // 🔹 FINDING 2026-12-16 #4: JSX-tagged identifiers (<Component/>) are usages — without
      // this, a component referenced ONLY inside JSX would be reported unused and removed.
      if (p.node.name !== 'default') usedIdentifiers.add(p.node.name);
    },
  });

  const unusedImports = importsToCheck.filter(imp => !usedIdentifiers.has(imp.name));
  
  if (unusedImports.length === 0) {
    return { success: true, message: 'No unused imports found.' };
  }

  // 3. Remove Unused Imports from AST
  const unusedImportNames = new Set(unusedImports.map(u => u.name));
  let removedCount = 0;

  traverse(ast as any, { ImportDeclaration(path) {
    const decl = path.node as any;
    // Side-effect imports (e.g. `import './styles.css'`) have zero specifiers.
    // `every()` is vacuously true for empty arrays, so without this guard they
    // would be deleted whenever the rule fires — silently changing runtime
    // behavior. Never remove zero-specifier declarations.
    if (!Array.isArray(decl.specifiers) || decl.specifiers.length === 0) return;
    const allUnused = decl.specifiers.every((spec: any) => {
      const localName = spec.local?.name || spec.imported?.name || 'default';
      return unusedImportNames.has(localName);
    });
    
    if (allUnused) { removedCount++; path.remove(); } 
    else {
      // 🔹 FINDING 2026-12-16 (low-priority): splicing inside forEach SKIPPED consecutive unused
      // specifiers (splice shifts indices mid-iteration, forEach advances past the shifted slot —
      // `import { used, dead1, dead2 }` previously kept dead2). Filter into a fresh array instead.
      decl.specifiers = decl.specifiers.filter((spec: any) => {
        const localName = spec.local?.name || spec.imported?.name || 'default';
        return usedIdentifiers.has(localName);
      });
      if (decl.specifiers.length === 0) { removedCount++; path.remove(); }
    }
  }});

  const modifiedContent = generator(ast, { compact: false, comments: true }).code;

  return { 
    success: true, 
    message: `Removed ${removedCount} unused import(s).`, 
    data: { removedCount },
    changes: { original: content, modified: modifiedContent, diff: '(No diff generated)' }
  };
};
