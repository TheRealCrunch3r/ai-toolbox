/**
 * Text Processing Tools — sed/awk equivalents for Node.js
 * Provides safe, portable text transformation capabilities without shell dependencies.
 */

import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import * as fs from 'fs/promises';
import { recordFileModification } from './fileModTracker.js';
import type { PluginConfig } from '../config.js';
// MEDIUM review 16.12 (FINDING 5): use the project's ReDoS validator (src/security.ts) instead of the
// weaker local validateRegex that this file used to carry.
import { validatePath, isSafeRegex } from '../security.js';
import { getWorkingDir, resolvePath } from '../workingDir.js';


// ==================== Typed Params Interfaces ====================

interface TextTransformParams {
  file_name: string;
  pattern: string;
  replacement?: string;
  flags?: 'g' | 'i' | 'gi';
  lines?: { start?: number; end?: number };
  backup?: boolean;
  dry_run?: boolean;
}

interface TextExtractParams {
  file_name: string;
  pattern?: string;
  fields?: number[];
  delimiter?: string;
  output_format?: 'list' | 'json' | 'csv';
}

// ==================== Helper Functions ====================

/** Helper for consistent error handling */
function handleError(error: unknown): { success: false; error: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { success: false, error: message };
}

/**
 * Serialize one CSV field (RFC 4180 quoting): values containing a comma, double
 * quote, CR or LF are wrapped in double quotes with inner quotes doubled.
 * LOW review 16.12 (F1): backs text_extract's 'csv' output format.
 */
