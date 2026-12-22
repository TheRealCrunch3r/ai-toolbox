// External library types (Tesseract.js, sharp) have implicit any — eslint-disable below
/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */

import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
// Static import (NOT dynamic): the CJS Jest transform cannot resolve `await import(...)` — house rule per
// toolsProvider.ts:49 / fileSearch.ts:8 / contextManagementTools.ts:22. Sibling norm for child_process:
// executionTools.ts:6, fileSystemTools.ts:7, gitGithubTools.ts:9, backgroundCommands.ts:16.
import { spawn } from 'child_process';
import { atomicWriteBinaryFile } from '../utils/atomicWrite.js';  // ← Shared atomic write utility for binary files
// 🔹 LOW fix 16.12 (FINDING 2): house relative-path resolution — resolvePath() anchors relative inputs at
// getWorkingDir() (NOT process.cwd(), which diverges after a mid-session change_directory()/project switch).
import { resolvePath } from '../workingDir.js';
// Perceptual image diff (09.12 image-arc #1): pure helpers + async sharp boundary live in ../utils/perceptualDiff
import { computeDHashForFile, dhashAgreement, verdictForSimilarity, isPlausibleDimensions } from '../utils/perceptualDiff.js';
import type { PluginConfig } from '../config.js';
import { getAttachment, listAttachments, isAttached } from '../attachmentManager.js';

/** Supported image extensions — single source of truth (BUG #3 fix, 08.12: was duplicated per resolution path). */
const VALID_IMAGE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.tiff', '.webp'];

// ==================== Typed Params Interfaces ====================

interface ImageToTextParams {
  imagePath: string;
  language?: string;
}

interface DescribeImageParams {
  imagePath: string;
}

interface ScreenshotDesktopParams {
  outputPath?: string;
  format?: 'png' | 'jpeg';
  quality?: number;
}

interface CompareImagesParams {
  image1Path: string;
  image2Path: string;
}

// ==================== Helper Functions ====================

/** Helper for consistent error handling */
function handleError(error: unknown): { success: false; error: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { success: false, error: message };
}

/**
 * Resolve an image path that may refer to a real filesystem path or an attached file.
 * 
 * Resolution order (most specific → most general):
 * 1. Absolute filesystem path (if exists)
 * 2. Relative path from working directory (if exists)
 * 3. Common temp directories where LM Studio SDK stores attachments
 * 
 * @param inputPath - The raw path string provided by the tool caller
 * @param emitDiagnostics - Log the registered-attachment diagnostic on a miss. Default false: sync misses are
 *   EXPECTED for SDK attachments (the async Strategy-2 resolution runs afterwards and typically succeeds),
 *   so warnings here were pure noise — up to 6× per tool call via the grace loop, and warn→stderr surfaced
 *   as [ERROR] in the host log (log-noise fix 20.12). Callers pass true only on genuine final failure.
 * @returns Resolved absolute filesystem path, or null if not found
 */
function resolveImagePath(inputPath: string, emitDiagnostics = false): string | null {
  // Case-insensitive basename for attachment lookup
  const fileName = path.basename(inputPath);

  // Strategy 1: Direct absolute/relative filesystem path
  let resolvedPath: string;
  
  if (path.isAbsolute(inputPath)) {
    resolvedPath = inputPath; // absolute inputs keep existing behavior — used as-is, same existence/constraint checks
  } else {
    // 🔹 LOW fix 16.12 (FINDING 2): relative inputs resolve against getWorkingDir() (house resolvePath
    // convention), NOT process.cwd() — the two diverge after a mid-session change_directory()/project switch.
    resolvedPath = resolvePath(inputPath);
  }
  
  if (fs.existsSync(resolvedPath)) {
    return resolvedPath; // Found on disk, no further resolution needed
  }

  // Strategy 2: Fallback to common SDK temp directories
  const tempDirs = [
    os.tmpdir(),
    path.join(os.tmpdir(), 'lmstudio'),
    path.join(os.tmpdir(), 'ai-toolbox'),
  ];

  for (const tmpDir of tempDirs) {
    const candidatePath = path.join(tmpDir, fileName);
    if (fs.existsSync(candidatePath)) {
      console.log(`[AI Toolbox] Found attached image in temp dir: ${candidatePath}`);
      return candidatePath;
    }
  }

  // Strategy 3: Diagnostics ONLY when the caller knows every strategy has failed (emitDiagnostics=true).
  // console.log (stdout) — not warn: this is informational, and warn→stderr renders as [ERROR] in the host log.
  if (emitDiagnostics) {
    const availableAttachments = listAttachments();
    if (availableAttachments.length > 0) {
      console.log(`[AI Toolbox] Attachment "${fileName}" not found on disk. Registered attachments: ${availableAttachments.join(', ')}`);
    }
  }

  return null; // Not found via any strategy
}

