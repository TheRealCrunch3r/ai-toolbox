import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
// C5 FIX: Proper typing instead of any
import type * as Puppeteer from 'puppeteer';

let puppeteerModule: typeof Puppeteer | null = null;

async function getPuppeteer(): Promise<typeof Puppeteer> {
  if (!puppeteerModule) {
    const imported = await import('puppeteer');
    puppeteerModule = imported.default || imported;
  }
  return puppeteerModule;
}

/** Reset puppeteer module cache (for testing) */
export function resetPuppeteerCache(): void {
  puppeteerModule = null;
}

/** M1 TEST SEAM: inject a puppeteer module for hermetic tests — jest.mock('puppeteer') does NOT intercept
 *  the dynamic `await import('puppeteer')` under this ts-jest/NodeNext setup (same finding as the SSRF tests),
 *  so the launch-race suite injects a fake launch here instead of launching real Chrome. Pass null to reset. */
export function setPuppeteerModuleForTesting(lib: typeof Puppeteer | null): void {
  puppeteerModule = lib;
}
import type { PluginConfig } from '../config';
import { getWorkingDir, resolvePath } from '../workingDir';
// M2/M3 FIX (review 16.12): house path-validation convention (same as fileSystemTools/save_file,
// textProcessingTools, dataVisualizationTools chart output) — reject ..-escapes/UNC before resolving.
import { validatePath } from '../security';
// Finding 1 (review 16.12): reuse the HTTP client's SSRF guard (http/https-only scheme allowlist +
// private/loopback/link-local/metadata host blocklist) for every browser navigation URL.
import { validateUrl } from './httpClientTools';
import * as fs from 'fs';
import * as fsp from 'fs/promises';  // ← Async operations for crash-resilient writes
import * as path from 'path';


/** Browser session manager with auto-cleanup and connection pooling (singleton pattern) */
class BrowserSessionManager {
  private browserInstance: Puppeteer.Browser | null = null;
  private currentPage: Puppeteer.Page | null = null;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private lastActivity = Date.now();
  private readonly INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes
  private readonly MAX_RETRIES = 2;
  private retryCount = 0;
  // M1 FIX (review 16.12): in-flight launch promise — concurrent getBrowser() callers share ONE Chrome launch.
  private launchPromise: Promise<Puppeteer.Browser> | null = null;

  /** Get or create a persistent Puppeteer browser instance with auto-retry */
  async getBrowser(): Promise<Puppeteer.Browser> {
    if (!this.browserInstance || !this.browserInstance.connected) {
      // M1 FIX (review 16.12): before this fix, two concurrent callers BOTH passed the null check above
      // before either `this.browserInstance = await launch(...)` assignment landed → two Chrome processes,
      // the first overwritten without close (leaked process). Cache the in-flight promise so concurrent
      // callers await the SAME launch. `finally` clears it once settled: on success later callers short-
      // circuit on browserInstance; on failure the next call may retry; a disposed session re-launches fresh.
      const inflight = (this.launchPromise ??= this.launchWithRetry());
      try {
        this.browserInstance = await inflight;
      } finally {
        this.launchPromise = null; // never keep a stale settled promise — dispose() may have null'd the instance
      }
    }
    this.resetCleanupTimer();
    return this.browserInstance;
  }

  /** Launch Chrome with retry/backoff — extracted from getBrowser() so concurrent callers share one promise (M1 FIX). */
  private async launchWithRetry(): Promise<Puppeteer.Browser> {
    this.retryCount = 0;
    while (this.retryCount < this.MAX_RETRIES) {
      try {
        // H2 FIX: Chrome executable detection for Windows (Puppeteer often fails to find Chrome on Windows)
        const puppeteerLib = await getPuppeteer();

        let chromePath: string | undefined;
        if (process.platform === 'win32') {
          const possiblePaths = [
            path.join(process.env['LOCALAPPDATA'] || '', 'Google\\Chrome\\Application\\chrome.exe'),
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          ];
          for (const candidate of possiblePaths) {
            if (fs.existsSync(candidate)) {
              chromePath = candidate;
              break;
            }
          }
        }

        return await puppeteerLib.launch({
          headless: true,
          executablePath: chromePath, // Use detected Chrome path if found
          args: ['--no-sandbox', '--disable-setuid-sandbox'] // Performance optimizations
        });
      } catch (error) {
        this.retryCount++;
        if (this.retryCount >= this.MAX_RETRIES) throw error;
        await new Promise(resolve => setTimeout(resolve, 1000 * this.retryCount)); // Exponential backoff
      }
    }
    throw new Error('Browser launch failed'); // unreachable — loop throws the last error before exhausting
  }

