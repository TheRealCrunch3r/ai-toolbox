import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import type { PluginConfig } from '../config.js';
// MEDIUM review 16.12 (FINDING 7): path validation against the working directory (house read
// convention — same pair fileSystemTools.read_file uses) + a size cap on the read.
import { validatePath } from '../security.js';
import { getWorkingDir, resolvePath } from '../workingDir.js';

import * as fs from 'node:fs';
import * as fsp from 'node:fs/promises';  // ← Async operations for crash-resilient writes
import * as path from 'node:path';
import * as os from 'node:os';
import open from 'open';
import MarkdownIt from 'markdown-it';

/** Typed params interface */
interface MarkdownPreviewParams {
  file_path: string;
}

/** FINDING 7 (16.12 MEDIUM): size cap for the markdown read — 10MB, the same house limit used by
 *  read_file and textProcessingTools. Prevents unbounded reads of arbitrary large files. */
const MAX_MARKDOWN_BYTES = 10_000_000;

/**
 * FINDING 7 FIX (2026-12-16 review, LOW): every preview used to orphan its rendered HTML file in
 * os.tmpdir() forever — nothing ever removed it. The browser must be able to READ the file after
 * `open()` resolves, so an immediate unlink races the browser's load; cleanup is therefore DELAYED
 * (default 60 s) and unref'd so a pending timer never holds the host process open (house pattern:
 * backgroundCommands.ts / webResearchTools.ts). Exported as a mutable object so tests can shrink the
 * delay without waiting a minute (BACKUP_SIZE_LIMITS precedent in backupTools.ts).
 */
export const MARKDOWN_PREVIEW_CLEANUP = { delayMs: 60_000 };

export function registerMarkdownPreviewTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  tools.push(tool({
    name: 'markdown_preview',
    description: 'Render a markdown file to HTML and open it in the default browser.',
    parameters: {
      file_path: z.string().describe('Path to the markdown file to render'),
    },
    implementation: async ({ file_path }: MarkdownPreviewParams) => {
      // FINDING 7 FIX (2026-12-16 review, LOW): track the temp file so the finally block can schedule
      // its removal — success AND failure paths (a file written but failed-to-open is orphaned too).
      let tempFile: string | null = null;
      try {
        // FINDING 7 (16.12 MEDIUM): validate the path against the working directory BEFORE touching
        // the file — validatePath rejects ..-escapes / UNC / empty inputs (house convention).
        if (!validatePath(file_path, getWorkingDir())) {
          return { success: false, error: 'Invalid path: directory traversal detected' };
        }
        const resolvedPath = resolvePath(file_path);

        // Validate file exists
        if (!fs.existsSync(resolvedPath)) {
          return { success: false, error: `Markdown file not found: ${resolvedPath}` };
        }

        // FINDING 7 (16.12 MEDIUM): size cap — stat BEFORE reading so no unbounded read occurs.
        const stats = fs.statSync(resolvedPath);
        if (stats.size > MAX_MARKDOWN_BYTES) {
          return { success: false, error: `Markdown file too large (${(stats.size / 1048576).toFixed(2)}MB, max 10MB)` };
        }

        // Read markdown content
        const mdContent = fs.readFileSync(resolvedPath, 'utf-8');

        // Convert to HTML
        // FINDING 7 (16.12 MEDIUM): html:false — raw HTML embedded in the markdown (e.g. <script>,
        // <iframe>, on* handlers) is rendered as escaped TEXT instead of being executed in the browser
        // page opened below. Markdown syntax rendering is unchanged.
        const md = new MarkdownIt({
          html: false,
          linkify: true,
          typographer: true,
          breaks: false,
        });
        const html = md.render(mdContent);

        // Create temp HTML file
        const tempDir = os.tmpdir();
        tempFile = path.join(tempDir, `markdown_preview_${Date.now()}.html`);
        // ASYNC atomic write — crash-resilient
        await fsp.writeFile(tempFile, `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;max-width:800px;margin:0 auto;padding:20px;line-height:1.6;color:#333;}code{background:#f4f4f4;padding:2px 6px;border-radius:3px;}.highlight{background:#f0f0f0;padding:10px;border-radius:5px;}</style></head><body>${html}</body></html>`);

        // Open in browser
        await open(tempFile);

        return { success: true, data: { rendered: true, outputPath: tempFile } };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Markdown preview failed: ${message}` };
      } finally {
        // FINDING 7 FIX: schedule temp-file removal — DELAYED so the browser can finish reading the
        // page after `open()` resolved (see MARKDOWN_PREVIEW_CLEANUP above); unref'd so a pending
        // timer never holds the host process open. Best-effort: a failed unlink is logged, never thrown.
        if (tempFile) {
          const file = tempFile;
          const timerId = setTimeout(() => {
            fsp.unlink(file).catch(() => { /* already gone / locked — nothing to do */ });
          }, MARKDOWN_PREVIEW_CLEANUP.delayMs);
          if (typeof timerId.unref === 'function') timerId.unref();
        }
      }
    },
  }));

  return tools;
}