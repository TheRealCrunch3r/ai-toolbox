import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import * as path from 'path';
import * as fs from 'fs/promises';  // ASYNC import
// BUG #4 pattern port (13.12 owner GO — cast-blindness sweep): shared attachment resolution ladder; the old
// {readFile?, read?} probe never matched the shipped SDK FileHandle surface live (getFilePath is the real member).
import { resolveAttachmentBuffer } from '../utils/attachmentResolution.js';
import type { PluginConfig } from '../config.js';
import { getAttachment } from '../attachmentManager';
import { evaluatePreCallCost, buildBudgetAdvisory, resolveAdvisoryThresholdPct } from '../budgetGuard.js'; // Budget-Guard-Arc M1 (05.11)

/** read_document payload bound for the M1 budget gate: EVERY format path (PDF/DOCX/plain-text, disk & attachment)
 *  caps the extracted text at max_length (default 10_000 — capText), so the injected cost is this constant + a
 *  small metadata envelope — independent of file size. */
const READ_DOCUMENT_PAYLOAD_CHARS = 10_256; // default cap 10_000 + 256-char metadata headroom

// TIER-1 TEXT EXPANSION (30.12 owner GO): plain-text formats for attachments AND disk paths, all routed through
// the shared strict decoder (decodeTextBuffer). Zero new dependencies; every path still flows through capText,
// so the M1 bound above stays valid. NOTE: .txt now shares this strict decoding (it was lenient UTF-8 with
// replacement chars) — binary/invalid-UTF-8 content now fails loud instead of returning mojibake (fail-loud contract).
const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.txt', '.md', '.json', '.xml', '.svg', '.yaml', '.yml', '.toml', '.ini', '.env', '.log',
  '.csv', '.tsv', '.sql',
  '.ts', '.js', '.tsx', '.jsx', '.py', '.rs', '.go', '.java', '.c', '.cpp', '.h', '.sh', '.ps1',
]);
const SUPPORTED_TEXT_FORMATS_MSG = [...TEXT_EXTENSIONS].sort().join(', ');

// REVIEW FIX (30.12): hard cap on text-path decode size. TIER-1 made .txt/.md/... reachable from a 50 MB
// attachment/disk file; decoding the whole thing into a JS string (~2x bytes as UTF-16) just to return
// maxLength chars is unbounded work. 2 MB covers every realistic text doc; beyond that the model should
// use read_file_chunked. Enforced BEFORE any decode (NUL-scan included) on BOTH text paths.
export const READ_DOCUMENT_TEXT_MAX_BYTES = 2 * 1024 * 1024;

/** Format label for the data envelope: .txt keeps its historical 'TXT'; everything else reports the
 *  extension upper-cased ('MD', 'JSON', 'TS', …) so callers can still tell formats apart. */
function formatLabelFor(ext: string): string {
  return ext === '.txt' ? 'TXT' : ext.slice(1).toUpperCase();
}

/** Shared strict UTF-8 decoder for ALL plain-text paths (TIER-1, 30.12): rejects binary content (NUL byte)
 *  and invalid UTF-8 fail-loud, strips a leading UTF-8 BOM. */
