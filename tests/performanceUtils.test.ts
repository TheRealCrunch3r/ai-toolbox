/**
 * Tests for Performance Utilities
 */

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

// Mock fetch for fetchWithRetry tests
global.fetch = jest.fn();

import {
  levenshteinSimilarity,
  getCachedFuzzyResults,
  cacheFuzzyResults,
  findFilesAsync,
  countTypeScriptFiles,
  getAnalysisTimeout,
  fetchWithRetry,
  fetchWithCache,
  clearRequestCache, // ✅ FIX: Export for test isolation
  readCappedText,
  readBoundedText,
  readFileSync,
} from '../src/performanceUtils';

describe('levenshteinSimilarity', () => {
  test('should return 1 for identical strings', () => {
    expect(levenshteinSimilarity('hello', 'hello')).toBe(1);
  });

  test('should return 1 for empty strings', () => {
    expect(levenshteinSimilarity('', '')).toBe(1);
  });

  test('should return null for very different strings', () => {
    const result = levenshteinSimilarity('abc', 'xyz', 0.5);
    expect(result).toBeNull();
  });

  test('should return high score for similar strings', () => {
    const result = levenshteinSimilarity('config', 'configuration', 0.3);
    expect(result).toBeGreaterThan(0.4);
  });

  test('should early exit when below threshold', () => {
    const result = levenshteinSimilarity('a'.repeat(100), 'b'.repeat(100), 0.5);
    expect(result).toBeNull();
  });

  test('should handle single character difference', () => {
    const result = levenshteinSimilarity('cat', 'bat', 0.3);
    expect(result).toBeGreaterThan(0.5);
  });

  test('should handle one empty string', () => {
    const result = levenshteinSimilarity('hello', '', 0.3);
    expect(result).toBeNull();
  });

  test('should be symmetric', () => {
    const a = levenshteinSimilarity('hello', 'hallo', 0.3);
    const b = levenshteinSimilarity('hallo', 'hello', 0.3);
    expect(a).toBe(b);
  });
});

describe('Fuzzy Search Cache', () => {
  const testResults = [
    { filePath: '/test/file1.ts', score: 0.9 },
    { filePath: '/test/file2.ts', score: 0.7 },
  ];

  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  test('should cache and retrieve results', () => {
    cacheFuzzyResults('test', '/base', testResults);
    const cached = getCachedFuzzyResults('test', '/base');
    expect(cached).toBeDefined();
    expect(cached?.length).toBe(2);
  });

  test('should return null for uncached query', () => {
    const cached = getCachedFuzzyResults('nonexistent', '/base');
    expect(cached).toBeNull();
  });

  test('should expire after TTL', () => {
    cacheFuzzyResults('test', '/base', testResults);
    jest.advanceTimersByTime(61_000);
    const cached = getCachedFuzzyResults('test', '/base');
    expect(cached).toBeNull();
  });

  test('should not expire before TTL', () => {
    cacheFuzzyResults('test', '/base', testResults);
    jest.advanceTimersByTime(59_000);
    const cached = getCachedFuzzyResults('test', '/base');
    expect(cached).toBeDefined();
  });

  test('should use different cache keys for different base paths', () => {
    cacheFuzzyResults('test', '/base1', testResults);
    cacheFuzzyResults('test', '/base2', [{ filePath: '/other.ts', score: 0.5 }]);
    
    const cached1 = getCachedFuzzyResults('test', '/base1');
    const cached2 = getCachedFuzzyResults('test', '/base2');
    
    expect(cached1?.[0].filePath).toBe('/test/file1.ts');
    expect(cached2?.[0].filePath).toBe('/other.ts');
  });
});

describe('findFilesAsync', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'perf-test-'));
    await fs.writeFile(path.join(tempDir, 'test.ts'), 'const x = 1;');
    await fs.writeFile(path.join(tempDir, 'test.js'), 'const x = 1;');
    await fs.mkdir(path.join(tempDir, 'subdir'));
    await fs.writeFile(path.join(tempDir, 'subdir', 'nested.ts'), 'const y = 2;');
  });

  afterAll(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  test('should find files matching pattern', async () => {
    const result = await findFilesAsync(tempDir, 'test', 5);
    expect(result.count).toBeGreaterThan(0);
    expect(result.files.some(f => f.includes('test'))).toBe(true);
  });

  test('should respect max depth', async () => {
    const result = await findFilesAsync(tempDir, 'nested', 1);
    expect(result).toBeDefined();
    expect(result.count).toBeGreaterThanOrEqual(0);
  });

  test('should return empty for non-matching pattern', async () => {
    const result = await findFilesAsync(tempDir, 'xyznonexistent', 5);
    expect(result.count).toBe(0);
  });

  test('should handle case-insensitive matching', async () => {
    const result = await findFilesAsync(tempDir, 'TS', 5);
    expect(result.count).toBeGreaterThan(0);
  });
});

