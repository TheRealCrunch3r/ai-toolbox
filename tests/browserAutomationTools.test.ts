/**
 * Tests for Browser Automation Tools
 */

import * as path from 'path';
import * as fs from 'fs';
import { registerBrowserTools, cleanupBrowserSession, browserManager, setPuppeteerModuleForTesting, resetPuppeteerCache } from '../src/tools/browserAutomationTools';
import { DEFAULT_CONFIG } from '../src/config';
import { getWorkingDir } from '../src/workingDir';
import type * as Puppeteer from 'puppeteer'; // type-only — erased at runtime, no dynamic-import hazard

// Mock puppeteer
// NOTE (16.12): this factory only intercepts STATIC/test-side requires of 'puppeteer'. The module's
// dynamic `await import('puppeteer')` resolves the REAL package under this ts-jest/NodeNext setup
// (verified empirically during the Finding 1 work) — hermetic tests therefore inject a fake page
// into the browserManager singleton (see makeFakePage/injectPage below) so Chrome is never launched.
jest.mock('puppeteer', () => {
  const mockPage = {
    goto: jest.fn().mockResolvedValue(undefined),
    evaluate: jest.fn().mockResolvedValue('page content'),
    click: jest.fn().mockResolvedValue(undefined),
    type: jest.fn().mockResolvedValue(undefined),
    waitForSelector: jest.fn().mockResolvedValue(undefined),
    screenshot: jest.fn().mockResolvedValue(Buffer.from('screenshot')),
    url: jest.fn().mockResolvedValue('https://example.com'),
    close: jest.fn().mockResolvedValue(undefined),
    isClosed: jest.fn().mockReturnValue(false),
  };

  const mockBrowser = {
    newPage: jest.fn().mockResolvedValue(mockPage),
    close: jest.fn().mockResolvedValue(undefined),
    connected: jest.fn().mockReturnValue(true),
  };

  const mockPuppeteer = {
    launch: jest.fn().mockResolvedValue(mockBrowser),
    default: {
      launch: jest.fn().mockResolvedValue(mockBrowser),
    },
  };

  return mockPuppeteer;
});

// Mock 'open' module
jest.mock('open', () => ({
  default: jest.fn().mockResolvedValue(undefined),
}));

// ==================== Hermetic fake page (injected into the browserManager singleton) ====================
interface FakePage {
  goto: jest.Mock;
  click: jest.Mock;
  type: jest.Mock;
  evaluate: jest.Mock;
  url: jest.Mock;
  waitForSelector: jest.Mock;
  screenshot: jest.Mock;
}

function makeFakePage(): FakePage {
  return {
    goto: jest.fn().mockResolvedValue(undefined),
    click: jest.fn().mockResolvedValue(undefined),
    type: jest.fn().mockResolvedValue(undefined),
    evaluate: jest.fn().mockResolvedValue('page content'),
    url: jest.fn().mockResolvedValue('about:blank'), // differs from any requested URL → goto() actually navigates
    waitForSelector: jest.fn().mockResolvedValue(undefined),
    screenshot: jest.fn().mockResolvedValue(Buffer.from('screenshot')),
  };
}

let fakePage: FakePage;

