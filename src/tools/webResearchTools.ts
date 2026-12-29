import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import { search as ddgSearch } from 'duck-duck-scrape';
import { htmlToText } from 'html-to-text';
import type { PluginConfig } from '../config.js';
import { fetchWithRetry, readBoundedText, readCappedText, WEB_FETCH_TIMEOUT_MS } from '../performanceUtils.js';
import { validateUrl, validateUrlAsync } from './httpClientTools.js';

// 04.10 ABORT-CONTRACT: duck-duck-scrape 2.2.7's RUNTIME search() takes a third `needleOptions` argument (verified in the
// installed lib/search/search.js — it is forwarded to BOTH the VQD token request and the main needle() call), but its
// bundled .d.ts declares only two parameters, so tsc rejects the three-arg call (TS2554). Runtime behavior is unchanged
// by this alias — same function, same arguments. Re-check if duck-duck-scrape is bumped: drop the alias when its types catch up.
type DDGSearchCompat = (
  query: string,
  options?: Record<string, unknown>,
  needleOptions?: {
    signal?: AbortSignal;
    headers?: Record<string, string>;
    open_timeout?: number;
    response_timeout?: number;
    read_timeout?: number;
  },
) => Promise<{ results: Array<Record<string, unknown>> }>;
const ddgSearchWithSignal = ddgSearch as unknown as DDGSearchCompat;

// OOM guard: search-engine result pages are parsed via regex — a hard cap during transfer bounds the
// worst-case allocation. Partial pages still yield their top results (soft cap by design).
const MAX_SEARCH_HTML_CHARS = 300_000; // ~45k words — ample for 10 results on DDG/Google/Bing HTML

// 04.10 ABORT-CONTRACT: VERBATIM mirror of duck-duck-scrape 2.2.7's internal COMMON_HEADERS
// (node_modules/duck-duck-scrape/lib/util.js). dds search() passes needleOptions straight to the VQD token request —
// `getVQD()` does NOT merge its own header defaults — so an options object that carries a signal but no headers makes
// the VQD hop go out with Node's default User-Agent, i.e. LESS bot-resistant than the no-signal baseline (which dds
// sends with these browser headers). Re-supplied only on the hostSignal branch: without a host signal we still pass
// undefined and dds's own defaults apply — byte-identical happy path. If duck-duck-scrape is bumped, re-diff this against
// its util.js COMMON_HEADERS.
const DDG_COMMON_HEADERS: Record<string, string> = {
  'sec-ch-ua': '"Not=A?Brand";v="8", "Chromium";v="129"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'document',
  'sec-fetch-mode': 'navigate',
  'sec-fetch-site': 'none',
  'sec-fetch-user': '?1',
  'sec-gpc': '1',
  'upgrade-insecure-requests': '1',
  'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
};

// ==================== 04.10 ABORT-CONTRACT (house idiom) ====================
/** Structural slice of the SDK's ToolCallContext — same ctx contract as executionTools.ts / ripgrep in fileSystemTools.ts. */
interface ToolCallContextLike { signal?: AbortSignal; }

/** House abort envelope for fetch-based tools: mirrors httpClientTools' aborted reporting (no partial payload
 *  exists for web research — the flag presence is the contract). */
function abortedEnvelope(hint: string): { success: boolean; aborted: true; error: string } {
  return { success: false as const, aborted: true, error: hint };
}

// ==================== Search Engine Implementations ====================

interface SearchResultItem {
  title: string;
  url: string;
  description: string;
}

