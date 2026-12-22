import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import type { PluginConfig } from '../config.js';
import { readBoundedText } from '../performanceUtils.js';
import { lookup as dnsLookup } from 'node:dns';
import { promisify } from 'node:util';

const dnsLookupAll = promisify(dnsLookup);

// OOM guard: hard character budget for HTTP response bodies, enforced DURING transfer.
// JSON payloads are parsed from the bounded text; non-JSON bodies fail loudly if oversized
// (consistent with fetch_web_content). 500k chars ≈ 75k words — sane API payload ceiling.
const MAX_HTTP_BODY_CHARS = 500_000;

// ==================== 04.10 ABORT-CONTRACT (house idiom) ====================
/** Structural slice of the SDK's ToolCallContext — same ctx contract as executionTools.ts / webResearchTools.ts. */
interface ToolCallContextLike { signal?: AbortSignal; }

// ==================== Typed Params Interfaces ====================

interface HttpRequestParams {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
}

interface HttpGetJsonParams {
  url: string;
  headers?: Record<string, string>;
}

interface HttpPostJsonParams {
  url: string;
  data: Record<string, unknown>;
  headers?: Record<string, string>;
}

// ==================== Security & Validation ====================

/** Normalize a hostname for blocklist matching: lowercase, strip surrounding brackets (IPv6 literals)
 *  and trailing dots — the blocklist regexes are string-based, so "localhost." or "[::1]" would
 *  otherwise slip past them (Finding 2 hardening, review 16.12). */
function normalizeHostname(raw: string): string {
  let h = raw.toLowerCase().trim();
  if (h.startsWith('[') && h.endsWith(']')) h = h.slice(1, -1);
  while (h.endsWith('.')) h = h.slice(0, -1);
  return h;
}

/** SSRF protection - validate URL is safe.
 *  EXPORTED: browserAutomationTools.ts reuses this guard for every page.goto / browser_open_page URL
 *  (Finding 1, review 16.12) — one blocklist, one behavior contract. */
export function validateUrl(url: string): { valid: boolean; error?: string } {
  try {
    const parsed = new URL(url);

    // Block internal/private IP addresses (SSRF protection)
    if (parsed.protocol === 'file:' || parsed.protocol === 'data:') {
      return { valid: false, error: `Protocol "${parsed.protocol}" is not allowed` };
    }

    // Allow http and https only
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { valid: false, error: `Only HTTP/HTTPS protocols are allowed` };
    }

    // Block private IP ranges (basic check) — hostname normalized first (trailing dots, [::1] brackets)
    const hostname = normalizeHostname(parsed.hostname);
    const blockedPatterns = [
      /^127\./,           // localhost
      /^10\./,            // 10.0.0.0/8
      /^172\.1[6-9]\./,   // 172.16.0.0/12
      /^172\.2[0-9]\./,   // 172.16.0.0/12
      /^172\.3[0-1]\./,   // 172.16.0.0/12
      /^192\.168\./,      // 192.168.0.0/16
      /^0\.0\.0\.0$/,     // 0.0.0.0
      /^localhost$/,      // localhost hostname (trailing-dot form normalized above)
      /^169\.254\./,      // 169.254.0.0/16 link-local — includes cloud metadata 169.254.169.254
      /^::1$/,            // IPv6 loopback (bracket form normalized above)
      /^fe80:/,           // IPv6 link-local
    ];

    if (blockedPatterns.some(pattern => pattern.test(hostname))) {
      return { valid: false, error: `Access to ${parsed.hostname} is blocked for security reasons` };
    }

    return { valid: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { valid: false, error: `Invalid URL: ${message}` };
  }
}

// ==================== SSRF redirect guard (Finding 2, review 16.12) ====================
/** fetch's default redirect:'follow' defeated validateUrl(): any public server can 302 to
 *  http://127.0.0.1:1234/... (LM Studio's own API) or internal endpoints and fetch follows it.
 *  We follow redirects MANUALLY with a hop limit, re-running the same validation (scheme + host
 *  blocklist) on every Location before continuing, and validate the final URL before the body is read. */
const MAX_REDIRECT_HOPS = 5;