/**
 * Resolve an attached SDK FileHandle to a real filesystem path by writing its content to temp.
 * 
 * LM Studio SDK's FileHandle exposes .readFile() → Promise<Buffer> or .read() → Promise<string>.
 * This function reads the attachment content and saves it to os.tmpdir()/ai-toolbox/ for downstream fs access.
 * 
 * @param inputPath - The raw path string provided by the tool caller (used as basename)
 * @returns Resolved absolute filesystem path, or null if attachment not found/readable
 */
async function resolveAttachmentFile(inputPath: string): Promise<string | null> {
  const fileName = path.basename(inputPath);
  
  // Find matching attachment via SDK FileHandle
  const attachment = getAttachment(fileName);
  if (!attachment) return null;

  // Typed interface matching LM Studio SDK's FileHandle (see promptPreprocessor.ts extractPdfText).
  // BUG #4 fix (08.12, live-proof): the shipped SDK (index.d.ts:2981) exposes getFilePath() → absolute disk path
  // and has NO readFile()/read() members — that's why attachment resolution always failed live while unit tests
  // with fake handles passed. Prefer the host path (no temp copy needed at all); keep legacy fallbacks.
  type FileHandleWithReadFile = {
    name: string;
    getFilePath?: () => Promise<string>;
    readFile?: () => Promise<Buffer>;
    read?: () => Promise<unknown>;
  };

  const handle = attachment as unknown as FileHandleWithReadFile;

  try {
    // Primary method (current SDK): direct host path for locally stored attachments
    if (typeof handle.getFilePath === 'function') {
      try {
        const diskPath = await handle.getFilePath();
        if (diskPath && fs.existsSync(diskPath)) {
          console.log(`[AI Toolbox] Attachment "${fileName}" → host file path: ${diskPath}`);
          return diskPath;
        }
      } catch { /* base64/remote namespace or transient failure — fall through to read methods */ }
    }

    let buffer: Buffer;

    if (handle.readFile) {
      // Primary method: .readFile() → Promise<Buffer>
      buffer = await handle.readFile();
    } else if (handle.read) {
      // Fallback: .read() → Promise<string | unknown> — convert to Buffer.
      // 🔹 LOW fix 16.12 (FINDING 3, same pattern as utils/attachmentResolution.ts): buffer-AWARE decode.
      // The old `Buffer.from(String(readResult))` utf-8-decoded BINARY reads into U+FFFD garbage. Buffers
      // (and other binary views) now pass through byte-for-byte; strings keep the identical utf-8 behavior
      // as before, so text attachments are unaffected.
      const readResult = await handle.read();
      if (typeof readResult === 'string') {
        buffer = Buffer.from(readResult, 'utf-8');
      } else if (Buffer.isBuffer(readResult)) {
        buffer = readResult;
      } else if (readResult instanceof ArrayBuffer) {
        buffer = Buffer.from(readResult);
      } else if (ArrayBuffer.isView(readResult)) {
        buffer = Buffer.from(readResult.buffer, readResult.byteOffset, readResult.byteLength);
      } else {
        buffer = Buffer.from(String(readResult)); // last-resort shape fallback (pre-fix behavior)
      }
    } else {
      console.warn(`[AI Toolbox] Attachment "${fileName}" has no readFile or read method`);
      return null;
    }

    // Write attachment content to a temp file so fs operations can access it
    const tempDir = path.join(os.tmpdir(), 'ai-toolbox');
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }

    const tempFilePath = path.join(tempDir, fileName);
    // ASYNC atomic write for binary data — crash-resilient
    await atomicWriteBinaryFile(tempFilePath, buffer);
    
    console.log(`[AI Toolbox] Resolved attached image "${fileName}" → ${tempFilePath} (${buffer.length} bytes)`);
    return tempFilePath;

  } catch (error) {
    const errorMsg = error instanceof Error ? error.message : String(error);
    console.warn(`[AI Toolbox] Failed to read attachment "${fileName}": ${errorMsg}`);
    return null;
  }
}