// Rotating browser UA pool for direct-HTML engines. DDG's bot protection challenges
// plain Chrome/Firefox fingerprints from flagged IPs; the Safari/Edge UAs below were
// verified to pass the html and lite endpoints where Chrome/Firefox get 202-challenged.
// ddg-api keeps DDG_COMMON_HEADERS (verbatim duck-duck-scrape mirror) - the api
// endpoint stays challenged regardless of UA, so rotation adds nothing there.
const SEARCH_USER_AGENT_POOL: readonly string[] = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  // Probed 29.12.2026: each entry returns 200 (no challenge) on both html and lite endpoints.
  // Re-probe 29.12.2026 00:56: Edge/120 (Win+Mac), OPR/107, Vivaldi/6.5 and SunOS/HP-UX
  // returned 202 challenges and were removed; MSIE legacy fingerprints stay experimental.
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
  'Mozilla/4.0 (compatible; MSIE 5.01; Windows NT 5.0)',
  'Mozilla/5.0 (BlackBerry; U; BlackBerry 9860; en) AppleWebKit/534.11+ (KHTML, like Gecko) Version/7.1.0.346 Mobile Safari/534.11+',
  'Mozilla/5.0 (SymbianOS/9.4; U; Series60/5.0 NokiaN97-1/20.0.019; Profile/MIDP-2.1 Configuration/CLDC-1.1) AppleWebKit/525 (KHTML, like Gecko) BrowserNG/7.1.18124',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPad; CPU OS 17_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPad; CPU OS 16_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.3 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Safari/605.1.15',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (iPad; CPU OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
  'Mozilla/4.0 (compatible; MSIE 5.5; Windows NT 5.0)',
];
function pickSearchUserAgent(): string {
  // Math.random() is in [0,1), so the index is always within the non-empty pool.
  return SEARCH_USER_AGENT_POOL[Math.floor(Math.random() * SEARCH_USER_AGENT_POOL.length)];
}
const HTML_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#183': '·',
};

/** Decode the small entity set used by search result pages without adding a DOM dependency. */
function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole: string, key: string) => {
    if (key[0] === '#') {
      const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code < 0x110000) {
        try { return String.fromCodePoint(code); } catch { return whole; }
      }
      return whole;
    }
    return HTML_ENTITIES[key.toLowerCase()] ?? whole;
  });
}

