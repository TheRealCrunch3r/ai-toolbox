/**
 * Tests for Web Research Tools
 */

import { registerWebResearchTools } from '../src/tools/webResearchTools';
import { DEFAULT_CONFIG } from '../src/config';

// Mock duck-duck-scrape
jest.mock('duck-duck-scrape', () => ({
  search: jest.fn().mockResolvedValue({
    results: [
      { title: 'Result 1', url: 'https://result1.com', description: 'Body 1' },
      { title: 'Result 2', url: 'https://result2.com', description: 'Body 2' },
    ],
  }),
}));

// Mock html-to-text
jest.mock('html-to-text', () => ({
  htmlToText: jest.fn().mockReturnValue('Plain text content'),
}));

// --- Helpers to build mock Response objects compatible with readBoundedText (streaming reader) ---

function streamFromChunks(chunks: Uint8Array[], hooks?: { onRead?: () => void; onCancel?: () => void }) {
  let idx = 0;
  // Both reader-level and body-level cancellation count as "socket released".
  const fireCancel = async (): Promise<void> => { if (hooks?.onCancel) hooks.onCancel(); };
  return {
    getReader: () => ({
      read: async (): Promise<{ done: boolean; value?: Uint8Array }> => {
        if (hooks?.onRead) hooks.onRead();
        return idx < chunks.length ? { done: false, value: chunks[idx++] } : { done: true, value: undefined };
      },
      cancel: fireCancel,
    }),
    cancel: fireCancel,
  };
}

// Mock fetchWithRetry from performanceUtils. The resolved response must expose a streamable `body`
// because the OOM fix (readBoundedText) no longer calls response.text().
jest.mock('../src/performanceUtils', () => {
  const actual = jest.requireActual('../src/performanceUtils');
  return {
    ...actual,
    fetchWithRetry: jest.fn().mockResolvedValue({
      ok: true,
      headers: { get: () => null },
      // 24.08 fix: body must be streamable JSON text — wikipedia_search now parses via
      // readBoundedText + JSON.parse (last unbounded response.json() in this file was bounded).
      // The .json() alias is kept for compatibility; htmlToText stays mocked, so the
      // fetch_web_content tests are unaffected by what bytes the stream carries.
      body: streamFromChunks([new TextEncoder().encode(JSON.stringify({ query: { search: [{ title: 'Test', snippet: 'Test snippet' }] } }))]),
      json: () => Promise.resolve({ query: { search: [{ title: 'Test', snippet: 'Test snippet' }] } }),
    }),
  };
});