function csvField(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

// MEDIUM review 16.12 (FINDING 5): the local validateRegex was REMOVED — it was weaker than the
// project's isSafeRegex (src/security.ts, FIX-35c linear-time scanner) AND had its own false-positive
// behavior (it rejected any `(…)+` group, e.g. safe alternations, while missing real ReDoS forms like
// (a+)+ and adjacent quantified tokens). Both tools now call isSafeRegex directly; the error envelope
// shape ('Invalid or potentially dangerous regex pattern') is unchanged. isSafeRegex carries its own
// 500-char cap and never throws, so invalid regexes surface below at `new RegExp(...)` via the outer
// catch — same {success:false, error} envelope as before.

/** FINDING 6 (16.12 MEDIUM): explicit cap for text_extract's filter pattern. Mirrors isSafeRegex's
 *  internal 500-char limit — checked BEFORE compilation so oversized patterns never reach RegExp. */
const MAX_FILTER_PATTERN_LENGTH = 500;

/** Read file with size limit (10MB) */
/** Read file with size limit (10MB) AND binary detection */
async function readFileWithLimit(filePath: string): Promise<string> {
  const stats = await fs.stat(filePath);
  if (stats.size > 10_000_000) {
    throw new Error(`File too large (${(stats.size / 1048576).toFixed(2)}MB, max 10MB)`);
  }
  // Binary detection: check for null bytes in first 8KB
  const buffer = await fs.readFile(filePath);
  const checkBuffer = buffer.subarray(0, Math.min(buffer.length, 8192));
  if (checkBuffer.includes(0)) {
    throw new Error('Binary file detected. This tool only supports text files.');
  }
  return buffer.toString('utf-8');
}

/** Write file with atomic operation */
async function writeFileAtomic(filePath: string, content: string): Promise<void> {
  const tmpPath = `${filePath}.tmp.${Date.now()}`;
  await fs.writeFile(tmpPath, content, 'utf-8');
  await fs.rename(tmpPath, filePath);
}

export function registerTextProcessingTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  // text_transform tool (sed-equivalent)
  tools.push(tool({
    name: 'text_transform',
    description: 'Apply regex-based text transformations to files. Supports substitution, line ranges, and capture groups. Safer than shell sed — no command injection risk.',
    parameters: {
      file_name: z.string().describe('File path'),
      pattern: z.string().min(1).max(10_000).describe('Regex or literal pattern to match (required, non-empty, max 10KB)'),
      replacement: z.string().max(5_000).optional().describe('Replacement text (supports $1, $2 for capture groups, max 5KB)'),
      flags: z.enum(['g', 'i', 'gi']).default('g').describe('Flags: g=global, i=case-insensitive, gi=both'),
      lines: z.object({
        start: z.number().int().min(1).optional(),
        end: z.number().int().optional(),
      }).optional().describe('Line range to apply transformation (e.g., {start: 10, end: 20})'),
      backup: z.boolean().default(false).describe('Create .bak file before modifying'),
      dry_run: z.boolean().default(false).describe('Preview changes without writing to disk'),
    },
    implementation: async ({ file_name, pattern, replacement, flags, lines, backup, dry_run }: TextTransformParams) => { // C5 FIX: typed params
      try {
        if (!validatePath(file_name, getWorkingDir())) {
          return { success: false, error: 'Invalid path: directory traversal detected' };
        }

        const fullPath = resolvePath(file_name);

        // Validate regex pattern to prevent DoS attacks — FINDING 5 (16.12 MEDIUM): project validator
        if (!isSafeRegex(pattern)) {
          return { success: false, error: 'Invalid or potentially dangerous regex pattern' };
        }

        let content: string;
        try {
          content = await readFileWithLimit(fullPath);
        } catch (error) {
          return handleError(error);
        }

        // Build regex with flags (Zod guarantees valid input: 'g', 'i', or 'gi')
        const flagString = flags || 'g';
        const regex = new RegExp(pattern, flagString);

        let changesApplied = 0;
        let transformedContent: string;

        if (lines?.start !== undefined || lines?.end !== undefined) {
          // Apply transformation to specific line range
          // ========== FIX: Preserve original line endings ==========
          const hasCRLF_tt = content.includes('\r\n');
          const linesArray = hasCRLF_tt ? content.split('\r\n') : content.split('\n');
          const startLine = Math.max(1, lines.start ?? 1);
          let endLine = Math.min(lines.end ?? linesArray.length, linesArray.length);

          for (let i = startLine - 1; i < endLine; i++) {
            if (replacement) {
              // Count replacements in this line before applying (use same flags as main regex)
              const matches = linesArray[i].match(new RegExp(pattern, flagString));
              if (matches) changesApplied += matches.length;

              // Apply replacement with capture groups ($1, $2, etc.)
              linesArray[i] = linesArray[i].replace(regex, replacement);
            } else {
              // Delete matching lines by splicing the array (use same flags as main regex)
              const matches = linesArray[i].match(new RegExp(pattern, flagString));
              if (matches) changesApplied += matches.length;

              // Remove the line and adjust loop bounds to avoid skipping indices
              linesArray.splice(i, 1);
              i--;           // Decrement index since array shifted left
              endLine--;     // Adjust range so we don't overrun
            }
          }

          transformedContent = hasCRLF_tt ? linesArray.join('\r\n') : linesArray.join('\n');
        } else {
          // Apply transformation to entire file
          const allMatches = content.match(regex);
          if (allMatches) changesApplied = allMatches.length;

          if (replacement) {
            transformedContent = content.replace(regex, replacement);
          } else {
            transformedContent = content.replace(regex, '');
          }
        }

        // Preview mode - don't write
        if (dry_run) {
          return { success: true, data: { 
            dry_run: true,
            total_changes_previewed: changesApplied,
            preview_lines: transformedContent.split('\n').slice(0, 10),
            message: 'Dry run complete — no changes written'
          }};
        }

        // Create backup if requested
        let backup_created = false;
        if (backup) {
          try {
            await fs.copyFile(fullPath, `${fullPath}.bak`);
            backup_created = true;
          } catch (error) {
            return handleError(error);
          }
        }

        // Write transformed content atomically
        try {
          await writeFileAtomic(fullPath, transformedContent);
        } catch (error) {
          if (backup_created) {
            // Restore backup on failure
            try {
              await fs.copyFile(`${fullPath}.bak`, fullPath);
            } catch {}
          }
          return handleError(error);
        }

        // Track consecutive modifications for drift warning
        const modTracking = recordFileModification(fullPath, 'text_transform');

        // Announce .bak backup availability for LLM awareness during corruption recovery
        let backupAnnouncement: string | undefined;
        if (backup_created) {
          const bakFilename = fullPath.split(/[/\\]/).pop() || fullPath;
          backupAnnouncement = `📋 BACKUP AVAILABLE: A .bak file was created at '${bakFilename}.bak'. If you need to undo this change, use the 'restore_from_bak' tool with file_name='${bakFilename}'`;
        }

        return { success: true, data: { 
          transformed: true,
          total_changes_applied: changesApplied,
          backup_created,
          lines_processed: lines ? `${lines.start ?? 1}-${lines.end}` : 'all',
          pattern_used: pattern,
          replacement_used: replacement || '(deletion)',
          ...(modTracking.guidance && { guidance: modTracking.guidance }),
          ...(backupAnnouncement && { backup_message: backupAnnouncement }),
        }};
      } catch (error) {
        return handleError(error);
      }
    },
  }));

  // text_extract tool (awk-equivalent)
  tools.push(tool({
    name: 'text_extract',
    description: 'Extract structured data from text files using pattern matching and field extraction. Like awk for parsing logs, CSVs, TSVs, or any delimited text.',
    parameters: {
      file_name: z.string().describe('File path'),
      pattern: z.string().optional().describe('Regex to filter lines (optional, max 500 chars, ReDoS-checked)'),
      fields: z.array(z.number().int()).default([0]).describe('Field indices to extract (0-based, e.g., [0, 2] for first and third columns)'),
      delimiter: z.string().default('\t').describe('Field separator character'),
      output_format: z.enum(['list', 'json', 'csv']).default('json').describe('Output format for extracted data'),
    },
    implementation: async ({ file_name, pattern, fields, delimiter, output_format }: TextExtractParams) => { // C5 FIX: typed params
      try {
        if (!validatePath(file_name, getWorkingDir())) {
          return { success: false, error: 'Invalid path: directory traversal detected' };
        }

        const fullPath = resolvePath(file_name);

        let content: string;
        try {
          content = await readFileWithLimit(fullPath);
        } catch (error) {
          return handleError(error);
        }

        // Filter lines by pattern if specified
        // FINDING 6 (16.12 MEDIUM): the filter regex was compiled per-item with no length cap and no
        // ReDoS check. Validate FIRST (explicit cap + the project's isSafeRegex), compile ONCE, then
        // test per line — same error envelope shape as text_transform.
        const allLines = content.split('\n');
        let filteredLines = allLines;
        if (pattern) {
          if (pattern.length > MAX_FILTER_PATTERN_LENGTH || !isSafeRegex(pattern)) {
            return { success: false, error: 'Invalid or potentially dangerous regex pattern' };
          }
          let filterRegex: RegExp;
          try {
            filterRegex = new RegExp(pattern); // compiled once — NOT per item
          } catch {
            return { success: false, error: 'Invalid regex pattern' };
          }
          filteredLines = allLines.filter(line => filterRegex.test(line));
        }

        // Extract fields from each line
        const results: string[] = [];       // per-line joined strings — feeds 'list' and 'json' (unchanged shapes)
        const csvRows: string[][] = [];     // per-line field arrays — feeds 'csv' with real quoting (LOW review 16.12 F1)
        let empty_lines_skipped = 0;

        for (const line of filteredLines) {
          if (!line.trim()) continue; // Skip empty lines

          const parts = line.split(delimiter || "\t");
          const extracted = (fields || [0]).map(i => parts[i] || '');

          if (extracted.length > 0 && !extracted.every(p => p.trim() === '')) {
            results.push(extracted.join(delimiter));
            csvRows.push(extracted);
          } else {
            empty_lines_skipped++;
          }
        }

        // Format output based on requested format
        let formatted_output: string;
        switch (output_format) {
          case 'json':
            formatted_output = JSON.stringify(results, null, 2);
            break;
          case 'csv':
            // LOW review 16.12 (F1): 'csv' was byte-identical to 'list' (plain newline join of
            // delimiter-joined strings). Now emits genuine RFC-4180-style CSV: fields joined with
            // ',', and any field containing a comma, double quote, CR or LF is wrapped in double
            // quotes with inner quotes doubled. (Fields come from lines split on '\n', so embedded
            // newlines cannot occur in practice — the quoting still covers them defensively.)
            formatted_output = csvRows
              .map(row => row.map(csvField).join(','))
              .join('\n');
            break;
          default: // 'list'
            formatted_output = results.join('\n');
        }

        return { success: true, data: { 
          total_lines_read: allLines.length,
          lines_matched: filteredLines.length,
          fields_extracted: (fields || [0]).length,
          extracted_count: results.length,
          empty_lines_skipped,
          output_format,
          preview: formatted_output.substring(0, 1000) + (formatted_output.length > 1000 ? '\n... (truncated)' : ''),
          full_output_available: formatted_output.length <= 1000
        }};
      } catch (error) {
        return handleError(error);
      }
    },
  }));


  // markdown_table_gen tool — Pure JS/TS utility
  tools.push(tool({
    name: 'markdown_table_gen',
    description: 'Generate a valid Markdown table from an array of objects. Handles headers, alignment, and truncation for clean reporting output.',
    parameters: {
      data: z.array(z.record(z.string(), z.unknown())).describe('Array of objects to convert to table rows'),
      headers: z.array(z.string()).optional().describe('Optional: Custom header names. If omitted, uses object keys.'),
      max_column_width: z.number().int().min(10).max(100).optional().default(40).describe('Maximum width per column before truncation (default: 40)'),
      truncate_ellipsis: z.string().optional().default('…').describe('Ellipsis character for truncated values (default: …)'),
    },
    implementation: async ({ data, headers, max_column_width, truncate_ellipsis }: { 
      data: Array<Record<string, unknown>>; 
      headers?: string[]; 
      max_column_width?: number; 
      truncate_ellipsis?: string; 
    }) => {
      try {
        if (!data || data.length === 0) {
          return { success: false, error: 'markdown_table_gen requires a non-empty "data" array' };
        }

        // Determine headers
        const columnHeaders = headers || Object.keys(data[0]);
        const rowCount = data.length;

        // LOW review 16.12 (F2): neutralize table-breaking characters FIRST, then size columns on the
        // SANITIZED strings. '|' would split the cell into extra columns; CR/LF would break the row
        // across lines. Pipes are backslash-escaped (Markdown's own table escape); newlines collapse
        // to spaces. Sanitizing before width calculation keeps the separator row aligned with cells.
        const sanitizeCell = (val: unknown): string => {
          // eslint-disable-next-line @typescript-eslint/no-base-to-string
          const str = val === null || val === undefined ? '' : String(val);
          return str.replace(/\|/g, '\\|').replace(/\r\n|\r|\n/g, ' ');
        };

        // Calculate column widths from sanitized values
        const colWidths: number[] = [];
        for (let i = 0; i < columnHeaders.length; i++) {
          let maxW = sanitizeCell(columnHeaders[i]).length;
          for (let j = 0; j < rowCount; j++) {
            maxW = Math.max(maxW, sanitizeCell(data[j][columnHeaders[i]]).length);
          }
          // Cap width at max_column_width
          colWidths.push(Math.min(maxW, max_column_width || 40));
        }

        // Helper to format cell (values already sanitized above)
        const formatCell = (val: unknown, width: number): string => {
          const safe = sanitizeCell(val);
          if (safe.length > width) {
            return safe.substring(0, width - 1) + (truncate_ellipsis || '…');
          }
          return safe.padEnd(width);
        };

        // Build table rows
        const separator = colWidths.map(w => '-'.repeat(w)).join('|');
        const headerRow = '|' + columnHeaders.map((h, i) => formatCell(h, colWidths[i])).join('|') + '|';
        const dataRows = data.map(row => 
          '|' + columnHeaders.map((h, i) => formatCell(row[h], colWidths[i])).join('|') + '|'
        );

        const markdownTable = [headerRow, separator, ...dataRows].join('\n');

        return { success: true, data: { 
          markdown_table: markdownTable,
          columns: columnHeaders.length,
          rows: rowCount,
          column_widths: colWidths,
          preview: markdownTable.substring(0, 500) + (markdownTable.length > 500 ? '\n... (truncated)' : '')
        }};
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: message };
      }
    },
  }));


  return tools;
}