  /** Get or create a page in the persistent browser instance */
  async getPage(): Promise<Puppeteer.Page> {
    if (!this.currentPage || !await this.isPageValid()) {
      const browser = await this.getBrowser();
      this.currentPage = await browser.newPage();
    }
    this.resetCleanupTimer();
    return this.currentPage;
  }

  /** Check if current page is still valid */
  private async isPageValid(): Promise<boolean> {
    try {
      if (!this.currentPage) return false;
      await this.currentPage.evaluate('1'); // Quick validation
      return true;
    } catch {
      return false;
    }
  }

  /** Reset the inactivity cleanup timer */
  private resetCleanupTimer(): void {
    if (this.cleanupTimer) clearTimeout(this.cleanupTimer);
    this.lastActivity = Date.now();
    this.cleanupTimer = setTimeout(() => this.dispose(), this.INACTIVITY_TIMEOUT_MS);
  }

  /** Explicitly dispose browser and cancel cleanup timer */
  async dispose(): Promise<void> {
    if (this.cleanupTimer) clearTimeout(this.cleanupTimer);
    try {
      if (this.browserInstance && this.browserInstance.connected) {
        // eslint-disable-next-line @typescript-eslint/await-thenable
        await this.browserInstance.close();
      }
    } catch {
      // Ignore close errors
    } finally {
      this.browserInstance = null;
      this.currentPage = null;
      this.launchPromise = null; // M1 FIX: drop any in-flight/stale launch promise so the next getBrowser() launches fresh
      this.lastActivity = Date.now();
      this.retryCount = 0;
    }
  }

  /** Check if browser is connected */
  isConnected(): boolean {
    return !!(this.browserInstance && this.browserInstance.connected);
  }

  /** Get the current page (public accessor) */
  getCurrentPage(): Puppeteer.Page | null {
    return this.currentPage;
  }

  /** Set the current page (public setter) */
  setCurrentPage(page: Puppeteer.Page | null): void {
    this.currentPage = page;
  }
}

// Singleton instance for this module (exported so dataVisualizationTools can reuse it)
export const browserManager = new BrowserSessionManager();

/** Export cleanup function for plugin unload lifecycle */
export function cleanupBrowserSession(): Promise<void> {
  return browserManager.dispose();
}

// C5 FIX: Proper param types
interface BrowserOpenPageParams {
  url: string;
  screenshot_path?: string;
  wait_for_selector?: string;
  full_page_screenshot?: boolean;
}

interface BrowserSessionControlParams {
  actions?: unknown[];
  read_page?: boolean;
  full_read?: boolean;
  screenshot_path?: string;
}

interface PreviewHtmlParams {
  html_content: string;
  file_name?: string;
}

interface OpenFileParams {
  target: string;
}

// ==================== 04.10 ABORT-CONTRACT (house idiom) ====================
/** Structural slice of the SDK's ToolCallContext — same ctx contract as executionTools.ts / webResearchTools.ts. */
interface ToolCallContextLike { signal?: AbortSignal; }

/** House abort envelope: no page content exists when a host cancel wins, so this mirrors httpClientTools' reporting
 *  (flag presence is the contract). The singleton browser is NOT disposed on abort — same as every other error path here. */
function abortedEnvelope(hint: string): { success: boolean; aborted: true; error: string } {
  return { success: false as const, aborted: true, error: hint };
}