function isPrivateOrLoopbackIp(ip: string): boolean {
  const h = ip.toLowerCase();
  return /^127\./.test(h) || /^10\./.test(h) || /^172\.(1[6-9]|2\d|3[0-1])\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h) || /^0\.0\.0\.0$/.test(h) || h === '::1' || h.startsWith('fe80:') || /^fc00:/.test(h) || /^fd/.test(h);
}

/** DNS-aware SSRF check: resolves hostnames and rejects any private/loopback result (DNS-rebinding guard). */
export async function validateUrlAsync(url: string): Promise<{ valid: boolean; error?: string }> {
  const sync = validateUrl(url);
  if (!sync.valid) return sync;
  try {
    const hostname = normalizeHostname(new URL(url).hostname);
    // IP literals are already covered by the sync blocklist.
    if (/^[\d.]+$/.test(hostname) || hostname.includes(':')) {
      return isPrivateOrLoopbackIp(hostname) ? { valid: false, error: `Access to ${hostname} is blocked for security reasons` } : { valid: true };
    }
    const addrs = await dnsLookupAll(hostname, { all: true });
    if (addrs.length === 0 || addrs.some((a) => isPrivateOrLoopbackIp(a.address))) {
      return { valid: false, error: `Host ${hostname} resolves to a private/loopback address` };
    }
    return { valid: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { valid: false, error: `Host resolution failed: ${message}` };
  }
}

async function fetchWithSsrfGuards(url: string, init: RequestInit): Promise<Response> {
  let currentUrl = url;
  let currentInit = init;
  const initial = await validateUrlAsync(currentUrl);
  if (!initial.valid) throw new Error(initial.error);
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const response = await fetch(currentUrl, { ...currentInit, redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) return response; // redirect without Location — hand back as-is (mirrors fetch's follow behavior)
      await response.body?.cancel().catch(() => { /* ignore body-cancel errors */ });
      const nextUrl = new URL(location, currentUrl).toString();
      const validation = await validateUrlAsync(nextUrl);
      if (!validation.valid) {
        throw new Error(`Redirect blocked: ${validation.error}`);
      }
      currentUrl = nextUrl;
      // 303 → GET without body (WHATWG fetch spec); other redirect statuses keep method/body.
      if (response.status === 303) {
        currentInit = { ...currentInit, method: 'GET', body: undefined };
      }
      continue;
    }
    // Validate the FINAL URL before the caller reads the body.
    const validation = await validateUrlAsync(currentUrl);
    if (!validation.valid) throw new Error(validation.error);
    return response;
  }
  throw new Error(`Too many redirects (limit ${MAX_REDIRECT_HOPS})`);
}

/** Helper for consistent error handling */
function handleError(error: unknown): { success: false; error: string } {
  const message = error instanceof Error ? error.message : String(error);
  return { success: false, error: `HTTP request failed: ${message}` };
}

// ==================== Tool Implementations ====================

/**
 * Generic HTTP client for making requests to any REST API.
 */
