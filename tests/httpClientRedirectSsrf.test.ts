/**
 * SSRF redirect guard (Finding 2, review 16.12) for src/tools/httpClientTools.ts.
 *
 * PINNED BEHAVIOR:
 *  • fetch is ALWAYS called with redirect:'manual' — the plugin follows redirects itself, never fetch.
 *  • every Location is re-validated (http/https allowlist + private/loopback/link-local/metadata blocklist)
 *    before the next hop; a blocked target yields { success:false, error } and NO further fetch happens.
 *  • the final response URL is validated before the body is read.
 *  • redirect chains are capped (MAX_REDIRECT_HOPS = 5 → at most 6 fetches, then a loud error).
 *  • hostname normalization: trailing dots ("localhost.") and IPv6 [::1] are blocked, not slipped past.
 *
 * LAYERING: global.fetch is mocked per-test (house pattern, see httpClientAbortContract.test.ts) — no real
 * network. Response bodies use REAL `new Response()` so the production readBoundedText() path is exercised.
 */

// validateUrlAsync now resolves hostnames via dns.lookup (SSRF DNS-rebinding guard).
// Mock DNS so fake test hostnames resolve to a public IP without real network.
jest.mock('node:dns', () => ({
  lookup: (hostname: string, _opts: unknown, cb: (err: Error | null, result: unknown) => void) => {
    cb(null, [{ address: '93.184.216.34', family: 4 }]);
  },
}));

import { registerHttpClientTools } from '../src/tools/httpClientTools';
import type { PluginConfig } from '../src/config';

// ==================== Tool harness (same shape as tests/httpClientAbortContract.test.ts) ====================
interface HttpToolResult {
  success: boolean;
  aborted?: true;
  error?: string;
  data?: Record<string, unknown>;
}

const tools = registerHttpClientTools({} as unknown as PluginConfig);
function implOf(name: string): (a: Record<string, unknown>, c?: { signal?: AbortSignal }) => Promise<HttpToolResult> {
  const t = tools.find((x) => x.name === name);
  if (!t) throw new Error(`tool "${name}" not registered (regression: tool registry changed?)`);
  return t.implementation as unknown as (a: Record<string, unknown>, c?: { signal?: AbortSignal }) => Promise<HttpToolResult>;
}

const httpRequestImpl = implOf('http_request');
const httpGetJsonImpl = implOf('http_get_json');
const httpPostJsonImpl = implOf('http_post_json');

const realFetch = globalThis.fetch;

afterAll(() => {
  // Restore in case a test left the spy installed.
  (globalThis as Record<string, unknown>).fetch = realFetch;
});

// Quiet the tools' production logging under jest (house pattern).
beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
});

function redirectResponse(location: string, status = 302): Response {
  return new Response(null, { status, headers: { location } });
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}

describe('http client tools — SSRF redirect guard (Finding 2, review 16.12)', () => {
  test('fetch is never left on default redirect-follow: every call carries redirect:"manual"', async () => {
    const fetchSpy = jest.fn().mockResolvedValue(jsonResponse({ ok: true }));
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    await httpGetJsonImpl({ url: 'https://example.com/manual-redirect-check' });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
  });

  test('302 → http://127.0.0.1:1234 (LM Studio API) is blocked; no second fetch', async () => {
    const fetchSpy = jest
      .fn()
      .mockResolvedValueOnce(redirectResponse('http://127.0.0.1:1234/v1/models'));
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpGetJsonImpl({ url: 'https://public.example/start' });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Redirect blocked/);
    expect(fetchSpy).toHaveBeenCalledTimes(1); // the blocked hop is never fetched
  });

  test('302 → cloud metadata IP 169.254.169.254 is blocked', async () => {
    const fetchSpy = jest
      .fn()
      .mockResolvedValueOnce(redirectResponse('http://169.254.169.254/latest/meta-data/'));
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpRequestImpl({ method: 'GET', url: 'https://public.example/meta-hop' });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Redirect blocked/);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  test('initial URL at metadata IP is rejected BEFORE any fetch', async () => {
    const fetchSpy = jest.fn();
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpGetJsonImpl({ url: 'http://169.254.169.254/latest/meta-data/' });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/blocked/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('initial file:// URL is rejected BEFORE any fetch (http_request)', async () => {
    const fetchSpy = jest.fn();
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpRequestImpl({ method: 'GET', url: 'file:///C:/Windows/win.ini' });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/not allowed/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('allowed redirect chain is followed manually and the final body is returned', async () => {
    const fetchSpy = jest
      .fn()
      .mockResolvedValueOnce(redirectResponse('https://example.com/final', 301))
      .mockResolvedValueOnce(jsonResponse({ ok: true, hop: 'final' }));
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpGetJsonImpl({ url: 'https://public.example/redirect-start' });

    expect(res.success).toBe(true);
    if (res.data) expect(res.data.body).toEqual({ ok: true, hop: 'final' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1][0]).toBe('https://example.com/final'); // Location resolved against the current URL
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
    expect(fetchSpy.mock.calls[1][1]).toMatchObject({ redirect: 'manual' });
  });

  test('303 after POST downgrades to GET without body on the next hop', async () => {
    const fetchSpy = jest
      .fn()
      .mockResolvedValueOnce(redirectResponse('https://example.com/after-303', 303))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpPostJsonImpl({ url: 'https://public.example/post-303', data: { a: 1 } });

    expect(res.success).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[0][1]).toMatchObject({ method: 'POST' });
    expect(fetchSpy.mock.calls[1][1]).toMatchObject({ method: 'GET', body: undefined });
  });

  test('redirect loop hits the hop limit and errors loudly', async () => {
    const fetchSpy = jest.fn().mockResolvedValue(redirectResponse('https://example.com/loop'));
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpGetJsonImpl({ url: 'https://public.example/infinite' });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/Too many redirects/i);
    expect(fetchSpy).toHaveBeenCalledTimes(6); // initial + 5 hops (MAX_REDIRECT_HOPS = 5), then stop
  });

  test('hostname normalization: trailing-dot localhost is blocked', async () => {
    const fetchSpy = jest.fn();
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpGetJsonImpl({ url: 'http://localhost.:1234/v1/models' });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/blocked/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('hostname normalization: IPv6 loopback [::1] is blocked', async () => {
    const fetchSpy = jest.fn();
    (globalThis as Record<string, unknown>).fetch = fetchSpy;

    const res = await httpGetJsonImpl({ url: 'http://[::1]:1234/v1/models' });

    expect(res.success).toBe(false);
    expect(res.error).toMatch(/blocked/i);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});