/** Small delay helper for the bounded temp-write grace window below (BUG #2 fix). */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Bounded retry window: give an async in-flight temp write up to ~500ms to materialize before giving up. */
const ATTACH_GRACE_ATTEMPTS = 5;
const ATTACH_GRACE_INTERVAL_MS = 100;

/**
 * Single validation checkpoint (BUG #3 fix, 08.12): file-ness + size limit + supported extension were each
 * checked twice with diverging error strings ("Path is not a file" vs "Resolved attachment is not a file"),
 * so the same defect produced two different errors depending on resolution strategy. One checkpoint now.
 */
function checkImageConstraints(resolvedPath: string, maxSizeBytes: number): { ok: true } | { ok: false; error: string } {
  const stat = fs.statSync(resolvedPath);

  // Verify it's a file (not directory)
  if (!stat.isFile()) {
    return { ok: false, error: `Resolved path is not a file: ${resolvedPath}` };
  }

  // Check size limit
  if (stat.size > maxSizeBytes) {
    return { ok: false, error: `Image exceeds maximum size of ${(maxSizeBytes / 1024 / 1024).toFixed(0)}MB` };
  }

  // Validate extension against the shared list
  const ext = path.extname(resolvedPath).toLowerCase();
  if (!VALID_IMAGE_EXTENSIONS.includes(ext)) {
    return { ok: false, error: `Unsupported image format: ${ext}. Supported: ${VALID_IMAGE_EXTENSIONS.join(', ')}` };
  }

  return { ok: true };
}

/** Validate image file exists and is within size limits. Returns resolved path for downstream use. */
async function validateImageFile(imagePath: string, maxSizeBytes: number = 50 * 1024 * 1024): Promise<{
  valid: boolean;
  error?: string;
  resolvedPath?: string;
}> {
  const fileName = path.basename(imagePath);

  // Strategy 1: Sync filesystem resolution (fast path for real files)
  let resolvedPath = resolveImagePath(imagePath);

  // BUG #2 fix (08.12): the sync scan can race with an async temp-write of a freshly registered attachment
  // (the file materializes moments after registration). When the session store knows this name, grant a
  // bounded grace window — re-scanning via resolveImagePath keeps all strategy-2 logic in one place.
  if (!resolvedPath && isAttached(fileName)) {
    for (let attempt = 1; attempt <= ATTACH_GRACE_ATTEMPTS && !resolvedPath; attempt++) {
      await sleep(ATTACH_GRACE_INTERVAL_MS);
      resolvedPath = resolveImagePath(imagePath);
    }
  }

  if (resolvedPath) {
    const constraints = checkImageConstraints(resolvedPath, maxSizeBytes);
    if (!constraints.ok) return { valid: false, error: constraints.error };
    return { valid: true, resolvedPath };
  }

  // Strategy 2: Async SDK FileHandle resolution (for attached images)
  const availableAttachments = listAttachments();
  if (availableAttachments.length > 0) {
    console.log(`[AI Toolbox] Sync path not found. Trying attachment resolution for "${imagePath}"...`);
    const attachmentPath = await resolveAttachmentFile(imagePath);
    if (attachmentPath && fs.existsSync(attachmentPath)) {
      const constraints = checkImageConstraints(attachmentPath, maxSizeBytes);
      if (!constraints.ok) return { valid: false, error: constraints.error };
      return { valid: true, resolvedPath: attachmentPath };
    }
  }

  // Strategy 3: Not found — provide helpful error context listing every probed location (08.12 enrichment)
  // 🔹 LOW fix 16.12 (FINDING 2): the relative probe uses the SAME working-dir anchor as resolution.
  // Log-noise fix 20.12: ONE quiet diagnostic here (genuine failure only) replaces the per-probe warn that
  // previously fired up to 6× per call (1 initial + 5 grace-loop retries) as stderr [ERROR] lines.
  resolveImagePath(imagePath, true);
  const probed = [
    path.isAbsolute(imagePath) ? imagePath : resolvePath(imagePath),
    ...[os.tmpdir(), path.join(os.tmpdir(), 'lmstudio'), path.join(os.tmpdir(), 'ai-toolbox')].map((d) => path.join(d, fileName)),
  ];
  return {
    valid: false,
    error: `Image file not found: ${imagePath}\nProbed locations:\n${probed.map((p) => `- ${p}`).join('\n')}\nRegistered attachments in session (persistent across turns): ${availableAttachments.join(', ') || 'none'}`
  };
}

