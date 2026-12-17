/**
 * LOW review round 2 (16.12.2026) — pins for findings A1, A2, B3, B5, B6, B7.
 * Hermetic unit pins against the REAL modules (same precedent as mediumFixesRound.test.ts).
 *
 *  A1 text_extract 'csv' must be genuine CSV (comma-joined + RFC-4180 quoting), NOT the
 *     byte-identical 'list' join.
 *  A2 markdown_table_gen must neutralize '|' and newlines inside cell/header values.
 *  B3 fetchWithCache must cache ONLY GET (default method normalized) — PUT/DELETE bypass.
 *  B5 fuzzySearchFiles must split paths on BOTH '/' and '\' (Windows paths).
 *  B6 RepeatToolReminder map + fileModTracker map must stay bounded (cap + eviction).
 *  B7 wait_for_selector timeout must be bounded (default 5000 ms, max 30000 ms window).
 */

import * as os from 'os';
import * as path from 'path';
import { mkdtempSync, writeFileSync, rmSync } from 'fs';

import { DEFAULT_CONFIG } from '../src/config';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';

// Mock fetch for fetchWithCache tests (same pattern as tests/performanceUtils.test.ts)
global.fetch = jest.fn();
import { registerTextProcessingTools } from '../src/tools/textProcessingTools';
import { fuzzySearchFiles } from '../src/fuzzySearch';
import { validateAction } from '../src/browserActions';
import { RepeatToolReminder } from '../src/utils/repeatToolReminder';
import { recordFileModification, getFileModCount, resetTracking } from '../src/tools/fileModTracker';
import { fetchWithCache, clearRequestCache } from '../src/performanceUtils';

/** Find a registered tool by name; implementation is invoked directly (house pattern). */
function findTool(tools: Array<unknown>, name: string): any {
  const t = (tools as Array<{ name?: string }>).find((x) => x?.name === name);
  if (!t) throw new Error(`tool not registered: ${name}`);
  return t;
}

describe('A1 — text_extract csv output is genuine CSV (quoting/escaping)', () => {
  let dir: string;
  const textTools = registerTextProcessingTools(DEFAULT_CONFIG);

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'csv-pin-'));
    setWorkingDir(dir);
    // Tab-separated fixture: field 0 contains a comma, field 1 contains double quotes.
    writeFileSync(path.join(dir, 'fixture.txt'), 'hello, world\tvalue "quoted"\nsecond\tlast\n', 'utf-8');
  });
  afterEach(() => {
    resetWorkingDir();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort on Windows locks */ }
  });

  test('csv differs from list and quotes comma/quote-bearing fields', async () => {
    const csvRes = await findTool(textTools, 'text_extract')
      .implementation({ file_name: 'fixture.txt', fields: [0, 1], output_format: 'csv' });
    const listRes = await findTool(textTools, 'text_extract')
      .implementation({ file_name: 'fixture.txt', fields: [0, 1], output_format: 'list' });

    expect(csvRes.success).toBe(true);
    expect(listRes.success).toBe(true);

    const csv: string = csvRes.data.preview;
    const list: string = listRes.data.preview;

    // Not byte-identical anymore
    expect(csv).not.toBe(list);
    // Comma-joined fields, RFC-4180 quoting: comma field wrapped, inner quotes doubled
    expect(csv).toContain('"hello, world"');
    expect(csv).toContain('"value ""quoted"""');
    expect(csv.split('\n')[0]).toBe('"hello, world","value ""quoted"""');
    // list format keeps the delimiter join (unchanged shape)
    expect(list).toContain('hello, world\tvalue "quoted"');
  });

  test('csv rows with no special chars stay unquoted (minimal quoting)', async () => {
    writeFileSync(path.join(dir, 'plain.txt'), 'alpha\t1\nbeta\t2\n', 'utf-8');
    const res = await findTool(textTools, 'text_extract')
      .implementation({ file_name: 'plain.txt', fields: [0, 1], output_format: 'csv' });
    expect(res.data.preview).toBe('alpha,1\nbeta,2');
  });
});

describe('A2 — markdown_table_gen escapes | and newlines in cells', () => {
  const textTools = registerTextProcessingTools(DEFAULT_CONFIG);

  test('pipe and newline in cell values do not break the table structure', async () => {
    const t = findTool(textTools, 'markdown_table_gen');
    // NOTE: markdown_table_gen looks cells up by HEADER name, so header keys must match data keys.
    const res = await t.implementation({
      data: [{ 'a|b': 'x|y', note: 'line1\nline2' }],
      headers: ['a|b', 'note'],
    });
    expect(res.success).toBe(true);

    const table: string = res.data.markdown_table;
    // Raw pipes inside values/headers are escaped; structure holds: header + separator + exactly 1 data row
    expect(table).toContain('a\\|b');   // header pipe escaped
    expect(table).toContain('x\\|y');   // cell pipe escaped
    expect(table).not.toContain('line1\nline2'); // newline neutralized
    const lines = table.split('\n');
    expect(lines.length).toBe(3); // header + separator + 1 row
    // Separator row is column-joined (no outer pipes): 2 columns → 2 segments (existing house format)
    expect(lines[1].split('|').length).toBe(2);
    // Data row is well-formed (leading/trailing pipes)
    expect(lines[2].startsWith('|')).toBe(true);
    expect(lines[2].endsWith('|')).toBe(true);
  });
});