describe('Web Research Tools', () => {
  let consoleErrorSpy: jest.SpyInstance;
  let tools: ReturnType<typeof registerWebResearchTools>;

  beforeEach(() => {
    jest.clearAllMocks();
    // Test isolation (25.08 fix): clearAllMocks() does NOT reset implementations nor *Once queues, so stale
    // state queued by earlier tests could poison these shared mocks (proven: wikipedia_search passed alone
    // but failed in suite order). mockReset() + explicit re-apply of base values gives clean per-test state.
    const ddgMocked = require('duck-duck-scrape');
    (ddgMocked.search as jest.Mock).mockReset();
    (ddgMocked.search as jest.Mock).mockImplementation(async (query: string) => ({
      results: [
        { title: `${query} result 1`, url: 'https://result1.com', description: query },
        { title: `${query} result 2`, url: 'https://result2.com', description: query },
      ],
    }));
    const puMocked = require('../src/performanceUtils');
    (puMocked.fetchWithRetry as jest.Mock).mockReset();
    (puMocked.fetchWithRetry as jest.Mock).mockImplementation(async () => ({
      ok: true,
      headers: { get: () => null },
      body: streamFromChunks([new TextEncoder().encode(JSON.stringify({ query: { search: [{ title: 'Test', snippet: 'Test snippet' }] } }))]),
      json: () => Promise.resolve({ query: { search: [{ title: 'Test', snippet: 'Test snippet' }] } }),
    }));
    // Suppress search engine fallback warnings in tests (expected behavior)
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    tools = registerWebResearchTools(DEFAULT_CONFIG);
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
  });

  test('should register web research tools', () => {
    expect(tools).toBeDefined();
    expect(Array.isArray(tools)).toBe(true);
    expect(tools.length).toBeGreaterThan(0);
  });

  describe('web_search', () => {
    test('should search via DDG API', async () => {
      const tool = tools?.find(t => t.name === 'web_search');
      const result = await tool?.implementation({ query: 'test query' });
      expect((result as any).success).toBe(true);
    });

    test('should handle search error', async () => {
      const { search } = require('duck-duck-scrape');
      (search as jest.Mock).mockRejectedValueOnce(new Error('Network error'));
      const tool = tools?.find(t => t.name === 'web_search');
      const result = await tool?.implementation({ query: 'test' });
      // Should fall back to next engine, not fail completely
      expect(result).toBeDefined();
    });
  });

  describe('fetch_web_content', () => {
    test('should fetch and extract text', async () => {
      const tool = tools?.find(t => t.name === 'fetch_web_content');
      const result = await tool?.implementation({ url: 'https://example.com' });
      expect((result as any).success).toBe(true);
    });

    test('should handle fetch error', async () => {
      const { fetchWithRetry } = require('../src/performanceUtils');
      (fetchWithRetry as jest.Mock).mockRejectedValueOnce(new Error('Timeout'));
      const tool = tools?.find(t => t.name === 'fetch_web_content');
      const result = await tool?.implementation({ url: 'https://slow-site.com' });
      expect((result as any).success).toBe(false);
    });

    // OOM regression tests: oversized pages must be bounded DURING transfer. Partial content is
    // useful, so return it with an explicit truncation flag instead of failing with stale advice.
    describe('oversized page bounded-read behavior', () => {
      test('caps a declared oversized page without reading the full stream', async () => {
        const { fetchWithRetry } = require('../src/performanceUtils');
        const { htmlToText } = require('html-to-text');
        (htmlToText as jest.Mock).mockImplementationOnce((html: string) => html);
        let readCalls = 0;
        let cancelled = false;
        (fetchWithRetry as jest.Mock).mockResolvedValueOnce({
          ok: true,
          headers: { get: (n: string) => (n.toLowerCase() === 'content-length' ? String(500_000) : null) },
          body: streamFromChunks([new TextEncoder().encode('x'.repeat(60_000))], {
            onRead: () => { readCalls++; },
            onCancel: () => { cancelled = true; },
          }),
        });
        const tool = tools?.find(t => t.name === 'fetch_web_content');
        const result = await tool?.implementation({ url: 'https://example.com/huge' }) as any;
        expect(result.success).toBe(true);
        expect(result.data.truncated).toBe(true);
        expect(result.data.content).toBe('x'.repeat(5000));
        expect(result.error).toBeUndefined();
        expect(JSON.stringify(result)).not.toContain('searxng_search');
        expect(readCalls).toBe(1); // only the first chunk was needed
        expect(cancelled).toBe(true); // socket released at the cap
      });

      test('stops chunked stream at the 50K character budget and returns partial content', async () => {
        const { fetchWithRetry } = require('../src/performanceUtils');
        const { htmlToText } = require('html-to-text');
        (htmlToText as jest.Mock).mockImplementationOnce((html: string) => html);
        let readCalls = 0;
        let cancelled = false;
        // Three 30,000-char chunks, no Content-Length: budget must trip mid-stream (after chunk 2).
        (fetchWithRetry as jest.Mock).mockResolvedValueOnce({
          ok: true,
          headers: { get: () => null },
          body: streamFromChunks(
            [
              new TextEncoder().encode('a'.repeat(30_000)),
              new TextEncoder().encode('b'.repeat(30_000)),
              new TextEncoder().encode('c'.repeat(30_000)),
            ],
            { onRead: () => { readCalls++; }, onCancel: () => { cancelled = true; } },
          ),
        });
        const tool = tools?.find(t => t.name === 'fetch_web_content');
        const result = await tool?.implementation({ url: 'https://example.com/streamy' }) as any;
        expect(result.success).toBe(true);
        expect(result.data.truncated).toBe(true);
        expect(result.data.content).toBe('a'.repeat(5000));
        expect(result.error).toBeUndefined();
        expect(JSON.stringify(result)).not.toContain('searxng_search');
        expect(readCalls).toBe(2); // chunk 3 was never pulled — transfer stopped early
        expect(cancelled).toBe(true);
      });
    });
  });

  describe('wikipedia_search', () => {
    test('should search Wikipedia', async () => {
      const tool = tools?.find(t => t.name === 'wikipedia_search');
      const result = await tool?.implementation({ query: 'test topic' });
      expect((result as any).success).toBe(true);
    });

    test('should handle Wikipedia API error', async () => {
      const { fetchWithRetry } = require('../src/performanceUtils');
      (fetchWithRetry as jest.Mock).mockRejectedValueOnce(new Error('API error'));
      const tool = tools?.find(t => t.name === 'wikipedia_search');
      const result = await tool?.implementation({ query: 'test' });
      expect((result as any).success).toBe(false);
    });
  });

  // 08.09 regression (live probe, 08.09 datacenter IP): HTTP-200-but-empty SERP pages — bot-blocked /
  // JS-shell responses (observed on google.com: consent redirect param + zero parseable result elements)
  // were returned as success:true with count:0, which STOPPED the fallback chain at that dead engine and
  // never let later engines run. These tests simulate exactly that shape per engine position.
  describe('web_search zero-result fallback (blocked-engine regression)', () => {
    const htmlStream = (text: string) => ({
      getReader: () => {
        let sent = false;
        return {
          read: async (): Promise<{ done: boolean; value?: Uint8Array }> =>
            sent ? { done: true } : ((sent = true), { done: false, value: new TextEncoder().encode(text) }),
          cancel: async () => {},
        };
      },
    });

    // google-style shell page: 200 OK, JS-required marker, zero parseable <h3> result elements
    const shellHtml = '<html><body>This page requires JavaScript. ucbcb=1</body></html>';
    const emptyHtml = '<html><body></body></html>';
    // bing-style healthy page with real results (parse target of the exact regex in searchBing())
    const bingGoodHtml = [1, 2]
      .map((i) => `<li class="b_algo"><a href="https://ok.example/page${i}" rel="">Blocked engine probe ${i}</a></li>`)
      .join('');

    // Per-engine fetch sequence: ddg-fetch → empty (0), google → empty (0), bing → real results (2)
    const fetchSequence = [emptyHtml, emptyHtml, bingGoodHtml];
    let fetchCalls = 0;

    beforeEach(() => {
      fetchCalls = 0;
      // Force the chain past ddg-api (library mock must throw — simulates the live DDG anomaly block)
      const ddgMocked = require('duck-duck-scrape');
      (ddgMocked.search as jest.Mock).mockReset();
      (ddgMocked.search as jest.Mock).mockRejectedValue(new Error('anomaly'));
      const puMocked = require('../src/performanceUtils');
      (puMocked.fetchWithRetry as jest.Mock).mockImplementation(async (url: string) => {
        const html = fetchSequence[Math.min(fetchCalls++, fetchSequence.length - 1)];
        return { ok: true, url, headers: { get: () => null }, body: htmlStream(html) };
      });
    });

    test('empty SERP page from a mid-chain engine must not stop the fallback chain', async () => {
      const tool = tools?.find(t => t.name === 'web_search');
      expect(tool).toBeDefined(); // sanity guard — fail loudly if registration changed
      const result: any = await tool?.implementation({ query: 'blocked engine probe' });

      // Chain path: ddg-api throws → ddg-fetch 0 results (empty) → MUST CONTINUE → google 0 → bing real data
      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('bing');
      expect(result.data.count).toBe(2);
      expect(fetchCalls).toBe(4); // ddg-fetch, ddg-lite, google, bing — all four were reached
    });

    test('JavaScript interstitials are reported as blocked responses', async () => {
      const puMocked = require('../src/performanceUtils');
      (puMocked.fetchWithRetry as jest.Mock).mockImplementation(async (url: string) => ({
        ok: true, url, headers: { get: () => null }, body: htmlStream(shellHtml),
      }));

      const tool = tools?.find(t => t.name === 'web_search');
      const result: any = await tool?.implementation({ query: 'all engines blocked' });

      expect(result.success).toBe(false);
      expect(String(result.error)).toContain('All search engines failed');
      expect(String(result.error)).toContain('blocked/challenge page');
    });

    test('all engines empty reports blocked/empty wording, not "all failed"', async () => {
      const puMocked = require('../src/performanceUtils');
      (puMocked.fetchWithRetry as jest.Mock).mockImplementation(async (url: string) => ({
        ok: true, url, headers: { get: () => null }, body: htmlStream(emptyHtml),
      }));

      const tool = tools?.find(t => t.name === 'web_search');
      const result: any = await tool?.implementation({ query: 'all engines empty' });

      expect(result.success).toBe(false);
      // 08.09 wording change: distinguishes "responded but empty" (likely bot-blocked) from hard failures
      expect(String(result.error)).toContain('No search results found');
    });
  });

  describe('web search result and configuration regressions', () => {
    const htmlResponse = (html: string) => ({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body: streamFromChunks([new TextEncoder().encode(html)]),
    });

    const forceDdgaApiFailure = () => {
      const ddgMocked = require('duck-duck-scrape');
      (ddgMocked.search as jest.Mock).mockReset();
      (ddgMocked.search as jest.Mock).mockRejectedValue(new Error('anomaly'));
    };

    const mockPages = (pages: Record<string, string>) => {
      const fetchMock = require('../src/performanceUtils').fetchWithRetry as jest.Mock;
      fetchMock.mockImplementation(async (url: string) => {
        const page = Object.entries(pages).find(([marker]) => url.includes(marker))?.[1] ?? '<html></html>';
        return htmlResponse(page);
      });
    };

    test('unwraps DuckDuckGo redirects and parses nested titles and snippets', async () => {
      forceDdgaApiFailure();
      mockPages({
        'html.duckduckgo.com': '<div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Farticle">DDG redirect &amp; <span>Example</span></a><a class="result__snippet">A useful &amp; relevant snippet</a></div>',
      });
      const tool = tools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'ddg redirect' });

      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('ddg-fetch');
      expect(result.data.results[0]).toEqual({
        title: 'DDG redirect & Example',
        url: 'https://example.com/article',
        description: 'A useful & relevant snippet',
      });
    });

    test('turns Google redirect links into usable results', async () => {
      forceDdgaApiFailure();
      mockPages({
        'html.duckduckgo.com': '<html><body>JavaScript required</body></html>',
        'google.com': '<a href="/url?q=https%3A%2F%2Fexample.com%2Fgoogle&amp;sa=U"><h3>Google redirect &amp; <span>Result</span></h3></a>',
      });
      const tool = tools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'google redirect' });

      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('google');
      expect(result.data.results[0]).toMatchObject({
        title: 'Google redirect & Result',
        url: 'https://example.com/google',
      });
    });

    test('parses nested Bing titles and snippets instead of returning an empty page', async () => {
      forceDdgaApiFailure();
      mockPages({
        'bing.com': '<li class="b_algo"><h2><a href="https://example.com/bing"><span>Bing nested &amp; Result</span></a></h2><p class="b_lineclamp2">Bing snippet &amp; details</p></li>',
      });
      const tool = tools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'bing nested' });

      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('bing');
      expect(result.data.results[0]).toEqual({
        title: 'Bing nested & Result',
        url: 'https://example.com/bing',
        description: 'Bing snippet & details',
      });
    });

    test('rejects a Wikipedia language value that can change the request host', async () => {
      const fetchMock = require('../src/performanceUtils').fetchWithRetry as jest.Mock;
      const tool = tools.find(t => t.name === 'wikipedia_search');
      const result: any = await tool.implementation({ query: 'test', lang: 'x@127.0.0.1:8080/admin?' });

      expect(result.success).toBe(false);
      expect(String(result.error)).toContain('language');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    test('honors maxSearchResults', async () => {
      const configuredTools = registerWebResearchTools({ ...DEFAULT_CONFIG, maxSearchResults: 1 });
      const tool = configuredTools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'limit results' });

      expect(result.success).toBe(true);
      expect(result.data.count).toBe(1);
      expect(result.data.results).toHaveLength(1);
    });

    test('honors the configured primary search engine', async () => {
      const ddgMocked = require('duck-duck-scrape');
      mockPages({
        'bing.com': '<li class="b_algo"><h2><a href="https://example.com/bing">Primary engine result</a></h2></li>',
      });
      const configuredTools = registerWebResearchTools({ ...DEFAULT_CONFIG, searchFallbackChain: 'bing' });
      const tool = configuredTools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'primary engine' });

      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('bing');
      expect(ddgMocked.search).not.toHaveBeenCalled();
    });

    test('falls back when the primary engine returns irrelevant nonempty results', async () => {
      mockPages({
        'bing.com': '<li class="b_algo"><h2><a href="https://example.com/mount">Mount - Wikipedia</a></h2></li>',
      });
      const configuredTools = registerWebResearchTools({ ...DEFAULT_CONFIG, searchFallbackChain: 'bing' });
      const tool = configuredTools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'Mount Everest height meters' });

      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('ddg-api');
      expect(result.data.results[0].title).toContain('Mount Everest height meters');
    });

    test('returns an error instead of irrelevant results when no engine is relevant', async () => {
      forceDdgaApiFailure();
      mockPages({
        'html.duckduckgo.com': '<html></html>',
        'google.com': '<html></html>',
        'bing.com': '<li class="b_algo"><h2><a href="https://example.com/mount">Mount - Wikipedia</a></h2></li>',
      });
      const tool = tools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'Mount Everest height meters' });

      expect(result.success).toBe(false);
      expect(String(result.error)).toContain('No query-relevant search results found');
    });

    test('filters candidates before applying maxSearchResults', async () => {
      mockPages({
        'bing.com': '<li class="b_algo"><h2><a href="https://example.com/mount">Mount - Wikipedia</a></h2></li><li class="b_algo"><h2><a href="https://example.com/everest">Mount Everest height meters</a></h2><p class="b_lineclamp2">Height in meters</p></li>',
      });
      const configuredTools = registerWebResearchTools({
        ...DEFAULT_CONFIG,
        searchFallbackChain: 'bing',
        maxSearchResults: 1,
      });
      const tool = configuredTools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'Mount Everest height meters' });

      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('bing');
      expect(result.data.results).toHaveLength(1);
      expect(result.data.results[0].url).toBe('https://example.com/everest');
    });

    test('uses Google snippets when titles alone lack query terms', async () => {
      forceDdgaApiFailure();
      mockPages({
        'html.duckduckgo.com': '<html><body>JavaScript required</body></html>',
        'google.com': '<a href="/url?q=https%3A%2F%2Fexample.com%2Feverest"><h3>Everest</h3></a><div>Mount Everest height in meters</div>',
      });
      const tool = tools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'Mount Everest height meters' });

      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('google');
      expect(result.data.results[0].description).toBe('Mount Everest height in meters');
    });

    test('matches simple plural query terms during relevance filtering', async () => {
      const { search } = require('duck-duck-scrape');
      (search as jest.Mock).mockResolvedValueOnce({
        results: [
          { title: 'Everest', url: 'https://example.com/everest', description: 'Everest height' },
        ],
      });
      const tool = tools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'Everest heights' });

      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('ddg-api');
      expect(result.data.results[0].title).toBe('Everest');
    });

    test('does not bypass filtering when stop words leave one distinctive term', async () => {
      const { search } = require('duck-duck-scrape');
      (search as jest.Mock).mockResolvedValueOnce({
        results: [
          { title: 'Everest - Wikipedia', url: 'https://example.com/everest', description: 'Everest' },
          { title: 'Mount Everest', url: 'https://example.com/mount-everest', description: 'Mount Everest' },
        ],
      });
      const tool = tools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'Mount the' });

      expect(result.success).toBe(true);
      expect(result.data.results[0].title).toBe('Mount Everest');
    });

    test('cancels non-OK search response bodies before fallback', async () => {
      let cancelled = false;
      const fetchMock = require('../src/performanceUtils').fetchWithRetry as jest.Mock;
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: { get: () => null },
        body: streamFromChunks([new TextEncoder().encode('error')], {
          onCancel: () => { cancelled = true; },
        }),
      });
      const configuredTools = registerWebResearchTools({
        ...DEFAULT_CONFIG,
        searchFallbackChain: 'bing',
      });
      const tool = configuredTools.find(t => t.name === 'web_search');
      const result: any = await tool.implementation({ query: 'test query' });

      expect(cancelled).toBe(true);
      expect(result.success).toBe(true);
      expect(result.data.engine).toBe('ddg-api');
    });
    test('passes safe-search and bounded timeout options to DuckDuckGo API', async () => {
      const ddgMocked = require('duck-duck-scrape');
      const configuredTools = registerWebResearchTools({ ...DEFAULT_CONFIG, safesearch: '2' });
      const tool = configuredTools.find(t => t.name === 'web_search');
      await tool.implementation({ query: 'safe search' });

      expect(ddgMocked.search).toHaveBeenCalledWith(
        'safe search',
        expect.objectContaining({ safeSearch: 0 }),
        expect.objectContaining({
          response_timeout: expect.any(Number),
          read_timeout: expect.any(Number),
          open_timeout: expect.any(Number),
        }),
      );
    });
  });
});