/** Get image dimensions using simple header parsing. Exported for unit-test pins (FINDING 2, 16.12 review). */
export function getImageDimensions(imagePath: string): { width: number; height: number } | null {
  try {
    const buffer = fs.readFileSync(imagePath);
    
    // PNG: bytes 16-19 = width, 20-23 = height (big-endian)
    if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) {
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      return { width, height };
    }

    // JPEG: Need to find SOF marker and parse dimensions
    if (buffer[0] === 0xFF && buffer[1] === 0xD8) {
      let offset = 2;
      while (offset + 1 < buffer.length) {
        const markerByte = buffer[offset + 1];
        // SOF markers occupy 0xC0–0xCF EXCEPT 0xC4 (DHT), 0xC8 (DAC), 0xCC (DQT). The old mask
        // `(marker & 0xF8) === 0xC0` also matched 0xC4, latching onto Huffman-table segments.
        if (buffer[offset] === 0xFF && markerByte >= 0xC0 && markerByte <= 0xCF &&
            markerByte !== 0xC4 && markerByte !== 0xC8 && markerByte !== 0xCC) {
          // Found SOF marker. SOFn layout (ITU-T T.81 B.2.2): [FF xx marker][Lf length:2][P precision:1][Y height:2 BE][X width:2 BE]…
          // The old `offset += 4` landed ON the precision byte, shifting both reads by one — a real
          // 1920x1080 JPEG parsed as 14343x2052. Correct: skip marker(2) + length(2) + precision(1) = 5.
          if (offset + 9 > buffer.length) break; // truncated segment — refuse to guess dimensions
          const height = buffer.readUInt16BE(offset + 5);
          const width = buffer.readUInt16BE(offset + 7);
          return { width, height };
        }
        if (buffer[offset] === 0xFF) {
          if (offset + 4 > buffer.length) break; // truncated segment-length field
          offset += 2 + (buffer[offset + 2] << 8) + buffer[offset + 3];
        } else {
          offset++;
        }
      }
    }

    // GIF: bytes 6-7 = width, 8-9 = height (little-endian)
    if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38) {
      const width = buffer.readUInt16LE(6);
      const height = buffer.readUInt16LE(8);
      return { width, height };
    }

    // BMP: bytes 18-21 = width, 22-25 = height (little-endian)
    if (buffer[0] === 0x42 && buffer[1] === 0x4D) {
      const width = buffer.readInt32LE(18);
      const height = buffer.readInt32LE(22);
      return { width: Math.abs(width), height: Math.abs(height) };
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * Extract text from images using OCR (Tesseract.js).
 * Full implementation with progress tracking and detailed word-level data.
 */
async function imageToText({ imagePath, language = 'eng' }: ImageToTextParams): Promise<unknown> {
  try {
    const validation = await validateImageFile(imagePath);
    if (!validation.valid) return { success: false, error: validation.error };

    // Use resolved path for actual file operations (handles attachments transparently)
    // Explicit guard ensures TypeScript narrows string | undefined → string without non-null assertion
    if (!validation.resolvedPath) {
      return handleError(new Error('Internal: validateImageFile returned valid=true but no resolvedPath'));
    }
    const resolvedPath = validation.resolvedPath;

    // Get basic metadata
    const stat = fs.statSync(resolvedPath);
    const dimensions = getImageDimensions(resolvedPath);
    const ext = path.extname(resolvedPath).toLowerCase();

    // Import Tesseract.js dynamically
    // eslint-disable-next-line @typescript-eslint/no-require-imports
const Tesseract = require('tesseract.js');

    console.log(`[AI Toolbox] Starting OCR on ${resolvedPath} with language '${language}'...`);

    // Perform OCR with progress tracking
     
const result = await Tesseract.recognize(resolvedPath, language, {
      logger: (m: { status?: string; progress?: number }) => {
        // Type already declared in parameter signature
        const typed = m;
        if (typed.status === 'recognizing text') {
          console.log(`[AI Toolbox] OCR Progress: ${((typed.progress ?? 0) * 100).toFixed(0)}%`);
        }
      },
    });

    // Extract structured data from result
     
const ocrData = result as { data: { text: string; confidence: number; language: string; _version?: string; words?: unknown[] } };
    const extractedText = ocrData.data.text.trim();
    const wordCount = extractedText.split(/\s+/).filter((w: string) => w.length > 0).length;
    const lineCount = extractedText.split('\n').filter((l: string) => l.trim().length > 0).length;

    return {
      success: true,
      data: {
        text: extractedText,
        confidence: (ocrData.data as { confidence: number }).confidence.toFixed(2),
        language: (ocrData.data as { language: string }).language,
        version: (ocrData.data as { _version?: string })._version || "unknown",
        metadata: {
          path: imagePath, // Original input for user clarity
          resolvedPath: resolvedPath, // Actual file used
          size: `${(stat.size / 1024).toFixed(1)} KB`,
          format: ext.replace('.', '').toUpperCase(),
          dimensions: dimensions || { width: 'Unknown', height: 'Unknown' },
          wordCount,
          lineCount,
        },
        words: (ocrData as { data: { words?: unknown[] } }).data.words?.slice(0, 100) || [], // Limit to first 100 words for brevity
      },
    };
  } catch (error) {
    return handleError(error);
  }
}

/**
 * Describe image content - returns metadata and basic information.
 */
async function describeImage({ imagePath }: DescribeImageParams): Promise<unknown> {
  try {
    const validation = await validateImageFile(imagePath);
    if (!validation.valid) return { success: false, error: validation.error };

    // Use resolved path for actual file operations (handles attachments transparently)
    // Explicit guard ensures TypeScript narrows string | undefined → string without non-null assertion
    if (!validation.resolvedPath) {
      return handleError(new Error('Internal: validateImageFile returned valid=true but no resolvedPath'));
    }
    const resolvedPath = validation.resolvedPath;

    const stat = fs.statSync(resolvedPath);
    const dimensions = getImageDimensions(resolvedPath);
    const ext = path.extname(resolvedPath).toLowerCase();
    
    // Determine MIME type
    const mimeTypeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.bmp': 'image/bmp',
      '.webp': 'image/webp',
      '.tiff': 'image/tiff',
    };

    return {
      success: true,
      data: {
        path: imagePath, // Original input for user clarity
        resolvedPath: resolvedPath, // Actual file used
        size: stat.size,
        sizeHuman: `${(stat.size / 1024).toFixed(1)} KB`,
        format: ext.replace('.', '').toUpperCase(),
        mimeType: mimeTypeMap[ext] || 'image/unknown',
        dimensions: dimensions || { width: 'Unknown', height: 'Unknown' },
        createdAt: stat.birthtime,
        modifiedAt: stat.mtime,
      },
    };
  } catch (error) {
    return handleError(error);
  }
}