function plainText(value: string): string {
  return decodeHtmlEntities(value.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
}

/** Only return absolute HTTP(S) URLs; private/loopback destinations are not useful search results. */
function normalizeHttpUrl(value: string, base?: string): string | null {
  try {
    const url = new URL(decodeHtmlEntities(value).trim(), base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return validateUrl(url.href).valid ? url.href : null;
  } catch {
    return null;
  }
}

/** Unwrap a search engine's own redirect only when the link is actually on that engine's host. */
function unwrapSearchUrl(href: string, base: string, redirectParams: string[], internalHost: RegExp): string | null {
  try {
    const url = new URL(decodeHtmlEntities(href).trim(), base);
    if (internalHost.test(url.hostname)) {
      for (const param of redirectParams) {
        const target = url.searchParams.get(param);
        if (target) return normalizeHttpUrl(target, base);
      }
      return null; // internal navigation, ads, and "more results" links are not results
    }
    return normalizeHttpUrl(url.href);
  } catch {
    return null;
  }
}

function duckDuckGoTarget(href: string): string | null {
  return unwrapSearchUrl(href, 'https://html.duckduckgo.com/', ['uddg'], /(^|\.)duckduckgo\.com$/i);
}

function googleTarget(href: string): string | null {
  return unwrapSearchUrl(href, 'https://www.google.com/', ['q', 'url'], /(^|\.)google\.com$/i);
}

/** Bing's /ck/a links carry the real URL as base64url in the `u=a1...` parameter. */
function bingTarget(href: string): string | null {
  try {
    const url = new URL(decodeHtmlEntities(href).trim(), 'https://www.bing.com/');
    if (/(^|\.)bing\.com$/i.test(url.hostname)) {
      const encoded = url.searchParams.get('u');
      if (!encoded?.startsWith('a1')) return null;
      const target = Buffer.from(encoded.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      return normalizeHttpUrl(target);
    }
    return normalizeHttpUrl(url.href);
  } catch {
    return null;
  }
}

function dedupeResults(results: SearchResultItem[]): SearchResultItem[] {
  const seen = new Set<string>();
  return results.filter(result => {
    if (!result.title || !result.url || seen.has(result.url)) return false;
    seen.add(result.url);
    return true;
  });
}

const SEARCH_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'how', 'in', 'is', 'it',
  'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'were', 'what', 'when', 'where',
  'which', 'who', 'why', 'with',
]);

function searchTokens(value: string): string[] {
  return value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/**
 * Reject results without enough distinctive query-term overlap. Multi-word queries need at least
 * two matches, scaling to 50% of distinctive terms for longer queries; if stop words leave one
 * term, require that one instead of disabling filtering.
 * Stop-word-only queries have no relevance signal and are left unchanged.
 */
function normalizeSearchToken(token: string): string {
  // Treat simple English plurals as equivalent (heights/height, meters/meter).
  return token.length > 3 && token.endsWith('s') && !token.endsWith('ss') ? token.slice(0, -1) : token;
}

function filterRelevantResults(query: string, results: SearchResultItem[]): SearchResultItem[] {
  const queryTerms = [...new Set(
    searchTokens(query)
      .filter(term => term.length > 1 && !SEARCH_STOP_WORDS.has(term))
      .map(normalizeSearchToken),
  )];
  if (queryTerms.length === 0) return results;
  // Scale the overlap bar with query length: a flat 2-of-N let long natural-language
  // queries pass on two off-topic tokens (engine matched one noun, rest discarded).
  // <=4 distinctive terms behave exactly as before (require 2); 5+ terms scale to 50%.
  const requiredMatches = queryTerms.length === 1 ? 1 : Math.max(2, Math.ceil(queryTerms.length / 2));

  return results.filter(result => {
    const resultTokens = new Set(
      searchTokens(`${result.title} ${result.description} ${result.url}`).map(normalizeSearchToken),
    );
    const matchedTerms = queryTerms.filter(term => resultTokens.has(term)).length;
    return matchedTerms >= requiredMatches;
  });
}

function resultLimit(config: PluginConfig): number {
  const requested = Number.isFinite(config.maxSearchResults) ? Math.floor(config.maxSearchResults) : 10;
  return Math.max(1, Math.min(50, requested));
}

function ddgSafeSearch(value: PluginConfig['safesearch']): number {
  return value === '0' ? -2 : value === '2' ? 0 : -1;
}

const WIKIPEDIA_LANG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/i;
function normalizeWikipediaLanguage(lang?: string): string {
  const language = (lang || 'en').trim().toLowerCase();
  if (language.length > 32 || !WIKIPEDIA_LANG_PATTERN.test(language)) {
    throw new Error('Invalid Wikipedia language code');
  }
  return language;
}

/** Strata-style tolerant DDG HTML parser: result link + title are required, snippet is optional. */
function parseDdGHtmlResults(html: string): SearchResultItem[] {
  const results: SearchResultItem[] = [];
  const links = [...html.matchAll(/<a\b[^>]*class=["'][^"']*\bresult__a\b[^"']*["'][^>]*>/gi)];
  for (let i = 0; i < links.length; i++) {
    const open = links[i];
    const openIndex = open.index ?? 0;
    const start = openIndex + open[0].length;
    const next = links[i + 1]?.index ?? html.length;
    const chunk = html.slice(start, next);
    const close = chunk.indexOf('</a>');
    if (close < 0) continue;
    const href = /\bhref=["']([^"']*)["']/i.exec(open[0])?.[1];
    const url = href ? duckDuckGoTarget(href) : null;
    const title = plainText(chunk.slice(0, close));
    if (!url || !title) continue;
    const blockStart = Math.max(
      html.lastIndexOf('<div class="result', openIndex),
      html.lastIndexOf("<div class='result'", openIndex),
    );
    if (blockStart >= 0) {
      const blockEnd = html.indexOf('>', blockStart);
      if (blockEnd >= 0 && /result--ad|result__ad/.test(html.slice(blockStart, blockEnd + 1))) continue;
    }
    const snippetMatch = /<(?:a|td|div)\b[^>]*class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|td|div)>/i.exec(chunk);
    results.push({ title, url, description: snippetMatch ? plainText(snippetMatch[1]) : '' });
  }
  return dedupeResults(results);
}

/** Google result anchors contain the h3; /url?q=... links must be unwrapped before returning. */
function parseGoogleResults(html: string): SearchResultItem[] {
  const results: SearchResultItem[] = [];
  const anchors = [...html.matchAll(/<a\b[^>]*href=["'][^"']*["'][^>]*>[\s\S]*?<\/a>/gi)];
  for (const [index, anchor] of anchors.entries()) {
    const heading = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(anchor[0]);
    if (!heading) continue;
    const href = /\bhref=["']([^"']*)["']/i.exec(anchor[0])?.[1];
    const url = href ? googleTarget(href) : null;
    const title = plainText(heading[1]);
    if (url && title) {
      const anchorEnd = (anchor.index ?? 0) + anchor[0].length;
      const nextAnchorIndex = anchors[index + 1]?.index ?? html.length;
      const following = html.slice(anchorEnd, Math.min(nextAnchorIndex, anchorEnd + 5_000));
      const snippetMatch = /<(?:div|span)\b[^>]*>([\s\S]*?)<\/(?:div|span)>/i.exec(following);
      const description = snippetMatch ? plainText(snippetMatch[1]) : '';
      results.push({ title, url, description });
    }
  }
  return dedupeResults(results);
}

/** Strata-style Bing parser, including nested titles and line-clamped snippets. */
function parseBingResults(html: string): SearchResultItem[] {
  const results: SearchResultItem[] = [];
  const blocks = html.split(/<li\b[^>]*\bclass=["'][^"']*\bb_algo\b[^"']*["'][^>]*>/i).slice(1);
  for (const block of blocks) {
    const end = block.search(/<li\b[^>]*\bclass=["'][^"']*\bb_(?:algo|ans|ad|pag)\b/i);
    const body = end > 0 ? block.slice(0, end) : block;
    const anchor = /<h2\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(body)
      ?? /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(body);
    if (!anchor) continue;
    const href = /\bhref=["']([^"']*)["']/i.exec(anchor[1])?.[1];
    const url = href ? bingTarget(href) : null;
    const title = plainText(anchor[2]);
    if (!url || !title) continue;
    const snippetMatch = /<p\b[^>]*class=["'][^"']*\bb_lineclamp\d*\b[^"']*["'][^>]*>([\s\S]*?)<\/p>/i.exec(body)
      ?? /<div\b[^>]*class=["'][^"']*\bb_caption\b[^"']*["'][^>]*>[\s\S]*?<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(body);
    results.push({ title, url, description: snippetMatch ? plainText(snippetMatch[1]) : '' });
  }
  return dedupeResults(results);
}

function searchPageLooksBlocked(status: number | undefined, html: string): boolean {
  if (status === 202 || status === 403 || status === 418 || status === 429) return true;
  const sample = html.slice(0, 60_000);
  if (/class=["'][^"']*\b(?:result__a|b_algo)\b/.test(sample) || /<h3\b/i.test(sample)) return false;
  return /anomaly-modal|anomaly\.js|unusual traffic|are you a (?:robot|human)|captcha|challenge-form|verify you are|requires javascript|javascript required|ucbcb|consent\.google\.com|before you continue|einwilligung|einwilligen/i.test(sample);
}

/** DuckDuckGo API with safe-search, result validation, and bounded needle timeouts. */
async function searchDDGApi(query: string, hostSignal: AbortSignal | undefined, config: PluginConfig): Promise<SearchResultItem[]> {
  const needleOptions = {
    headers: DDG_COMMON_HEADERS,
    open_timeout: WEB_FETCH_TIMEOUT_MS,
    response_timeout: WEB_FETCH_TIMEOUT_MS,
    read_timeout: WEB_FETCH_TIMEOUT_MS,
    ...(hostSignal ? { signal: hostSignal } : {}),
  };
  const results = await ddgSearchWithSignal(
    query,
    { region: 'wt-wt', safeSearch: ddgSafeSearch(config.safesearch) },
    needleOptions,
  );
  const parsed: SearchResultItem[] = [];
  for (const result of results.results) {
    const title = typeof result.title === 'string' ? plainText(result.title) : '';
    const url = typeof result.url === 'string' ? normalizeHttpUrl(result.url) : null;
    const description = typeof result.description === 'string' ? plainText(result.description) : '';
    if (title && url) parsed.push({ title, url, description });
  }
  return dedupeResults(parsed);
}

/** DuckDuckGo HTML Fetch (fallback when API fails) */
async function searchDDGFetch(query: string, hostSignal: AbortSignal | undefined, config: PluginConfig): Promise<SearchResultItem[]> {
  const guard = mergeHostSignal(hostSignal);
  try {
    const response = await fetchWithRetry(
      `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kp=${ddgSafeSearch(config.safesearch)}`,
      { headers: { 'User-Agent': pickSearchUserAgent() }, ...(guard ? { signal: guard.signal } : {}) },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`DuckDuckGo Fetch failed: ${response.status}`);
    }
    const html = await readCappedText(response, MAX_SEARCH_HTML_CHARS);
    if (searchPageLooksBlocked(response.status, html)) throw new Error('DuckDuckGo Fetch returned a blocked/challenge page');
    return parseDdGHtmlResults(html);
  } finally {
    guard?.cleanup();
  }
}

/** Parse DuckDuckGo Lite results: direct links (no uddg redirect wrapper), snippet = text following each result link. */
function parseDDGLiteResults(html: string): SearchResultItem[] {
  const parsed: SearchResultItem[] = [];
  const linkRe = /<a\s+rel="nofollow"\s+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  let linkEnd = 0;
  let pending: { title: string; url: string } | null = null;
  while ((match = linkRe.exec(html)) !== null) {
    if (pending) {
      // Snippet = text between the previous result link and this one (bounded, tag-stripped).
      const gap = plainText(html.slice(linkEnd, match.index)).slice(0, 300);
      parsed.push({ title: pending.title, url: pending.url, description: gap });
      pending = null; // consume - a filtered internal link must not re-push the previous result
    }
    const url = normalizeHttpUrl(match[1]);
    const title = plainText(match[2]);
    if (title && url && !/duckduckgo\.com/i.test(url)) pending = { title, url };
    linkEnd = linkRe.lastIndex;
  }
  return dedupeResults(parsed);
}

/** DuckDuckGo Lite (lite.duckduckgo.com - lighter serving path, less bot protection than html.duckduckgo.com) */
async function searchDDGLite(query: string, hostSignal: AbortSignal | undefined, config: PluginConfig): Promise<SearchResultItem[]> {
  const guard = mergeHostSignal(hostSignal);
  try {
    const response = await fetchWithRetry(
      // kp= mirrors the html endpoint safe-search param; lite param name unverified live - harmless no-op if ignored.
      `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}&kp=${ddgSafeSearch(config.safesearch)}`,
      { headers: { 'User-Agent': pickSearchUserAgent() }, ...(guard ? { signal: guard.signal } : {}) },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`DuckDuckGo Lite failed: ${response.status}`);
    }
    const html = await readCappedText(response, MAX_SEARCH_HTML_CHARS);
    if (searchPageLooksBlocked(response.status, html)) throw new Error('DuckDuckGo Lite returned a blocked/challenge page');
    return parseDDGLiteResults(html);
  } finally {
    guard?.cleanup();
  }
}

/** Google Search via HTML Fetch */
async function searchGoogle(query: string, hostSignal: AbortSignal | undefined, config: PluginConfig): Promise<SearchResultItem[]> {
  const guard = mergeHostSignal(hostSignal);
  const safe = config.safesearch === '0' ? 'off' : config.safesearch === '2' ? 'strict' : 'active';
  try {
    const response = await fetchWithRetry(
      `https://www.google.com/search?q=${encodeURIComponent(query)}&num=${Math.max(resultLimit(config), 10)}&safe=${safe}`,
      { headers: { 'User-Agent': pickSearchUserAgent() }, ...(guard ? { signal: guard.signal } : {}) },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Google search failed: ${response.status}`);
    }
    const html = await readCappedText(response, MAX_SEARCH_HTML_CHARS);
    if (searchPageLooksBlocked(response.status, html)) throw new Error('Google search returned a blocked/challenge page');
    return parseGoogleResults(html);
  } finally {
    guard?.cleanup();
  }
}

/** Bing Search via HTML Fetch */
async function searchBing(query: string, hostSignal: AbortSignal | undefined, config: PluginConfig): Promise<SearchResultItem[]> {
  const guard = mergeHostSignal(hostSignal);
  const safe = config.safesearch === '0' ? 'off' : config.safesearch === '2' ? 'direct' : 'moderate';
  try {
    const response = await fetchWithRetry(
      `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=${Math.max(resultLimit(config), 10)}&adult=${safe}`,
      { headers: { 'User-Agent': pickSearchUserAgent() }, ...(guard ? { signal: guard.signal } : {}) },
    );
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`Bing search failed: ${response.status}`);
    }
    const html = await readCappedText(response, MAX_SEARCH_HTML_CHARS);
    if (searchPageLooksBlocked(response.status, html)) throw new Error('Bing search returned a blocked/challenge page');
    return parseBingResults(html);
  } finally {
    guard?.cleanup();
  }
}

/** All available Search Engine Functions */
type SearchEngineFn = (query: string, hostSignal: AbortSignal | undefined, config: PluginConfig) => Promise<SearchResultItem[]>;
const SEARCH_ENGINES: Record<string, SearchEngineFn> = {
  'ddg-api': searchDDGApi,
  'ddg-fetch': searchDDGFetch,
  'ddg-lite': searchDDGLite,
  'google': searchGoogle,
  'bing': searchBing,
};

/** Default order; the configured primary engine is moved to the front by the fallback chain. */
const FALLBACK_ORDER: readonly string[] = ['ddg-api', 'ddg-fetch', 'ddg-lite', 'google', 'bing'];

// ==================== 04.10 ABORT-CONTRACT (house idiom, continued) ====================
/** One authoritative AbortController per fetch call, with cleanup on every completion path. */
interface HostSignalGuard { signal: AbortSignal; cleanup: () => void; }
function mergeHostSignal(hostSignal?: AbortSignal): HostSignalGuard | null {
  if (!hostSignal) return null;
  const controller = new AbortController();
  const onHostAbort = () => controller.abort();
  if (hostSignal.aborted) {
    controller.abort(); // pre-abort: the 'abort' event does NOT re-fire for late listeners
  } else {
    hostSignal.addEventListener('abort', onHostAbort, { once: true });
  }
  const timeoutId = setTimeout(() => controller.abort(), WEB_FETCH_TIMEOUT_MS);
  if (typeof timeoutId.unref === 'function') timeoutId.unref();
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timeoutId);
    hostSignal.removeEventListener('abort', onHostAbort);
  };
  controller.signal.addEventListener('abort', cleanup, { once: true });
  return { signal: controller.signal, cleanup };
}

// ==================== Fallback Chain Logic ====================

/** Web search with automatic fallback, honoring the configured primary engine and result limit. */
async function searchWithFallbackChain(
  query: string,
  config: PluginConfig,
  hostSignal?: AbortSignal // 04.10 ABORT-CONTRACT: LM Studio ToolCallContext.signal (user cancel / host timeout)
): Promise<{ success: boolean; data?: { query: string; results: SearchResultItem[]; count: number; engine: string }; error?: string; aborted?: true }> {
  if (hostSignal?.aborted) console.log(`[web_search] aborted-in 0ms (host signal already fired before search start)`);

  const primary = FALLBACK_ORDER.includes(config.searchFallbackChain) ? config.searchFallbackChain : 'ddg-api';
  const chain = [primary, ...FALLBACK_ORDER.filter(engine => engine !== primary)];
  const maxResults = resultLimit(config);
  let emptyCount = 0;
  let irrelevantCount = 0;
  const failures: string[] = [];

  for (const engine of chain) {
    if (hostSignal?.aborted) return abortedEnvelope('Aborted by a host cancel — search stopped before completion. Re-run when convenient.');
    try {
      const searchFn = SEARCH_ENGINES[engine];
      if (!searchFn) {
        console.error(`Search engine "${engine}" not found, skipping`);
        continue;
      }

      const parsedResults = await searchFn(query, hostSignal, config);
      const relevantResults = filterRelevantResults(query, parsedResults);
      const results = relevantResults.slice(0, maxResults);
      if (relevantResults.length === 0) {
        if (parsedResults.length > 0) {
          irrelevantCount++;
          console.log(`Search engine "${engine}" returned only irrelevant results for "${query}", trying next`);
        } else {
          emptyCount++;
          console.log(`Search engine "${engine}" returned 0 results (likely blocked/JS-shell page), trying next`);
        }
        continue;
      }
      if (relevantResults.length < parsedResults.length) {
        console.log(`Search engine "${engine}" filtered ${parsedResults.length - relevantResults.length} irrelevant result(s)`);
      }
      if (results.length < 2) console.log(`Low search results for "${query}": ${results.length} results from ${engine}`);

      return { success: true, data: { query, results, count: results.length, engine } };
    } catch (error) {
      if (hostSignal?.aborted) return abortedEnvelope('Aborted by a host cancel mid-search — request was cancelled before completion. Re-run when convenient.');
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${engine}: ${message}`);
      console.error(`Search engine "${engine}" failed: ${message}`);
    }
  }

  const tried = chain.join(' → ');
  let error: string;
  if (irrelevantCount > 0) {
    error = `No query-relevant search results found — ${irrelevantCount} engine(s) returned only irrelevant results. Tried: ${tried}${failures.length ? ` (${failures.join('; ')})` : ''}`;
  } else if (emptyCount > 0 && failures.length > 0) {
    error = `No search results found — ${failures.length} engine(s) errored and ${emptyCount} returned no parseable results (possibly bot-blocked). Tried: ${tried}`;
  } else if (emptyCount > 0) {
    error = `No search results found — engines responded but returned no parseable results (possibly bot-blocked). Tried: ${tried}`;
  } else {
    error = `All search engines failed. Tried: ${tried}${failures.length ? ` (${failures.join('; ')})` : ''}`;
  }
  return { success: false, error };
}

// ==================== Typed Params Interfaces ====================

interface WebSearchParams { query: string; }
interface WikipediaSearchParams { query: string; lang?: string; }
interface FetchWebContentParams { url: string; }
// NOTE (v1.9.x dup-removal): the former local rag_web_content tool and its RagWebContentParams
// interface were removed here; it is now registered exclusively by vectorRagTools.ts ('vectorRAG' toggle)
// to avoid a duplicate entry in LM Studio's tool list.

export function registerWebResearchTools(config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  // web_search tool — uses primary engine from Config + automatic fallback
  tools.push(tool({
    name: 'web_search',
    description: 'Search the web using a configurable search engine with automatic fallback to other engines if the primary one fails.',
    parameters: {
      query: z.string().describe('The search query'),
    },
    implementation: async ({ query }: WebSearchParams, ctx?: ToolCallContextLike) => { // C5 FIX: typed params; 04.10 ABORT-CONTRACT: host abort signal (2nd impl param per SDK contract)
      return await searchWithFallbackChain(query, config, ctx?.signal); // 04.10 ABORT-CONTRACT
    },
  }));

  // wikipedia_search tool
  tools.push(tool({
    name: 'wikipedia_search',
    description: 'Search Wikipedia for a given query and return page summaries.',
    parameters: {
      query: z.string().describe('The search query'),
      lang: z.string().optional().default('en').describe('Language code (default: en)'),
    },
    implementation: async ({ query, lang }: WikipediaSearchParams, ctx?: ToolCallContextLike) => { // C5 FIX: typed params; 04.10 ABORT-CONTRACT: host abort signal (2nd impl param per SDK contract)
      // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
      if (ctx?.signal?.aborted) console.log(`[wikipedia_search] aborted-in 0ms (host signal already fired before search start)`);
      try {
        // 04.10 ABORT-CONTRACT: host cancel already in effect → do not even issue the request.
        if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel — Wikipedia search was never started. Re-run when convenient.');

        const language = normalizeWikipediaLanguage(lang);
        const host = `${language}.wikipedia.org`;
        const apiUrl = `https://${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&origin=*`;
        const urlCheck = validateUrl(apiUrl);
        if (!urlCheck.valid) throw new Error(urlCheck.error ?? 'Wikipedia URL blocked for security reasons');

        const guard = mergeHostSignal(ctx?.signal);
        try {
          const response = await fetchWithRetry(apiUrl, guard ? { signal: guard.signal } : undefined);
          if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            throw new Error(`Wikipedia API error: ${response.status}`);
          }

          // Bounded read DURING transfer + parse; never materialize an unbounded hostile response.
          const data = JSON.parse(await readBoundedText(response, 200_000)) as Record<string, unknown>;
          const queryData = data.query as Record<string, unknown> | undefined;
          const searchResults = (queryData?.search as Array<Record<string, unknown>>) || [];
          const pages = searchResults.map((item: Record<string, unknown>) => {
            const title = typeof item.title === 'string' ? item.title : '';
            const snippet = typeof item.snippet === 'string' ? item.snippet.replace(/<[^>]*>/g, '') : '';
            return {
              title,
              snippet,
              url: `https://${host}/wiki/${encodeURIComponent(title)}`,
            };
          });

          return { success: true, data: { query, language, results: pages, count: pages.length } };
        } finally {
          guard?.cleanup();
        }
      } catch (error) {
        // 04.10 ABORT-CONTRACT: host cancel → aborted envelope, not generic search failure (timeout/network errors unchanged below).
        if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel — Wikipedia request was cancelled before completion. Re-run when convenient.');
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Wikipedia search failed: ${message}` };
      }
    },
  }));

  // fetch_web_content tool
  tools.push(tool({
    name: 'fetch_web_content',
    description: 'Fetch the clean, text-based content of a webpage URL.',
    parameters: {
      url: z.string().url().describe('The URL to fetch'),
    },
    implementation: async ({ url }: FetchWebContentParams, ctx?: ToolCallContextLike) => { // C5 FIX: typed params; 04.10 ABORT-CONTRACT: host abort signal (2nd impl param per SDK contract)
      // FORENSICS (04.10): make host-originated pre-aborts observable in main.log — same gap class as ripgrep/pattern_scan.
      if (ctx?.signal?.aborted) console.log(`[fetch_web_content] aborted-in 0ms (host signal already fired before fetch start)`);
      try {
        // 04.10 ABORT-CONTRACT: host cancel already in effect → do not even issue the request.
        if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel — page fetch was never started. Re-run when convenient.');

        // 04.10 ABORT-CONTRACT: one merged controller (host + existing 30 s guard); null → byte-identical pre-change path (fetchWithRetry's own guard).
        const urlCheck = validateUrl(url);
        if (!urlCheck.valid) return { success: false, error: urlCheck.error ?? 'URL blocked for security reasons' };
        const guard = mergeHostSignal(ctx?.signal);
        try {
          const response = await fetchWithRetry(url, guard ? { signal: guard.signal } : undefined, 3, 1000, validateUrlAsync); // SSRF mode: manual redirects, per-hop validateUrlAsync (CODE_REVIEW #2)

          if (!response.ok) {
            await response.body?.cancel().catch(() => {});
            throw new Error(`HTTP error: ${response.status}`);
          }

          // OOM guard: bounded soft cap during transfer; partial content remains useful.
          const MAX_HTML_SIZE = 50_000;
          const html = await readCappedText(response, MAX_HTML_SIZE);
          const truncated = html.length >= MAX_HTML_SIZE;

          const text = htmlToText(html, {
            wordwrap: false,
          });

          return { success: true, data: { url, content: text.substring(0, 5000), truncated } }; // Limit length
        } finally {
          guard?.cleanup();
        }
      } catch (error) {
        // 04.10 ABORT-CONTRACT: host cancel → aborted envelope, not generic fetch failure (timeout/OOM-guard errors unchanged below).
        if (ctx?.signal?.aborted) return abortedEnvelope('Aborted by a host cancel — page fetch was cancelled before completion. Re-run when convenient.');
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Failed to fetch content: ${message}` };
      }
    },
  }));

  // FIX (v1.9.x dup-removal): rag_web_content intentionally NOT registered here.
  // It is provided by vectorRagTools.ts under the 'vectorRAG' toggle — registering it in BOTH
  // registries produced a duplicate entry in LM Studio's tool list and non-deterministic dispatch.

  return tools;
}