describe('Browser Automation Tools', () => {
  let tools: ReturnType<typeof registerBrowserTools>;

  beforeEach(() => {
    jest.clearAllMocks();
    // Inject the fake page BEFORE any implementation runs: BrowserSessionManager.getPage()
    // short-circuits on a valid currentPage, so getBrowser()/getPuppeteer() are never reached.
    fakePage = makeFakePage();
    (browserManager as unknown as { currentPage: unknown }).currentPage = fakePage;
    tools = registerBrowserTools(DEFAULT_CONFIG);
  });

  afterAll(async () => {
    // Clear the 5-minute inactivity cleanup timer set by BrowserSessionManager.dispose()
    await cleanupBrowserSession();
  });

  test('should register browser tools', () => {
    expect(tools).toBeDefined();
    expect(Array.isArray(tools)).toBe(true);
    expect(tools.length).toBeGreaterThan(0);
  });

  describe('browser_open_page', () => {
    test('should open page and return content', async () => {
      const tool = tools?.find(t => t.name === 'browser_open_page');
      expect(tool).toBeDefined();
      const result = await tool?.implementation({ url: 'https://example.com' });
      expect(result).toBeDefined();
      // Tool should return something (success or error depending on mock)
      expect(result).not.toBeNull();
    });
  });

  // Finding 1 (review 16.12): z.string().url() accepts any scheme — file:// gave a repeatable local-file
  // read via pageText (up to 2000 chars), and internal hosts (LM Studio API on 127.0.0.1:1234, cloud
  // metadata 169.254.169.254) were reachable via browser_open_page and browser_session_control goto.
  describe('SSRF URL guard (Finding 1, review 16.12)', () => {
    test('browser_open_page rejects file:// URLs', async () => {
      const tool = tools?.find(t => t.name === 'browser_open_page');
      const result = await tool?.implementation({ url: 'file:///C:/Windows/win.ini' });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/not allowed/i);
      expect(fakePage.goto).not.toHaveBeenCalled(); // guard fires BEFORE getPage()/goto
    });

    test('browser_open_page rejects LM Studio API host (http://127.0.0.1:1234)', async () => {
      const tool = tools?.find(t => t.name === 'browser_open_page');
      const result = await tool?.implementation({ url: 'http://127.0.0.1:1234/v1/models' });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/blocked/i);
      expect(fakePage.goto).not.toHaveBeenCalled();
    });

    test('browser_open_page rejects trailing-dot localhost (blocklist normalization gap)', async () => {
      const tool = tools?.find(t => t.name === 'browser_open_page');
      const result = await tool?.implementation({ url: 'http://localhost.:1234/v1/models' });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/blocked/i);
      expect(fakePage.goto).not.toHaveBeenCalled();
    });

    test('browser_session_control rejects goto to cloud-metadata IP', async () => {
      const tool = tools?.find(t => t.name === 'browser_session_control');
      const result = await tool?.implementation({
        actions: [{ type: 'goto', url: 'http://169.254.169.254/latest/meta-data/' }],
      });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/blocked/i);
      expect(fakePage.goto).not.toHaveBeenCalled();
    });

    test('browser_session_control pre-pass rejects bad goto URL BEFORE earlier actions execute', async () => {
      const tool = tools?.find(t => t.name === 'browser_session_control');
      const result = await tool?.implementation({
        actions: [
          { type: 'click', selector: '#button' },
          { type: 'goto', url: 'file:///C:/secret.txt' },
        ],
      });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/not allowed/i);
      expect(fakePage.click).not.toHaveBeenCalled();
      expect(fakePage.goto).not.toHaveBeenCalled();
    });

    test('browser_session_control still allows public http(s) goto', async () => {
      const tool = tools?.find(t => t.name === 'browser_session_control');
      const result = await tool?.implementation({ actions: [{ type: 'goto', url: 'https://example.com/next' }] });
      expect(result).toMatchObject({ success: true });
      expect(fakePage.goto).toHaveBeenCalledWith('https://example.com/next', undefined);
    });
  });

  describe('browser_session_close', () => {
    test('should close browser session', async () => {
      const tool = tools?.find(t => t.name === 'browser_session_close');
      expect(tool).toBeDefined();
      const result = await tool?.implementation({});
      expect(result).toBeDefined();
      expect(result).not.toBeNull();
    });
  });

  // ==================== M1 (review 16.12): concurrent getBrowser() launch race ====================
  // jest.mock('puppeteer') does NOT intercept the dynamic import (see header note) — the launch-race suite
  // injects a fake puppeteer lib via setPuppeteerModuleForTesting and drives the singleton's getBrowser() directly.
  describe('getBrowser launch race (M1, review 16.12)', () => {
    const mgr = browserManager as unknown as {
      currentPage: unknown;
      browserInstance: unknown;
      getBrowser(): Promise<unknown>;
    };

    afterEach(() => {
      setPuppeteerModuleForTesting(null);
      resetPuppeteerCache();
      mgr.browserInstance = null;
      mgr.currentPage = null;
    });

    test('two concurrent getBrowser() calls share ONE launch (no leaked Chrome)', async () => {
      const fakeBrowser = {
        connected: true,
        close: jest.fn().mockResolvedValue(undefined),
        newPage: jest.fn().mockResolvedValue(undefined),
      };
      const launch = jest.fn(async () => {
        await new Promise(resolve => setTimeout(resolve, 20)); // widen the race window: both callers must overlap
        return fakeBrowser as unknown as Puppeteer.Browser;
      });
      setPuppeteerModuleForTesting({ launch } as unknown as typeof Puppeteer);
      mgr.browserInstance = null;
      mgr.currentPage = null;

      const [a, b] = await Promise.all([mgr.getBrowser(), mgr.getBrowser()]);
      expect(launch).toHaveBeenCalledTimes(1); // pre-fix: 2 launches, first browser overwritten without close
      expect(a).toBe(fakeBrowser);
      expect(b).toBe(fakeBrowser);
      expect(a).toBe(b);
    });

    test('failed launch clears the shared promise so the next call can retry', async () => {
      const launch = jest.fn(async () => {
        throw new Error('launch exploded');
      });
      setPuppeteerModuleForTesting({ launch } as unknown as typeof Puppeteer);
      mgr.browserInstance = null;
      mgr.currentPage = null;

      await expect(mgr.getBrowser()).rejects.toThrow('launch exploded');
      expect(launch).toHaveBeenCalledTimes(2); // MAX_RETRIES attempts inside the ONE shared promise

      // The failed promise must not be cached — a later caller gets a fresh launch attempt.
      const okBrowser = { connected: true, close: jest.fn().mockResolvedValue(undefined) };
      launch.mockImplementation(async () => okBrowser as unknown as Puppeteer.Browser);
      const result = await mgr.getBrowser();
      expect(result).toBe(okBrowser);
    });
  });

  // ==================== M2 (review 16.12): screenshot_path arbitrary file write ====================
  describe('screenshot_path validation (M2, review 16.12)', () => {
    test('browser_open_page rejects .. traversal screenshot_path BEFORE launching/navigating', async () => {
      const tool = tools?.find(t => t.name === 'browser_open_page');
      const result = await tool?.implementation({ url: 'https://example.com', screenshot_path: '..\\..\\evil.png' });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/traversal/i);
      expect(fakePage.screenshot).not.toHaveBeenCalled();
      expect(fakePage.goto).not.toHaveBeenCalled(); // pre-gate: nothing runs for a rejected path
    });

    test('browser_open_page rejects absolute screenshot_path', async () => {
      const tool = tools?.find(t => t.name === 'browser_open_page');
      const result = await tool?.implementation({ url: 'https://example.com', screenshot_path: 'C:\\Windows\\Temp\\evil.png' });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/traversal/i);
      expect(fakePage.screenshot).not.toHaveBeenCalled();
    });

    test('browser_session_control rejects .. traversal screenshot_path', async () => {
      const tool = tools?.find(t => t.name === 'browser_session_control');
      const result = await tool?.implementation({ screenshot_path: '../../evil.png' });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/traversal/i);
      expect(fakePage.screenshot).not.toHaveBeenCalled();
    });

    test('browser_open_page resolves a safe relative screenshot_path inside the working dir', async () => {
      const tool = tools?.find(t => t.name === 'browser_open_page');
      const result = await tool?.implementation({ url: 'https://example.com', screenshot_path: 'shots/page.png' });
      expect(result).toMatchObject({ success: true });
      expect(fakePage.screenshot).toHaveBeenCalledWith(
        expect.objectContaining({ path: path.resolve(getWorkingDir(), 'shots/page.png') })
      );
    });
  });

  // ==================== M3 (review 16.12): preview_html file_name traversal ====================
  describe('preview_html file_name validation (M3, review 16.12)', () => {
    test('rejects .. traversal file_name (no file written, no browser opened)', async () => {
      const tool = tools?.find(t => t.name === 'preview_html');
      const escaped = path.resolve(getWorkingDir(), '..', '..', 'evil.html');
      const result = await tool?.implementation({ html_content: '<p>hi</p>', file_name: '..\\..\\evil.html' });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/traversal/i);
      expect(fs.existsSync(escaped)).toBe(false); // the escaped target must not have been created
    });

    test('rejects absolute file_name', async () => {
      const tool = tools?.find(t => t.name === 'preview_html');
      const result = await tool?.implementation({ html_content: '<p>hi</p>', file_name: 'C:\\Windows\\Temp\\evil.html' });
      expect(result).toMatchObject({ success: false });
      expect((result as { error?: string }).error).toMatch(/traversal/i);
    });
  });
});