/**
 * POSIX single-quote wrap for shell arguments (security review 16.12, FINDING 1): inside '…' every byte
 * is literal to bash; the only character needing handling is the single quote itself, emitted as the
 * 4-char sequence '\'' (close quote, backslash-escaped quote, reopen quote). After wrapping, no $(…),
 * backtick, ${…} or double-quote expansion surface remains inside the argument.
 */
export function bashSingleQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Executable + argv for spawn() (never routed through a shell). */
export interface ScreenshotCommand { cmd: string; args: string[]; }

/**
 * Build the platform-specific screenshot command (security review 16.12, FINDING 1 — shell injection).
 *
 * The model-controlled outputPath is NEVER interpolated into a shell-interpretable surface:
 *  - win32: the path is embedded in a single-quoted PowerShell literal with ' → '' doubling (PowerShell's
 *    ONLY escape inside single-quoted strings) and the whole script travels as -EncodedCommand base64
 *    (UTF-16LE) — neither the command line nor the PowerShell parser can reinterpret path bytes.
 *    (Old code interpolated the raw path into '…' — an apostrophe broke out of the literal and executed
 *    arbitrary PowerShell; its `.replace(/\\/g, '\\')` was a no-op.)
 *  - darwin: the path is a plain argv element of screencapture — no shell parses it.
 *  - linux/bash: the path is bashSingleQuote()-wrapped — everything between the quotes is literal.
 *
 * Exported for unit tests (tests/injectionHardeningFixes.test.ts); screenshotDesktop() is the sole
 * production caller. Formats and return shape are otherwise unchanged.
 */