// M2/M3 FIX (review 16.12): resolve a model-supplied WRITE path safely against the working directory.
// House convention (fileSystemTools/save_file, textProcessingTools, dataVisualizationTools chart output):
// validatePath() first (rejects ..-escapes and UNC paths). Two gaps validatePath does NOT cover, closed here:
//  - absolute inputs ('C:\...\evil.png'): path.resolve(base, absolute) returns the input UNCHANGED, so
//    validatePath+resolvePath alone would happily write outside the working dir → explicit isAbsolute reject;
//  - belt-and-braces containment: the resolved path must stay INSIDE getWorkingDir().
// Returns null on any rejection; the caller reports the house error string.
function resolveSafeWritePath(userPath: string): string | null {
  if (!userPath || !validatePath(userPath, getWorkingDir())) return null;
  if (path.isAbsolute(userPath)) return null;
  const resolved = resolvePath(userPath);
  const rel = path.relative(getWorkingDir(), resolved);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return resolved;
}

/** House error string for rejected write paths (same text as fileSystemTools/textProcessingTools). */
const PATH_REJECTION_ERROR = 'Invalid path: directory traversal detected';

// FINDING 8 FIX (2026-12-16 review, LOW): open_file handed ANY target straight to the system `open`
// command — arbitrary absolute paths, ..-escapes, UNC shares and file:// URLs all launched system
// applications on targets outside the working dir. Gate added in the tool below:
//  - URL-shaped targets (scheme://) go through the shared SSRF guard (validateUrl — http/https only,
//    the same blocklist browser_open_page uses), so file:///data:/smb:// etc. are rejected;
//  - everything else is a file path resolved against the working dir via resolveSafeOpenPath() below
//    (validatePath + containment INSIDE the working dir). Absolute inputs INSIDE the working dir stay
//    usable here — open is read-only, unlike the write-path convention above which rejects absolutes
//    outright; the containment check still keeps every resolved target inside the wd.
// Exported as a pure function so tests can pin acceptance without launching the real `open` package
// (its dynamic import resolves the REAL module under this ts-jest setup — house note).
const URL_SHAPE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;

export function resolveSafeOpenPath(userPath: string): string | null {
  if (!userPath || !validatePath(userPath, getWorkingDir())) return null;
  const resolved = path.isAbsolute(userPath) ? path.normalize(userPath) : resolvePath(userPath);
  const rel = path.relative(getWorkingDir(), resolved);
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return resolved;
}