describe('B3 — fetchWithCache caches ONLY GET (default normalized)', () => {
  const makeJsonResponse = () => ({
    ok: true,
    status: 200,
    headers: { get: (h: string) => (h.toLowerCase() === 'content-type' ? 'application/json' : null) },
    clone: () => ({ json: () => Promise.resolve({ hello: 'world' }) }),
  });

  beforeEach(() => {
    (global.fetch as jest.Mock).mockReset();
    clearRequestCache();
  });

  test('GET (default method) is cached — second identical call does not hit fetch', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(makeJsonResponse());

    const first = await fetchWithCache('https://example.com/a');
    expect(first.status).toBe(200);
    expect(global.fetch).toHaveBeenCalledTimes(1);

    const second = await fetchWithCache('https://example.com/a'); // cached path
    expect(second.status).toBe(200);
    expect(global.fetch).toHaveBeenCalledTimes(1); // no second network call
    expect(await second.json()).toEqual({ hello: 'world' });
  });

  test('explicit GET is cached identically to the default', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(makeJsonResponse());
    await fetchWithCache('https://example.com/b', { method: 'GET' });
    await fetchWithCache('https://example.com/b', { method: 'GET' });
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('DELETE bypasses the cache entirely (was previously cached)', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(makeJsonResponse());
    await fetchWithCache('https://example.com/c', { method: 'DELETE' });
    await fetchWithCache('https://example.com/c', { method: 'DELETE' });
    expect(global.fetch).toHaveBeenCalledTimes(2); // never served from cache
  });

  test('PUT bypasses the cache entirely (was previously cached)', async () => {
    (global.fetch as jest.Mock).mockResolvedValue(makeJsonResponse());
    await fetchWithCache('https://example.com/d', { method: 'PUT' });
    await fetchWithCache('https://example.com/d', { method: 'PUT' });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });
});

describe('B5 — fuzzySearchFiles splits backslash (Windows) paths', () => {
  test('Windows-style path yields the filename segment for matching', () => {
    const results = fuzzySearchFiles('config.ts', ['src\\tools\\config.ts', 'other\\readme.md'], 5);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].filePath).toBe('src\\tools\\config.ts');
    expect(results[0].score).toBe(1); // exact filename match
  });

  test('forward-slash paths keep working (no regression)', () => {
    const results = fuzzySearchFiles('config.ts', ['src/tools/config.ts'], 5);
    expect(results.length).toBe(1);
    expect(results[0].score).toBe(1);
  });
});

describe('B6 — bounded lifecycle maps', () => {
  test('RepeatToolReminder map stays capped despite unbounded distinct keys', () => {
    const r = new RepeatToolReminder();
    for (let i = 0; i < 600; i++) {
      r.check('some_tool', { query: `distinct-${i}` });
    }
    expect(r.size()).toBeLessThanOrEqual(500);
    // The most recent key is still tracked and nudges normally
    expect(r.getCount('some_tool', { query: 'distinct-599' })).toBe(1);
  });

  test('fileModTracker map stays capped despite unbounded distinct paths', () => {
    resetTracking();
    try {
      for (let i = 0; i < 600; i++) {
        recordFileModification(`C:\\proj\\file-${i}.ts`, 'replace');
      }
      // Oldest entries were evicted; the newest is still tracked
      expect(getFileModCount('C:\\proj\\file-0.ts')).toBe(0);
      expect(getFileModCount('C:\\proj\\file-599.ts')).toBe(1);
    } finally {
      resetTracking();
    }
  });
});

describe('B7 — wait_for_selector timeout bounds (validateAction)', () => {
  test('rejects wait_for_selector timeouts beyond the 30000 ms window', () => {
    expect(validateAction({ type: 'wait_for_selector', selector: '#a', milliseconds: 35000 })).toBe(false);
  });

  test('rejects negative wait_for_selector timeouts', () => {
    expect(validateAction({ type: 'wait_for_selector', selector: '#a', milliseconds: -100 })).toBe(false);
  });

  test('allows in-window timeouts and selector-less default', () => {
    expect(validateAction({ type: 'wait_for_selector', selector: '#a', milliseconds: 5000 })).toBe(true);
    expect(validateAction({ type: 'wait_for_selector', selector: '#a' })).toBe(true); // default 5000 applies at execute time
  });

  test('still requires a selector for wait_for_selector', () => {
    expect(validateAction({ type: 'wait_for_selector' })).toBe(false);
  });
});