export function buildScreenshotCommand(platform: string, finalOutputPath: string, format: 'png' | 'jpeg', quality: number): ScreenshotCommand {
  switch (platform) {
    case 'win32': {
      // PowerShell single-quoted strings escape by doubling the quote — nothing else is interpreted.
      const psPathLiteral = finalOutputPath.replace(/'/g, "''");
      // quality arrives zod-validated (1–100); clamp defensively so no non-finite value can reach the script text.
      const q = Number.isFinite(quality) ? Math.min(100, Math.max(1, Math.round(quality))) : 90;
      const psScript = `
        Add-Type -AssemblyName System.Windows.Forms;
        Add-Type -AssemblyName System.Drawing;
        $screen = [System.Windows.Forms.Screen]::PrimaryScreen;
        $bitmap = New-Object System.Drawing.Bitmap($screen.Bounds.Width, $screen.Bounds.Height);
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap);
        $graphics.CopyFromScreen(0, 0, 0, 0, $bitmap.Size);
        ${format === 'jpeg' ? `
        # MEDIUM review 16.12 (FINDING 8): real System.Drawing API. The old code referenced two .NET
        # imaging types that do not exist (verified dead code path), so format='jpeg' screenshots
        # ALWAYS failed on Windows. This form was verified live on Windows PowerShell 5.1 through the
        # same -EncodedCommand transport: noisy 320x240 bitmap, quality 10 -> 7.7KB vs quality 95 ->
        # 64KB (the EncoderQuality parameter demonstrably applies) and a valid JPEG (FFD8 magic).
        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' };
        $encoderParams = New-Object System.Drawing.Imaging.EncoderParameters(1);
        $encoderParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]${q});
        $bitmap.Save('${psPathLiteral}', $codec, $encoderParams);` : `
        $bitmap.Save('${psPathLiteral}', [System.Drawing.Imaging.ImageFormat]::Png);`}
        $graphics.Dispose();
        $bitmap.Dispose();
      `;
      return { cmd: 'powershell.exe', args: ['-NoProfile', '-EncodedCommand', Buffer.from(psScript, 'utf16le').toString('base64')] };
    }

    case 'darwin':
      // macOS: screencapture receives the path as a direct argv element — no shell involved.
      return { cmd: 'screencapture', args: ['-m', '-x', finalOutputPath] };

    default:
      // Linux: gnome-screenshot or ImageMagick import; the path is single-quote wrapped for bash.
      const bashPath = bashSingleQuote(finalOutputPath);
      return { cmd: '/bin/bash', args: ['-c', `(gnome-screenshot -f ${bashPath} 2>/dev/null || import -window root ${bashPath} 2>/dev/null) || echo "Failed"`] };
  }
}

/**
 * Capture desktop screenshot and save to file.
 * Uses platform-specific commands for cross-platform support.
 */
async function screenshotDesktop({ 
  outputPath, 
  format = 'png',
  quality = 90
}: ScreenshotDesktopParams): Promise<unknown> {
  try {
    // `spawn` is the module-level static import above. The former per-call
    // `await import('child_process')` threw ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING_FLAG under the CJS Jest
    // transform, so EVERY capture short-circuited into handleError() below — the mocked spawn was never
    // reached and tests/lowFixes1612Round2.test.ts A1 measured the import fault, not the timeout path.
    
    // Generate output path if not provided
    const finalOutputPath = outputPath || (() => {
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, -5);
      return path.join(os.tmpdir(), `screenshot-${timestamp}.${format}`);
    })();

    // Ensure directory exists
    const dir = path.dirname(finalOutputPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    const platform = os.platform();
    // Command construction lives in buildScreenshotCommand() (exported for tests): the model-controlled
    // outputPath never reaches a shell-interpretable surface — see the FINDING 1 notes there.
    const { cmd, args } = buildScreenshotCommand(platform, finalOutputPath, format, quality);

    // Execute screenshot command
    return new Promise((resolve, reject) => {
      const proc = spawn(cmd, args);
      
      let stderr = '';
      proc.stderr?.on('data', (data: Buffer) => {
        stderr += data.toString();
      });

      // Timeout after 10 seconds — 🔹 LOW fix 16.12 (FINDING 1): the timer handle is captured and
      // cleared on every completion path (close/error) in a finally-style settlement, so it can
      // neither leak nor fire late after the operation completed (pre-fix: a late kill()/reject()
      // ran against an already-settled operation and the timer survived the whole process).
      const timeoutHandle = setTimeout(() => {
        proc.kill();
        reject(new Error('Screenshot timed out'));
      }, 10000);

      proc.on('close', (code) => {
        clearTimeout(timeoutHandle);
        if (code === 0 && fs.existsSync(finalOutputPath)) {
          const stat = fs.statSync(finalOutputPath);
          resolve({
            success: true,
            data: {
              path: finalOutputPath,
              size: stat.size,
              sizeHuman: `${(stat.size / 1024).toFixed(1)} KB`,
              format: format.toUpperCase(),
            },
          });
        } else {
          reject(new Error(`Screenshot failed (exit code ${code}): ${stderr || 'Unknown error'}`));
        }
      });

      proc.on('error', (err) => {
        clearTimeout(timeoutHandle);
        reject(err);
      });
    });
  } catch (error) {
    return handleError(error);
  }
}