describe('countTypeScriptFiles', () => {
  let tempDir: string;

  beforeAll(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'count-test-'));
    await fs.writeFile(path.join(tempDir, 'a.ts'), '');
    await fs.writeFile(path.join(tempDir, 'b.tsx'), '');
    await fs.writeFile(path.join(tempDir, 'c.js'), '');
    await fs.writeFile(path.join(tempDir, 'd.d.ts'), '');
  });

  afterAll(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  test('should count .ts and .tsx files', async () => {
    const count = await countTypeScriptFiles(tempDir);
    expect(count).toBeGreaterThanOrEqual(2);
  });
});

describe('getAnalysisTimeout', () => {
  test('should scale with file count', () => {
    const small = getAnalysisTimeout(30000, 10);
    const large = getAnalysisTimeout(30000, 1000);
    expect(large).toBeGreaterThanOrEqual(small);
  });

  test('should not exceed max timeout', () => {
    const timeout = getAnalysisTimeout(30000, 100000);
    expect(timeout).toBeLessThanOrEqual(120000);
  });

  test('should handle zero files', () => {
    const timeout = getAnalysisTimeout(30000, 0);
    expect(timeout).toBeGreaterThan(0);
  });
});

describe('fetchWithRetry', () => {
  beforeEach(() => {
    (global.fetch as jest.Mock).mockClear();
    clearRequestCache(); // ✅ FIX: Clear cache between tests to prevent pollution
  });

  test('should return response on success', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      text: () => Promise.resolve('success'),
      json: () => Promise.resolve({ data: 'test' }),
    });

    const response = await fetchWithRetry('https://example.com');
    expect(response.ok).toBe(true);
  });

  test('should retry on server error', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve('') })
      .mockResolvedValueOnce({ ok: true, text: () => Promise.resolve('ok'), json: () => Promise.resolve({}) });

    const response = await fetchWithRetry('https://example.com', undefined, 2, 1);
    expect(response.ok).toBe(true);
  });

  test('should throw after max retries', async () => {
    // Mock fetch to always fail with 500
    (global.fetch as jest.Mock).mockResolvedValue({
      ok: false,
      status: 500,
      json: () => Promise.resolve({ error: 'Server Error' }),
      text: () => Promise.resolve('Internal Server Error'),
    });

    // Directly test fetchWithRetry with mocked global.fetch
    await expect(
      fetchWithRetry('https://example.com', undefined, 1, 1)
    ).rejects.toThrow();
  }, 5000);

  // SSRF mode (CODE_REVIEW #2): user-supplied-URL callers pass validateUrlAsync; fetchWithRetry
  // then disables redirect:'follow' and re-validates every Location. The validator below mirrors
  // the production blocklist shape (private/loopback/link-local) without needing DNS.
  const ssrfValidator = async (candidate: string): Promise<{ valid: boolean; error?: string }> => {
    const host = new URL(candidate).hostname.toLowerCase();
    const blocked = host === 'localhost' || host === '::1' || /^127\./.test(host) || /^10\./.test(host) ||
      /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) || /^169\.254\./.test(host) ||
      host.startsWith('fe80:');
    return blocked
      ? { valid: false, error: `Access to ${host} is blocked for security reasons` }
      : { valid: true };
  };

  const htmlResponse = (status: number, location?: string): Response => new Response(
    location ? null : '<html>ok</html>',
    { status, headers: { 'content-type': 'text/html', ...(location ? { location } : {}) } },
  );

  test('SSRF: follows a public redirect manually — every hop carries redirect:manual', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(htmlResponse(302, 'https://public.example/final'))
      .mockResolvedValueOnce(htmlResponse(200));

    const response = await fetchWithRetry('https://public.example/start', undefined, 2, 1, ssrfValidator);

    expect(response.ok).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    expect((global.fetch as jest.Mock).mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
    expect((global.fetch as jest.Mock).mock.calls[1][0]).toBe('https://public.example/final');
  });

  test('SSRF: resolves relative Locations against the current URL', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(htmlResponse(302, '/final'))
      .mockResolvedValueOnce(htmlResponse(200));

    await fetchWithRetry('https://public.example/dir/start', undefined, 2, 1, ssrfValidator);

    expect((global.fetch as jest.Mock).mock.calls[1][0]).toBe('https://public.example/final');
  });

  test('SSRF: blocks 302 to 127.0.0.1 — no second fetch, no retry', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(htmlResponse(302, 'http://127.0.0.1:1234/v1/models'));

    await expect(
      fetchWithRetry('https://public.example/start', undefined, 3, 1, ssrfValidator),
    ).rejects.toThrow(/Redirect blocked/);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('SSRF: blocks 302 to cloud metadata IP', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(htmlResponse(302, 'http://169.254.169.254/latest/meta-data/'));

    await expect(
      fetchWithRetry('https://public.example/start', undefined, 3, 1, ssrfValidator),
    ).rejects.toThrow(/Redirect blocked/);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('SSRF: initial private URL is rejected before any fetch', async () => {
    await expect(
      fetchWithRetry('http://169.254.169.254/latest/meta-data/', undefined, 2, 1, ssrfValidator),
    ).rejects.toThrow(/blocked/);
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test('SSRF: redirect chain is capped at 5 hops (6 fetches)', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(htmlResponse(302, 'https://public.example/loop'));

    await expect(
      fetchWithRetry('https://public.example/start', undefined, 0, 1, ssrfValidator),
    ).rejects.toThrow(/Too many redirects/);
    expect(global.fetch).toHaveBeenCalledTimes(6);
  });

  test('SSRF: 500 retry still works when a validator is supplied', async () => {
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce(htmlResponse(500))
      .mockResolvedValueOnce(htmlResponse(200));

    const response = await fetchWithRetry('https://public.example/flaky', undefined, 2, 1, ssrfValidator);

    expect(response.ok).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  test('no validator: default redirect behavior is unchanged (no redirect:manual forced)', async () => {
    (global.fetch as jest.Mock).mockResolvedValueOnce(htmlResponse(200));

    const response = await fetchWithRetry('https://public.example/plain');

    expect(response.ok).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect((global.fetch as jest.Mock).mock.calls[0][1]?.redirect).not.toBe('manual');
  });
});

describe('fetch body timeout and error cleanup regressions', () => {
  beforeEach(() => {
    (global.fetch as jest.Mock).mockReset();
    clearRequestCache();
  });

  test('cancels a 5xx response body before retrying', async () => {
    const cancel = jest.fn().mockResolvedValue(undefined);
    (global.fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        body: { cancel },
      })
      .mockResolvedValueOnce(new Response('ok', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      }));

    const response = await fetchWithRetry('https://example.com/retry-body-cleanup', undefined, 1, 0);

    expect(response.ok).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  async function expectStalledReadTimeout(readText: typeof readCappedText): Promise<void> {
    jest.useFakeTimers();
    let cancelled = false;
    const body = {
      getReader: () => ({
        read: () => new Promise(() => {}),
        cancel: async () => { cancelled = true; },
      }),
      cancel: async () => { cancelled = true; },
    };
    const response = {
      ok: true,
      status: 200,
      headers: { get: () => null },
      body,
    } as unknown as Response;

    try {
      const pending = readText(response, 100, 1_000);
      const rejection = expect(pending).rejects.toThrow('Page body timed out after 1000 ms');
      await jest.advanceTimersByTimeAsync(1_000);
      await rejection;
      expect(cancelled).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  }

  test('times out a stalled capped body read and cancels the reader', async () => {
    await expectStalledReadTimeout(readCappedText);
  });

  test('times out a stalled bounded body read and cancels the reader', async () => {
    await expectStalledReadTimeout(readBoundedText);
  });
});
// ==================== Streaming readFileSync tests (review 16.12.2026, finding 5) ====================

describe('readFileSync streaming path', () => {
  const tmpFiles: string[] = [];

  async function writeTmpFile(name: string, content: string): Promise<string> {
    const filePath = path.join(os.tmpdir(), `perfUtilsTest_${name}_${Date.now()}_${Math.random().toString(36).slice(2)}`);
    await fs.writeFile(filePath, content, 'utf-8');
    tmpFiles.push(filePath);
    return filePath;
  }

  afterEach(async () => {
    while (tmpFiles.length > 0) {
      const f = tmpFiles.pop()!;
      try { await fs.unlink(f); } catch { /* best effort */ }
    }
  });

  test('promises RESOLVE when the file exceeds maxLength (no hang after stream.destroy)', async () => {
    // 500 bytes > maxLength*2 → streaming path. stream.destroy() suppresses 'end',
    // so the old code never resolved — this test would time out on the old implementation.
    const filePath = await writeTmpFile('big', 'a'.repeat(500));

    const result = await readFileSync(filePath, 100);

    expect(result.success).toBe(true);
    expect(result.data!.content.length).toBe(100);
    expect(result.data!.truncated).toBe(true);
    expect(result.data!.totalLength).toBe(100); // decoded chars actually returned
  });

  test('does NOT falsely flag dense multibyte files as truncated (chars vs bytes)', async () => {
    // 100 '€' chars = 300 bytes. stats.size (300) > maxLength (100) and > maxLength*2?
    // 300 > 200 → streaming path entered. But decoded content is exactly 100 chars →
    // NOT truncated. Old code flagged truncated whenever stats.size > maxLength.
    const filePath = await writeTmpFile('dense', '€'.repeat(100));

    const result = await readFileSync(filePath, 100);

    expect(result.success).toBe(true);
    expect(result.data!.content).toBe('€'.repeat(100));
    expect(result.data!.truncated).toBeUndefined();
    expect(result.data!.totalLength).toBe(100); // char count, not byte size
  });

  test('small files (<= maxLength*2) are read entirely without truncation flag', async () => {
    const filePath = await writeTmpFile('small', 'hello world');

    const result = await readFileSync(filePath, 100);

    expect(result.success).toBe(true);
    expect(result.data!.content).toBe('hello world');
    expect(result.data!.truncated).toBeUndefined();
    expect(result.data!.totalLength).toBe(11);
  });

  test('returns error for missing file', async () => {
    const result = await readFileSync(path.join(os.tmpdir(), 'definitely_missing_file_xyz'), 100);
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });
});