function decodeTextBuffer(buffer: Buffer): string {
  if (buffer.includes(0)) {
    throw new Error('file appears to be binary content (NUL byte found)');
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } catch {
    throw new Error('file is not valid UTF-8 text (binary or legacy encoding — re-save as UTF-8)');
  }
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// ==================== Typed Params Interfaces ====================

interface ReadDocumentParams {
  file_path: string;
  max_length?: number; // Maximum characters of extracted text to return (default: 10000)
}

// ==================== Helper Functions — ASYNC ===

/** Validate file exists on disk — ASYNC */
async function validateFile(filePath: string): Promise<{ valid: boolean; error?: string }> {
  try {
    await fs.access(filePath);  // ASYNC access check
  } catch {
    return { valid: false, error: `File not found on disk: ${filePath}` };
  }
  
  const stat = await fs.stat(filePath);  // ASYNC stat
  if (!stat.isFile()) {
    return { valid: false, error: `Path "${filePath}" is not a file` };
  }
  
  // Check file size (max 50MB)
  const maxSize = 50 * 1024 * 1024; // 50MB
  if (stat.size > maxSize) {
    return { valid: false, error: `File too large (${(stat.size / 1024 / 1024).toFixed(1)}MB), max is 50MB` };
  }
  
  return { valid: true };
}

/** Helper for consistent error handling */
function handleError(error: unknown): { success: false; error: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { success: false, error: `Document reading failed: ${message}` };
}

/** Cap text to max_length chars with truncation indicator */
function capText(text: string, maxLength: number): { truncated: boolean; preview: string } {
  const actualLength = Math.min(text.length, maxLength);
  return {
    truncated: text.length > maxLength,
    preview: text.substring(0, actualLength) + (text.length > maxLength ? '...' : ''),
  };
}

// ==================== Tool Implementations — ASYNC ===

/**
 * Read content from PDF, DOCX, or plain-text files (TEXT_EXTENSIONS — TIER-1, 30.12).
 * Supports both disk paths and attached files (by filename).
 */
async function readDocument({ file_path, max_length }: ReadDocumentParams): Promise<unknown> {
  try {
    // 1. Check if it's an attached file
    const attachment = getAttachment(file_path);
    if (attachment) {
      console.log(`[AI Toolbox] Reading attached file: ${file_path}`);

      // BUG #4 pattern port (13.12 owner GO — cast-blindness sweep): resolver ladder getFilePath → readFile → read
      // (provenance + rationale in src/utils/attachmentResolution.ts; same fix live in imageProcessingTools since 08.12).
      const buffer = (await resolveAttachmentBuffer(attachment)) ?? undefined;

      if (!buffer) {
        return { success: false, error: `Unable to read attached file: ${file_path}` };
      }

      const ext = path.extname(file_path).toLowerCase();

      const maxLength = max_length ?? 10000;
      if (ext === '.pdf') {
        return await readPDFFromBuffer(buffer, file_path, maxLength);  // ASYNC already
      } else if (ext === '.docx') {
        return await readDOCXFromBuffer(buffer, file_path, maxLength);  // ASYNC already
      } else if (TEXT_EXTENSIONS.has(ext)) {
        // REVIEW FIX (30.12): size cap BEFORE decode (unbounded-work guard) + consistent error envelope —
        // decode/size failures return success:false here instead of bubbling through handleError.
        if (buffer.length > READ_DOCUMENT_TEXT_MAX_BYTES) {
          return {
            success: false,
            error: `Text file too large to read in one piece (${(buffer.length / 1024 / 1024).toFixed(1)}MB > ${READ_DOCUMENT_TEXT_MAX_BYTES / 1024 / 1024}MB limit). Use read_file_chunked for large files.`,
          };
        }
        try {
          return await readTextFromBuffer(buffer, file_path, maxLength, formatLabelFor(ext));  // ASYNC already — TIER-1 (30.12)
        } catch (error) {
          return {
            success: false,
            error: `Cannot read ${ext} as text: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
      } else {
        return { 
          success: false, 
          error: `Unsupported attached file format: ${ext}. Supported: .pdf, .docx, and plain text (${SUPPORTED_TEXT_FORMATS_MSG}).` 
        };
      }
    }

    // 2. Fall back to disk path — ASYNC validation
    const validation = await validateFile(file_path);  // ASYNC call
    if (!validation.valid) {
      // Provide helpful error if it looked like a filename
      return { 
        success: false, 
        error: `${validation.error}\n\nNote: If this is an attached file, use the exact filename from the "ATTACHED FILES AVAILABLE" list.` 
      };
    }

    const ext = path.extname(file_path).toLowerCase();
    const maxLength = max_length ?? 10000;

    switch (ext) {
      case '.pdf':
        return await readPDF(file_path, maxLength);  // ASYNC already
      case '.docx':
        return await readDOCX(file_path, maxLength);  // ASYNC already
      default: {
        // TIER-1 TEXT EXPANSION (30.12 owner GO): all plain-text formats share one strict-decode path.
        if (!TEXT_EXTENSIONS.has(ext)) {
          return { 
            success: false, 
            error: `Unsupported file format: ${ext}. Supported: .pdf, .docx, and plain text (${SUPPORTED_TEXT_FORMATS_MSG}).` 
          };
        }
        // REVIEW FIX (30.12): size cap BEFORE decode (unbounded-work guard) + consistent error envelope —
        // decode/size failures return success:false here instead of bubbling through handleError.
        const stats = await fs.stat(file_path);  // ASYNC stat first — gate on size before reading/decoding
        if (stats.size > READ_DOCUMENT_TEXT_MAX_BYTES) {
          return {
            success: false,
            error: `Text file too large to read in one piece (${(stats.size / 1024 / 1024).toFixed(1)}MB > ${READ_DOCUMENT_TEXT_MAX_BYTES / 1024 / 1024}MB limit). Use read_file_chunked for large files.`,
          };
        }
        const buffer = await fs.readFile(file_path);  // ASYNC read
        let text: string;
        try {
          text = decodeTextBuffer(buffer);
        } catch (error) {
          return {
            success: false,
            error: `Cannot read ${ext} as text: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
        const capped = capText(text, maxLength);
        return {
          success: true,
          data: {
            file_path: file_path,
            format: formatLabelFor(ext),
            word_count: text.split(/\s+/).filter(w => w.length > 0).length,
            size: `${(stats.size / 1024).toFixed(1)} KB`,
            total_chars: text.length,
            text_preview: capped.preview,
            full_text: capped.preview,
            truncated: capped.truncated,
          },
        };
      }
    }
  } catch (error) {
    return handleError(error);
  }
}

/**
 * Read PDF content from disk path — ASYNC read ===
 */
async function readPDF(filePath: string, maxLength: number = 10000): Promise<unknown> {
  try {
    const pdfParse = (await import('pdf-parse')).default;
    
    console.log(`[AI Toolbox] Reading PDF from disk: ${filePath}`);
    
    const dataBuffer = await fs.readFile(filePath);  // ASYNC read
    
    const result = await pdfParse(dataBuffer);
    
    console.log(`[AI Toolbox] PDF read complete: ${result.numpages} pages, ${(result.text.length / 1024).toFixed(1)}KB`);
    
    const stats = await fs.stat(filePath);  // ASYNC stat for size
    const capped = capText(result.text, maxLength);
    
    return {
      success: true,
      data: {
        file_path: filePath,
        format: 'PDF',
        pages: result.numpages,
        word_count: result.text.split(/\s+/).filter(w => w.length > 0).length,
        total_chars: result.text.length,
        size: `${(stats.size / 1024).toFixed(1)} KB`,
        text_preview: capped.preview,
        full_text: capped.preview,
        truncated: capped.truncated,
      },
    };
  } catch (error) {
    throw new Error(`PDF reading failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Read PDF content from buffer (for attachments). — ASYNC already ===
 */
async function readPDFFromBuffer(buffer: Buffer, fileName: string, maxLength: number = 10000): Promise<unknown> {
  try {
    const pdfParse = (await import('pdf-parse')).default;
    
    console.log(`[AI Toolbox] Reading PDF from attachment: ${fileName}`);
    
    const result = await pdfParse(buffer);
    
    console.log(`[AI Toolbox] PDF read complete: ${result.numpages} pages, ${(result.text.length / 1024).toFixed(1)}KB`);
    
    const capped = capText(result.text, maxLength);
    
    return {
      success: true,
      data: {
        file_path: fileName,
        format: 'PDF',
        pages: result.numpages,
        word_count: result.text.split(/\s+/).filter(w => w.length > 0).length,
        total_chars: result.text.length,
        size: `${(buffer.length / 1024).toFixed(1)} KB`,
        text_preview: capped.preview,
        full_text: capped.preview,
        truncated: capped.truncated,
        source: 'attachment',
      },
    };
  } catch (error) {
    throw new Error(`PDF reading failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Read DOCX content from disk path — ASYNC read ===
 */
async function readDOCX(filePath: string, maxLength: number = 10000): Promise<unknown> {
  try {
    const mammoth = await import('mammoth');
    
    console.log(`[AI Toolbox] Reading DOCX from disk: ${filePath}`);
    
    const dataBuffer = await fs.readFile(filePath);  // ASYNC read
    
    const mammothTyped = mammoth as unknown as { extractRawText: (opts: { buffer: Buffer }) => Promise<{ value: string; messages: Array<{ message: string }> }> };
    const result = await mammothTyped.extractRawText({ buffer: dataBuffer });
    
    const text = result.value;
    const warnings = result.messages.map((m: { message: string }) => m.message).join('\n');
    
    console.log(`[AI Toolbox] DOCX read complete: ${(text.length / 1024).toFixed(1)}KB`);
    
    const stats = await fs.stat(filePath);  // ASYNC stat for size
    const capped = capText(text, maxLength);
    
    return {
      success: true,
      data: {
        file_path: filePath,
        format: 'DOCX',
        word_count: text.split(/\s+/).filter(w => w.length > 0).length,
        total_chars: text.length,
        size: `${(stats.size / 1024).toFixed(1)} KB`,
        text_preview: capped.preview,
        full_text: capped.preview,
        truncated: capped.truncated,
        warnings: warnings || undefined,
      },
    };
  } catch (error) {
    throw new Error(`DOCX reading failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Read DOCX content from buffer (for attachments). — ASYNC already ===
 */
async function readDOCXFromBuffer(buffer: Buffer, fileName: string, maxLength: number = 10000): Promise<unknown> {
  try {
    const mammoth = await import('mammoth');
    
    console.log(`[AI Toolbox] Reading DOCX from attachment: ${fileName}`);
    
    const mammothTyped = mammoth as unknown as { extractRawText: (opts: { buffer: Buffer }) => Promise<{ value: string; messages: Array<{ message: string }> }> };
    const result = await mammothTyped.extractRawText({ buffer });
    
    const text = result.value;
    const warnings = result.messages.map((m: { message: string }) => m.message).join('\n');
    
    console.log(`[AI Toolbox] DOCX read complete: ${(text.length / 1024).toFixed(1)}KB`);
    
    const capped = capText(text, maxLength);
    
    return {
      success: true,
      data: {
        file_path: fileName,
        format: 'DOCX',
        word_count: text.split(/\s+/).filter(w => w.length > 0).length,
        total_chars: text.length,
        size: `${(buffer.length / 1024).toFixed(1)} KB`,
        text_preview: capped.preview,
        full_text: capped.preview,
        truncated: capped.truncated,
        warnings: warnings || undefined,
        source: 'attachment',
      },
    };
  } catch (error) {
    throw new Error(`DOCX reading failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Read plain-text content from buffer (for attachments) — shared by ALL TEXT_EXTENSIONS formats
 * (TIER-1, 30.12). Strict decoding via decodeTextBuffer: binary/invalid-UTF-8 fails loud. — ASYNC already ===
 */
async function readTextFromBuffer(buffer: Buffer, fileName: string, maxLength: number = 10000, formatLabel: string = 'TXT'): Promise<unknown> {
  try {
    console.log(`[AI Toolbox] Reading ${formatLabel} from attachment: ${fileName}`);
    
    const text = decodeTextBuffer(buffer);
    
    console.log(`[AI Toolbox] ${formatLabel} read complete: ${(text.length / 1024).toFixed(1)}KB`);
    
    const capped = capText(text, maxLength);
    
    return {
      success: true,
      data: {
        file_path: fileName,
        format: formatLabel,
        word_count: text.split(/\s+/).filter(w => w.length > 0).length,
        total_chars: text.length,
        size: `${(buffer.length / 1024).toFixed(1)} KB`,
        text_preview: capped.preview,
        full_text: capped.preview,
        truncated: capped.truncated,
        source: 'attachment',
      },
    };
  } catch (error) {
    throw new Error(`${formatLabel} reading failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}


// ==================== Tool Registration ===

export function registerDocumentTools(config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  // read_document tool — ASYNC implementation
  tools.push(tool({
    name: 'read_document',
    description: 'Read content from PDF, DOCX, or plain-text files (.txt, .md, .json, .xml, .log, source code, and more). Supports both disk paths and attached files (use filename for attachments).',
    parameters: {
      file_path: z.string().describe('Path to the PDF, DOCX, or plain-text file, or the filename if it is an attached file'),
    },
    implementation: async (params) => {
      // Budget-Guard M1 (05.11): pre-call cost gate — payload is structurally capped at READ_DOCUMENT_PAYLOAD_CHARS,
      // so the projection uses that bound; advisory instead of full dump when it would overflow the turn budget.
      const m1Gate = evaluatePreCallCost(
        { expectedChars: READ_DOCUMENT_PAYLOAD_CHARS, toolName: 'read_document' },
        { config },
      );
      if (!m1Gate.allowed) {
        return { success: true, data: buildBudgetAdvisory(m1Gate, resolveAdvisoryThresholdPct(config)) };
      }
      return readDocument(params);  // ASYNC already
    },
  }));

  return tools;
}