/**
 * Compare two images — perceptual similarity scoring since the 09.12 image-arc #1.
 *
 * Behavior ladder (perceptualDiff.ts carries the algorithm):
 *   1. Byte-identical           → isIdentical:true, exactly 100 (fast path, zero decoding).
 *   2. Perceptually decodable   → similarityPercent 0–100 via 64-bit dHash + Hamming agreement, always attached,
 *                                independent of dimension mismatch (demoted from hard short-circuit to metadata).
 *   3. Decode unavailable       → honest byte-only fallback response with image sizes; never pretends otherwise.
 */
/** Exported for integration pins (tests/perceptualDiff.test.ts); production path is registerImageProcessingTools(). */
export async function compareImages({ image1Path, image2Path }: CompareImagesParams): Promise<unknown> {
  try {
    // Validate both files (returns resolved paths for attachment support)
    const validation1 = await validateImageFile(image1Path);
    if (!validation1.valid) return { success: false, error: validation1.error };

    const validation2 = await validateImageFile(image2Path);
    if (!validation2.valid) return { success: false, error: validation2.error };

    // Use resolved paths for actual file operations (handles attachments transparently)
    // Explicit guards ensure TypeScript narrows string | undefined → string without non-null assertions
    if (!validation1.resolvedPath || !validation2.resolvedPath) {
      return handleError(new Error('Internal: validateImageFile returned valid=true but no resolvedPath'));
    }
    const resolvedPath1 = validation1.resolvedPath;
    const resolvedPath2 = validation2.resolvedPath;

    // Read both images (byte-equality needs the raw bytes; perceptual path re-reads via sharp)
    const buffer1 = fs.readFileSync(resolvedPath1);
    const buffer2 = fs.readFileSync(resolvedPath2);

    if (buffer1.equals(buffer2)) {
      return {
        success: true,
        data: {
          isIdentical: true,
          similarityPercent: 100,
          verdict: 'identical',
          dimensionsMatch: true, // byte-identical files trivially share metadata & pixels
          note: 'Images are byte-identical',
          image1Size: buffer1.length,
          image2Size: buffer2.length,
        },
      };
    }

    // Dimensions come from the (bug-prone) hand-rolled header parser but MUST NOT emit garbage like 18433x2050 —
    // implausible values degrade to null/"unknown" instead of misleading the agent (EXIF-lite, step 6).
    const rawDims1 = getImageDimensions(resolvedPath1);
    const rawDims2 = getImageDimensions(resolvedPath2);
    const dims1 = isPlausibleDimensions(rawDims1) ? rawDims1 : null;
    const dims2 = isPlausibleDimensions(rawDims2) ? rawDims2 : null;

    // Perceptual pass: dHash fingerprints on both files; null ⇒ decode unavailable → byte-only honesty.
    const bits1 = await computeDHashForFile(resolvedPath1);
    const bits2 = await computeDHashForFile(resolvedPath2);

    if (bits1 === null || bits2 === null) {
      return {
        success: true,
        data: {
          isIdentical: false,
          similarityPercent: 'Unknown (perceptual pass unavailable)',
          dimensionsMatch: dims1 && dims2 ? dims1.width === dims2.width && dims1.height === dims2.height : null,
          image1Dimensions: dims1 ?? { width: null, height: null },
          image2Dimensions: dims2 ?? { width: null, height: null },
          note: 'Could not decode pixels for perceptual comparison; byte comparison only.',
          image1Size: buffer1.length,
          image2Size: buffer2.length,
        },
      };
    }

    const agreement = dhashAgreement(bits1, bits2);
    return {
      success: true,
      data: {
        isIdentical: false, // perceptually equal ≠ byte-identical; both facts reported separately
        similarityPercent: agreement.similarityPercent,
        verdict: verdictForSimilarity(agreement.similarityPercent),
        dimensionsMatch: dims1 && dims2 ? dims1.width === dims2.width && dims1.height === dims2.height : null,
        image1Dimensions: dims1 ?? { width: null, height: null },
        image2Dimensions: dims2 ?? { width: null, height: null },
        bitsDiffering: agreement.differingBits,
        note: 'Similarity is gradient-based (dHash): re-encodings/resizes of the same scene score high; unrelated content clearly diverges.',
        image1Size: buffer1.length,
        image2Size: buffer2.length,
      },
    };
  } catch (error) {
    return handleError(error);
  }
}