export function registerBrowserTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];
  // browser_open_page tool
  tools.push(tool({
    name: 'browser_open_page',
    description: 'Open a webpage in a headless browser (Puppeteer), render it once, and return content.',
    parameters: {
      url: z.string().url().describe('The URL to open'),
      screenshot_path: z.string().optional().describe('Path to save a screenshot.'),
      wait_for_selector: z.string().optional().describe('CSS selector to wait for before returning.'),
      full_page_screenshot: z.boolean().optional().default(false).describe('If true, captures the full page when taking a screenshot.'),
    },
    implementation: async ({ url, screenshot_path, wait_for_selector, full_page_screenshot }: BrowserOpenPageParams, ctx?: ToolCallContextLike) => { // 04.10 ABORT-CONTRACT: host abort signal (2nd impl param per SDK contract)
      // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
      if (ctx?.signal?.aborted) console.log(`[browser_open_page] aborted-in 0ms (host signal already fired before open start)`);

      // 04.10 ABORT-CONTRACT: host cancel already in effect → do not even touch the session manager — getPage() could
      // LAUNCH Chrome for an already-cancelled call, which is exactly what this gate prevents.
      if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel before open started — no page was navigated. Re-run when convenient.');

      // Finding 1 (review 16.12): z.string().url() accepts ANY scheme — file:///C:/... would load a local file
      // and the extracted pageText (up to 2000 chars) becomes a repeatable local-file read; internal hosts
      // (http://localhost:1234 = LM Studio's own API, 169.254.169.254 cloud metadata) are equally reachable.
      // Gate BEFORE getPage() so a rejected URL never even launches Chrome.
      const urlCheck = validateUrl(url);
      if (!urlCheck.valid) return { success: false, error: urlCheck.error };

      // M2 FIX (review 16.12): screenshot_path went raw into page.screenshot({ path }) — absolute paths or
      // ..-escapes wrote a PNG anywhere on disk, silently overwriting files. Resolve against the working dir
      // and PRE-GATE before getPage() so a rejected path never even launches Chrome (same gate ordering as
      // the SSRF URL check above).
      let screenshotFullPath: string | null = null;
      if (screenshot_path) {
        screenshotFullPath = resolveSafeWritePath(screenshot_path);
        if (!screenshotFullPath) return { success: false, error: PATH_REJECTION_ERROR };
      }

      const sig = ctx?.signal; // 04.10 ABORT-CONTRACT: forwarded raw into puppeteer (GoToOptions/WaitForSelectorOptions accept AbortSignal natively)
      let page: Puppeteer.Page | null = null;

      try {
        // H3 FIX: Use getPage() instead of getBrowser()+getCurrentPage() — unified sync with session_control
        page = await browserManager.getPage();

        // 04.10 ABORT-CONTRACT: cooperative re-gate after the (potentially slow) Chrome launch — an abort arriving in
        // that window must not navigate a freshly launched browser for a cancelled call.
        if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel before navigation — no page was navigated. Re-run when convenient.');

        if ((await page.url()) !== url) {
          await page.goto(url, { waitUntil: 'domcontentloaded', ...(sig && { signal: sig }) }); // 04.10 ABORT-CONTRACT: spread is a no-op without hostSignal — happy path untouched
        } else {
          // Page already at correct URL — skip navigation (H3 FIX)
        }

        if (wait_for_selector) {
          try {
            await page.waitForSelector(wait_for_selector, { timeout: 5000, ...(sig && { signal: sig }) }); // 04.10 ABORT-CONTRACT
          } catch {
            // Ignore timeout, continue with content extraction
            if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel mid-open — navigation was cancelled before completion. Re-run when convenient.'); // 04.10 ABORT-CONTRACT: the wait's swallow-all catch must not hide a host cancel
          }
        }

        const resultData: Record<string, unknown> = { url, opened: true };

        if (screenshotFullPath) {
          await page.screenshot({ path: screenshotFullPath, fullPage: full_page_screenshot });
          resultData.screenshotSaved = true;
        }

        // H1 FIX: Function expression instead of template literal — SDK serialization breaks 'return' strings
        // NOTE: evaluate() callback runs in Chromium DOM context where document exists
        const textContent = await page.evaluate(() => {
          // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return
          return (document as any)?.body?.innerText || '';
        }) as unknown as string;
        resultData.pageText = textContent.substring(0, 2000);

        return { success: true, data: resultData };
      } catch (error: unknown) {
        // 04.10 ABORT-CONTRACT: puppeteer surfaces a host cancel as an abort Error from goto/waitForSelector — report
        // the aborted envelope, not a generic page failure (timeout/network errors unchanged below). The singleton
        // browser is intentionally left alive (same as every other error path here).
        if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel mid-open — navigation was cancelled before completion. Re-run when convenient.');
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Failed to open page: ${message}` };
      } finally {
        // NOTE: We don't close the browser here because we use a singleton pattern.
        // The browser stays alive for subsequent requests via browser_session_control.
        // Use browser_session_close to explicitly terminate it.
      }
    },
  }));

  // browser_session_control tool
  tools.push(tool({
    name: 'browser_session_control',
    description: 'Control the active persistent browser session. Supports actions, page reading, screenshot capture.',
    parameters: {
      actions: z.array(
        z.object({
          type: z.enum(['click', 'type', 'goto', 'evaluate']).describe('Action type'),
          selector: z.string().optional().describe('CSS selector for click/type actions'),
          text: z.string().optional().describe('Text to type (for type action)'),
          url: z.string().url().optional().describe('URL to navigate to (for goto action)'),
          script: z.string().optional().describe('JavaScript code to evaluate (for evaluate action)'),
        })
      ).optional().describe('Optional scripted browser actions to execute.'),
      read_page: z.boolean().optional().default(false).describe('If true, returns page metadata.'),
      full_read: z.boolean().optional().default(false).describe('If true, forces full page text output.'),
      screenshot_path: z.string().optional().describe('Optional screenshot output path.'),
    },
    implementation: async ({ actions, read_page, full_read, screenshot_path }: BrowserSessionControlParams, ctx?: ToolCallContextLike) => { // 04.10 ABORT-CONTRACT: host abort signal (2nd impl param per SDK contract)
      // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
      if (ctx?.signal?.aborted) console.log(`[browser_session_control] aborted-in 0ms (host signal already fired before control start)`);

      // 04.10 ABORT-CONTRACT: host cancel already in effect → do not touch the session manager (getPage() could launch Chrome).
      if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel before control started — no actions were executed. Re-run when convenient.');

      // Finding 1 (review 16.12): goto-action URLs go through the same SSRF guard as browser_open_page.
      // PRE-PASS: a rejected URL fails the WHOLE call before any earlier action executes and before Chrome launches.
      if (actions && Array.isArray(actions)) {
        for (const action of actions as Record<string, unknown>[]) {
          if (action.type === 'goto' && typeof action.url === 'string') {
            const gotoPreCheck = validateUrl(action.url);
            if (!gotoPreCheck.valid) return { success: false, error: gotoPreCheck.error };
          }
        }
      }

      // M2 FIX (review 16.12): same screenshot_path gate as browser_open_page — PRE-pass rejects a bad
      // path BEFORE any action executes and before Chrome launches.
      let screenshotFullPath: string | null = null;
      if (screenshot_path) {
        screenshotFullPath = resolveSafeWritePath(screenshot_path);
        if (!screenshotFullPath) return { success: false, error: PATH_REJECTION_ERROR };
      }

      const sig = ctx?.signal; // 04.10 ABORT-CONTRACT: forwarded raw into puppeteer where the option type accepts AbortSignal (goto only — click/type don't)
      let page: Puppeteer.Page | null = null;

      try {
        page = await browserManager.getPage();

        if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel before control started — no actions were executed. Re-run when convenient.'); // 04.10 ABORT-CONTRACT: cooperative re-gate after the (potentially slow) Chrome launch

        if (actions && Array.isArray(actions)) {
          for (const action of actions as Record<string, unknown>[]) {
            // 04.10 ABORT-CONTRACT: cooperative gate BETWEEN actions — an in-flight click/type cannot be cancelled
            // mid-op (puppeteer exposes no signal for those), so the earliest safe stop point is here; documented caveat.
            if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel mid-control — remaining actions were not executed. Re-run when convenient.');
            if (action.type === 'click') {
              await page.click(action.selector as string);
            } else if (action.type === 'type') {
              await page.type(action.selector as string, action.text as string);
            } else if (action.type === 'goto') {
              // Finding 1 (review 16.12): defense-in-depth — re-validate at the actual navigation point
              // (the pre-pass above already rejected bad URLs before execution started).
              const gotoUrl = action.url as string;
              if (typeof gotoUrl === 'string') {
                const gotoCheck = validateUrl(gotoUrl);
                if (!gotoCheck.valid) return { success: false, error: gotoCheck.error };
              }
              await page.goto(gotoUrl, sig ? { signal: sig } : undefined); // 04.10 ABORT-CONTRACT: GoToOptions accepts AbortSignal natively; no-signal call stays byte-identical
            } else if (action.type === 'evaluate') {
              await page.evaluate(action.script as string);
            }
          }
        }

        const resultData: Record<string, unknown> = { actionsExecuted: actions?.length || 0 };

        if (read_page || full_read) {
          // H1 FIX: Function expression instead of template literal — SDK serialization breaks 'return' strings
          // NOTE: evaluate() callback runs in Chromium DOM context where document exists
          const text = await page.evaluate(() => {
            // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-return
            return (document as any)?.body?.innerText || '';
          }) as unknown as string;
          resultData.pageText = full_read ? text : text.substring(0, 1000);
        }

        if (screenshotFullPath) {
          await page.screenshot({ path: screenshotFullPath });
          resultData.screenshotSaved = true;
        }

        return { success: true, data: resultData };
      } catch (error: unknown) {
        // 04.10 ABORT-CONTRACT: a host cancel surfaces as an abort Error from goto — report the aborted envelope, not a generic failure.
        if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel mid-control — remaining actions were not executed. Re-run when convenient.');
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Browser control failed: ${message}` };
      } finally {
        // Page stays alive for session reuse. Browser is managed by browser_session_close.
      }
    },
  }));

  // browser_session_close tool
  tools.push(tool({
    name: 'browser_session_close',
    description: 'Close the active persistent browser session.',
    parameters: {},
    implementation: async () => {
      try {
        await browserManager.dispose();
        return { success: true, data: { closed: true } };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Failed to close browser session: ${message}` };
      } finally {
        // Ensure cleanup even on failure
        await browserManager.dispose();
      }
    },
  }));

  // preview_html tool
  tools.push(tool({
    name: 'preview_html',
    description: "Render and preview HTML content in the system's default browser.",
    parameters: {
      html_content: z.string().describe('The HTML content to render'),
      file_name: z.string().optional().default('preview.html').describe('Optional filename (default: preview.html)'),
    },
    implementation: async ({ html_content, file_name }: PreviewHtmlParams, ctx?: ToolCallContextLike) => { // 04.10 ABORT-CONTRACT: host abort signal (2nd impl param per SDK contract)
      // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
      if (ctx?.signal?.aborted) console.log(`[preview_html] aborted-in 0ms (host signal already fired before preview start)`);

      // 04.10 ABORT-CONTRACT: host cancel already in effect → do not write a file or launch the system browser for it
      // (fire-and-forget GUI spawn — like run_in_terminal, only pre-launch gating is possible; a launched app cannot be killed retroactively).
      if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel before preview — no application was opened. Re-run when convenient.');

      try {
        const fileName = file_name || 'preview.html';
        // M3 FIX (review 16.12): fileName went straight into path.join(getWorkingDir(), fileName) —
        // '..\\..\\x.html' escaped the working directory and wrote an HTML file anywhere. Same house
        // convention as the other write tools: validatePath + absolute/containment check, resolved here.
        const filePath = resolveSafeWritePath(fileName);
        if (!filePath) return { success: false, error: PATH_REJECTION_ERROR };

        // ASYNC atomic write — crash-resilient
        await fsp.writeFile(filePath, html_content);

        // Open in default browser using ES import
        const openModule = await import('open');
        await openModule.default(filePath);

        return { success: true, data: { previewed: true, file: fileName } };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Failed to preview HTML: ${message}` };
      }
    },
  }));

  // open_file tool
  tools.push(tool({
    name: 'open_file',
    // FINDING 8 FIX (2026-12-16 review, LOW): description aligned with the new gate — only working-dir
    // files and http(s) URLs are accepted (was: any path/URL of the model's choosing).
    description: "Open a file inside the current working directory, or an http(s) URL, in the system's default application.",
    parameters: {
      target: z.string().describe('File path (relative to the working dir) or http(s) URL'),
    },
    implementation: async ({ target }: OpenFileParams, ctx?: ToolCallContextLike) => { // 04.10 ABORT-CONTRACT: host abort signal (2nd impl param per SDK contract)
      // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
      if (ctx?.signal?.aborted) console.log(`[open_file] aborted-in 0ms (host signal already fired before open start)`);

      // 04.10 ABORT-CONTRACT: host cancel already in effect → do not launch the system application (fire-and-forget GUI
      // spawn — like run_in_terminal, only pre-launch gating is possible; a launched app cannot be killed retroactively).
      if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel before open — no application was launched. Re-run when convenient.');

      // FINDING 8 FIX (2026-12-16 review, LOW): gate BEFORE the system `open` launch — URL-shaped targets
      // go through the shared SSRF guard (file:///data:/smb:// and internal hosts rejected), everything
      // else must resolve to a path INSIDE the working dir (house validatePath convention + containment).
      if (URL_SHAPE.test(target)) {
        const urlCheck = validateUrl(target);
        if (!urlCheck.valid) return { success: false, error: urlCheck.error };
      } else {
        const safeTarget = resolveSafeOpenPath(target);
        if (!safeTarget) return { success: false, error: PATH_REJECTION_ERROR };
        target = safeTarget; // hand the resolved in-wd path to `open` (never the raw model string)
      }

      try {
        const openModule = await import('open');
        await openModule.default(target);
        return { success: true, data: { opened: true } };
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Failed to open file: ${message}` };
      }
    },
  }));

  return tools;
}