async function httpRequest({ method, url, headers = {}, body }: HttpRequestParams, hostSignal?: AbortSignal): Promise<unknown> { // 04.10 ABORT-CONTRACT: host signal (LM Studio ToolCallContext.signal)
  try {
    // Validate URL for SSRF protection
    const validation = validateUrl(url);
    if (!validation.valid) return { success: false, error: validation.error };

    // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
    if (hostSignal?.aborted) console.log(`[http_request] aborted-in 0ms (host signal already fired before request start)`);

    // Prepare request options
    const options: RequestInit = {
      method: method.toUpperCase(),
      headers: {
        'User-Agent': 'AI-Toolbox/1.0',
        ...headers,
      },
    };

    // Handle body for non-GET/HEAD requests
    if (body && !['GET', 'HEAD'].includes(method.toUpperCase())) {
      options.body = typeof body === 'string' ? body : JSON.stringify(body);
      
      // Set content-type header if not already set and body is object/string
      if (!headers['Content-Type'] && typeof body !== 'string') {
        (options.headers as Record<string, string>)['Content-Type'] = 'application/json';
      }
    }

    console.log(`[AI Toolbox] HTTP ${method.toUpperCase()} ${url}`);

    // Make the request with timeout — ONE authoritative controller (grepGuard idiom): host signal is forwarded INTO it.
    const controller = new AbortController();
    if (hostSignal) {
      if (hostSignal.aborted) {
        controller.abort();
      } else {
        hostSignal.addEventListener('abort', () => controller.abort(), { once: true }); // 04.10 ABORT-CONTRACT
      }
    }
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s timeout (unchanged)

    try {
      const response = await fetchWithSsrfGuards(url, { ...options, signal: controller.signal }); // Finding 2: manual redirect-follow with per-hop URL validation
      clearTimeout(timeoutId);

      // Parse response based on content type
      let responseData: unknown;
      const contentType = response.headers.get('content-type') || '';
      
      if (contentType.includes('application/json')) {
        // OOM guard: bounded read DURING transfer, then parse (was unbounded .json()/.text()).
        responseData = JSON.parse(await readBoundedText(response, MAX_HTTP_BODY_CHARS));
      } else {
        responseData = await readBoundedText(response, MAX_HTTP_BODY_CHARS);
      }

      return {
        success: true,
        data: {
          status: response.status,
          statusText: response.statusText,
          // H1 FIX: Use [...(response.headers as Iterable<[string, string]>)] instead of .entries() — DOM Headers types don't expose .entries() publicly
headers: Object.fromEntries([...(response.headers as Iterable<[string, string]>)]),
          body: responseData,
          url,
          method: method.toUpperCase(),
        },
      };
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (error) {
    // 04.10 ABORT-CONTRACT: a host cancel surfaces as fetch's AbortError — report the aborted envelope, not a generic
    // HTTP failure. The untouched 30 s timeout path still falls through to handleError() exactly as before.
    if (hostSignal?.aborted) return { success: false, aborted: true, error: 'Aborted by a host cancel — request cancelled before completion. Re-run when convenient.' };
    return handleError(error);
  }
}

/**
 * GET request returning parsed JSON.
 */
async function httpGetJson({ url, headers = {} }: HttpGetJsonParams, hostSignal?: AbortSignal): Promise<unknown> { // 04.10 ABORT-CONTRACT: host signal (LM Studio ToolCallContext.signal)
  try {
    // Validate URL for SSRF protection
    const validation = validateUrl(url);
    if (!validation.valid) return { success: false, error: validation.error };

    console.log(`[AI Toolbox] HTTP GET ${url}`);

    // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
    if (hostSignal?.aborted) console.log(`[http_get_json] aborted-in 0ms (host signal already fired before request start)`);

    // ONE authoritative controller (grepGuard idiom): host signal is forwarded INTO it; pre-aborted → fetch rejects immediately.
    const controller = new AbortController();
    if (hostSignal) {
      if (hostSignal.aborted) {
        controller.abort();
      } else {
        hostSignal.addEventListener('abort', () => controller.abort(), { once: true }); // 04.10 ABORT-CONTRACT
      }
    }
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s timeout (unchanged)

    try {
      const response = await fetchWithSsrfGuards(url, { // Finding 2: manual redirect-follow with per-hop URL validation
        method: 'GET',
        headers: {
          'User-Agent': 'AI-Toolbox/1.0',
          Accept: 'application/json',
          ...headers,
        },
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        return {
          success: false,
          error: `HTTP ${response.status}: ${response.statusText}`,
          data: { status: response.status, url },
        };
      }

      // OOM guard: bounded read DURING transfer (was unbounded .json() — full body buffered first).
      const data: unknown = JSON.parse(await readBoundedText(response, MAX_HTTP_BODY_CHARS));

      return {
        success: true,
        data: {
          status: response.status,
          // H1 FIX: Use [...(response.headers as Iterable<[string, string]>)] instead of .entries() — DOM Headers types don't expose .entries() publicly
headers: Object.fromEntries([...(response.headers as Iterable<[string, string]>)]),
          body: data,
          url,
        },
      };
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (error) {
    // 04.10 ABORT-CONTRACT: host cancel → aborted envelope, not generic HTTP failure (30 s timeout path unchanged below).
    if (hostSignal?.aborted) return { success: false, aborted: true, error: 'Aborted by a host cancel — request cancelled before completion. Re-run when convenient.' };
    return handleError(error);
  }
}

/**
 * POST request with JSON body.
 */
async function httpPostJson({ url, data, headers = {} }: HttpPostJsonParams, hostSignal?: AbortSignal): Promise<unknown> { // 04.10 ABORT-CONTRACT: host signal (LM Studio ToolCallContext.signal)
  try {
    // Validate URL for SSRF protection
    const validation = validateUrl(url);
    if (!validation.valid) return { success: false, error: validation.error };

    console.log(`[AI Toolbox] HTTP POST ${url}`);

    // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
    if (hostSignal?.aborted) console.log(`[http_post_json] aborted-in 0ms (host signal already fired before request start)`);

    // ONE authoritative controller (grepGuard idiom): host signal is forwarded INTO it; pre-aborted → fetch rejects immediately.
    const controller = new AbortController();
    if (hostSignal) {
      if (hostSignal.aborted) {
        controller.abort();
      } else {
        hostSignal.addEventListener('abort', () => controller.abort(), { once: true }); // 04.10 ABORT-CONTRACT
      }
    }
    const timeoutId = setTimeout(() => controller.abort(), 30000); // 30s timeout (unchanged)

    try {
      const response = await fetchWithSsrfGuards(url, { // Finding 2: manual redirect-follow with per-hop URL validation
        method: 'POST',
        headers: {
          'User-Agent': 'AI-Toolbox/1.0',
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...headers,
        },
        body: JSON.stringify(data),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      let responseData: unknown;
      const contentType = response.headers.get('content-type') || '';
      
      if (contentType.includes('application/json')) {
        // OOM guard: bounded read DURING transfer, then parse (was unbounded .json()/.text()).
        responseData = JSON.parse(await readBoundedText(response, MAX_HTTP_BODY_CHARS));
      } else {
        responseData = await readBoundedText(response, MAX_HTTP_BODY_CHARS);
      }

      return {
        success: true,
        data: {
          status: response.status,
          // H1 FIX: Use [...(response.headers as Iterable<[string, string]>)] instead of .entries() — DOM Headers types don't expose .entries() publicly
headers: Object.fromEntries([...(response.headers as Iterable<[string, string]>)]),
          body: responseData,
          url,
        },
      };
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (error) {
    // 04.10 ABORT-CONTRACT: host cancel → aborted envelope, not generic HTTP failure (30 s timeout path unchanged below).
    if (hostSignal?.aborted) return { success: false, aborted: true, error: 'Aborted by a host cancel — request cancelled before completion. Re-run when convenient.' };
    return handleError(error);
  }
}

// ==================== Tool Registration ====================

export function registerHttpClientTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  // http_request tool - Generic HTTP client
  tools.push(tool({
    name: 'http_request',
    description: 'Make generic HTTP requests to any REST API. Supports GET, POST, PUT, DELETE, PATCH and other methods.',
    parameters: {
      method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS']).describe('HTTP method'),
      url: z.string().url().describe('Request URL (must be http:// or https://)'),
      headers: z.record(z.string()).optional().describe('Custom headers as key-value pairs'),
      body: z.union([z.string(), z.record(z.unknown())]).optional().describe('Request body (string or JSON object)'),
    },
    implementation: async (params, ctx?: ToolCallContextLike) => httpRequest(params as HttpRequestParams, ctx?.signal), // 04.10 ABORT-CONTRACT: forward host abort signal (2nd impl param per SDK contract)
  }));

  // http_get_json tool - Convenience wrapper for GET requests
  tools.push(tool({
    name: 'http_get_json',
    description: 'Make a GET request and return parsed JSON response.',
    parameters: {
      url: z.string().url().describe('Request URL (must be http:// or https://)'),
      headers: z.record(z.string()).optional().describe('Custom headers as key-value pairs'),
    },
    implementation: async (params, ctx?: ToolCallContextLike) => httpGetJson(params as HttpGetJsonParams, ctx?.signal), // 04.10 ABORT-CONTRACT: forward host abort signal (2nd impl param per SDK contract)
  }));

  // http_post_json tool - Convenience wrapper for POST requests
  tools.push(tool({
    name: 'http_post_json',
    description: 'Make a POST request with JSON body and return parsed response.',
    parameters: {
      url: z.string().url().describe('Request URL (must be http:// or https://)'),
      data: z.record(z.unknown()).describe('JSON object to send as request body'),
      headers: z.record(z.string()).optional().describe('Custom headers as key-value pairs'),
    },
    implementation: async (params, ctx?: ToolCallContextLike) => httpPostJson(params as HttpPostJsonParams, ctx?.signal), // 04.10 ABORT-CONTRACT: forward host abort signal (2nd impl param per SDK contract)
  }));

  return tools;
}