// ==================== Tool Registration ====================

/**
 * Register all image processing tools.
 * @param config Plugin configuration
 * @returns Array of registered tools
 */
export function registerImageProcessingTools(_config: PluginConfig): Tool[] {
  return [
    tool({
      name: 'image_to_text',
      description: `Extract text from images using OCR (Tesseract.js).\n\nSupported formats: PNG, JPG, JPEG, BMP, GIF, TIFF, WebP. Maximum file size: 50MB.\n\nReturns:\n- Extracted text content\n- Confidence score (0-100)\n- Detected language\n- Word count and line count\n- Per-word data with bounding boxes (first 100 words)`,
      parameters: {
        imagePath: z.string().describe('Path to the image file'),
        language: z.string().optional().default('eng').describe('Language code for OCR (e.g., "eng", "deu", "chi_sim"). Default: "eng"'),
      },
      implementation: async ({ imagePath, language }: ImageToTextParams) => imageToText({ imagePath, language }),
    }),

    tool({
      name: 'describe_image',
      description: `Get detailed metadata about an image file including dimensions, format, size, and timestamps.\n\nSupported formats: PNG, JPG, JPEG, BMP, GIF, WebP, TIFF.`,
      parameters: {
        imagePath: z.string().describe('Path to the image file'),
      },
      implementation: async ({ imagePath }: DescribeImageParams) => describeImage({ imagePath }),
    }),

    tool({
      name: 'screenshot_desktop',
      description: `Capture a screenshot of the desktop and save it to a file.\n\nCross-platform support:\n- Windows: Uses .NET GDI+ via PowerShell\n- macOS: Uses screencapture command\n- Linux: Uses gnome-screenshot or ImageMagick import\n\nOutput is saved to temp directory if no path specified.`,
      parameters: {
        outputPath: z.string().optional().describe('Output file path. Defaults to temp directory with timestamp.'),
        format: z.enum(['png', 'jpeg']).default('png').describe('Image format. Default: "png"'),
        quality: z.number().min(1).max(100).default(90).describe('JPEG quality (1-100). Only applies to JPEG format. Default: 90'),
      },
      implementation: async ({ outputPath, format, quality }: ScreenshotDesktopParams) => screenshotDesktop({ outputPath, format, quality }),
    }),

    tool({
      name: 'compare_images',
      description: `Compare two images for perceptual similarity (0-100) plus byte identity and dimensions.\n\nReturns:\n- similarityPercent 0-100: dHash gradient-hash agreement; re-encodings/resizes of the same scene score >=97, unrelated content clearly diverges\n- isIdentical: true only for byte-identical files (exact match)\n- verdict: identical | highly-similar | notable-differences | unrelated-images\n- dimensionsMatch + reported dimensions per image (implausible header-parsed values are nulled, never guessed)`,
      parameters: {
        image1Path: z.string().describe('Path to the first image'),
        image2Path: z.string().describe('Path to the second image'),
      },
      implementation: async ({ image1Path, image2Path }: CompareImagesParams) => compareImages({ image1Path, image2Path }),
    }),
  ];
}
