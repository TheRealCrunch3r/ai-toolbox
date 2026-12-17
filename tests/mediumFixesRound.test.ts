/**
 * Security review fixes — MEDIUM round (16.12 review, FINDINGS 1–8).
 * Hermetic unit pins against the REAL modules (extensionless imports bypass the toolsProvider mock
 * mapper — same precedent as injectionHardeningFixes.test.ts / perceptualDiff.test.ts).
 *
 *  F1 generated UI component HTML: generate_ui_component must escape model-supplied labels/titles/
 *     options/colors — no raw markup injection into the generated preview.
 *  F2 render_and_preview_ui write paths: '..' escapes and absolute inputs are rejected with the house
 *     error string BEFORE any file is written (filename AND screenshot_path).
 *  F3 scatter charts: deterministic {x: index, y: value} mapping of the supplied data — no Math.random().
 *  F4 generate_chart output_path: absolute inputs and '..' escapes rejected — validatePath alone misses
 *     absolute paths because path.resolve(base, abs) returns them unchanged.
 *  F5 text_transform: the project's isSafeRegex replaces the weaker local validator — real ReDoS shapes
 *     rejected, the old false-positive class ([0-9]*) now passes; error envelope shape unchanged.
 *  F6 text_extract: filter regex length-capped + isSafeRegex-checked + compiled ONCE (not per item).
 *  F7 markdown_preview: path validated against the working dir, 10MB size cap, html:false rendering —
 *     embedded <script> renders as escaped text, never executes.
 *  F8 win32 JPEG screenshot command: real System.Drawing API — pinned in injectionHardeningFixes.test.ts
 *     (verified live on Windows PowerShell 5.1 via the same -EncodedCommand transport during the fix).
 *
 * render_and_preview_ui's SUCCESS path is deliberately NOT exercised: its `await import('open')` is a
 * dynamic import that resolves the REAL package under this ts-jest setup (browserAutomationTools.test.ts
 * precedent) — a real browser window would open. All rejection paths return before that import.
 */

import * as os from 'os';
import * as path from 'path';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'fs';

import { DEFAULT_CONFIG } from '../src/config';
import { setWorkingDir, resetWorkingDir } from '../src/workingDir';
import { registerUiGenerationTools } from '../src/tools/uiGenerationTools';
import { registerDataVisualizationTools, buildChartHtml } from '../src/tools/dataVisualizationTools';
import { registerTextProcessingTools } from '../src/tools/textProcessingTools';
import { registerMarkdownPreviewTools } from '../src/tools/markdownPreviewTools';

// markdownPreviewTools statically imports 'open' — intercept so no real browser window opens in tests.
// __esModule: true is REQUIRED: TS compiles `import open from 'open'` through __importDefault(), which
// only uses module.default directly when the __esModule marker is present — without it the factory's
// default gets wrapped one level deeper and calling it throws "not a function".
jest.mock('open', () => ({
  __esModule: true,
  default: jest.fn().mockResolvedValue(undefined),
}));

/** House error string for rejected write/read paths (same text as fileSystemTools/browserAutomationTools). */
const PATH_REJECTION = 'Invalid path: directory traversal detected';
const REGEX_REJECTION = 'Invalid or potentially dangerous regex pattern';

/** Find a registered tool by name; implementation is invoked directly (house pattern). */
function findTool(tools: Array<unknown>, name: string): any {
  const t = (tools as Array<{ name?: string }>).find((x) => x?.name === name);
  if (!t) throw new Error(`tool not registered: ${name}`);
  return t;
}

describe('F1 — generated UI component HTML escapes model-supplied strings', () => {
  const uiTools = registerUiGenerationTools(DEFAULT_CONFIG);

  test('button: malicious label is HTML-escaped — no markup injection', async () => {
    const t = findTool(uiTools, 'generate_ui_component');
    const res = await t.implementation({ component_type: 'button', label: '<img src=x onerror=alert(1)>' });
    expect(res.success).toBe(true);
    expect(res.data.html).not.toContain('<img src=x');
    expect(res.data.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(res.data.html).not.toContain('<script>');
  });

  // NOTE: generateButtonHtml also escapes its color/id parameters, but the tool schema exposes only
  // `label` (generateButtonHtml is called with the label alone) — color/id are internal defaults, so
  // no tool-level pin exists for them; the escaping there is defense-in-depth.

  test('form: field names, labels and select options are escaped', async () => {
    const t = findTool(uiTools, 'generate_ui_component');
    const res = await t.implementation({
      component_type: 'form',
      fields: [
        { name: 'x" onmouseover="alert(2)', type: 'text', label: '<b>bold</b>' },
        { name: 'sel', type: 'select', label: 'Pick', options: ['<script>alert(3)</script>'] },
      ],
    });
    expect(res.success).toBe(true);
    const html: string = res.data.html;
    expect(html).not.toContain('onmouseover="alert(2)'); // attribute breakout gone
    expect(html).not.toContain('<b>bold</b>');
    expect(html).not.toContain('<script>alert(3)</script>');
    expect(html).toContain('&lt;script&gt;alert(3)&lt;/script&gt;');
  });

  test('chart: malicious point labels are escaped', async () => {
    const t = findTool(uiTools, 'generate_ui_component');
    const res = await t.implementation({
      component_type: 'chart',
      chart_data: [{ label: '<img src=y onerror=alert(4)>', value: 5 }],
    });
    expect(res.data.html).not.toContain('<img src=y');
    expect(res.data.html).toContain('&lt;img src=y onerror=alert(4)&gt;');
  });

  test('dashboard: malicious card titles and text are escaped', async () => {
    const t = findTool(uiTools, 'generate_ui_component');
    const res = await t.implementation({
      component_type: 'dashboard',
      dashboard_titles: ['<img src=z onerror=alert(5)>'],
      dashboard_content: [{ type: 'text', text: '<script>alert(6)</script>' }],
    });
    expect(res.data.html).not.toContain('<img src=z');
    expect(res.data.html).not.toContain('<script>alert(6)</script>');
    expect(res.data.html).toContain('&lt;script&gt;alert(6)&lt;/script&gt;');
  });
});

describe('F2 — render_and_preview_ui validates model-supplied write paths', () => {
  let dir: string;
  const uiTools = registerUiGenerationTools(DEFAULT_CONFIG);

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'ui-render-pin-'));
    setWorkingDir(dir);
  });
  afterEach(() => {
    resetWorkingDir(); // established convention — never leak CWD state between tests
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort on Windows locks */ }
  });

  test("'..' escape filename is rejected with the house envelope, nothing is written", async () => {
    const t = findTool(uiTools, 'render_and_preview_ui');
    const res = await t.implementation({ html_content: '<p>hi</p>', filename: '..\\..\\evil.html' });
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
    expect(existsSync(path.resolve(dir, '..', '..', 'evil.html'))).toBe(false);
  });

  test('absolute filename is rejected (path.resolve would return it unchanged)', async () => {
    const evil = path.join(os.tmpdir(), 'evil-abs-f2.html');
    const t = findTool(uiTools, 'render_and_preview_ui');
    const res = await t.implementation({ html_content: '<p>hi</p>', filename: evil });
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
    expect(existsSync(evil)).toBe(false);
  });

  test('evil screenshot_path is rejected BEFORE the HTML file is written', async () => {
    const t = findTool(uiTools, 'render_and_preview_ui');
    const res = await t.implementation({ html_content: '<p>hi</p>', filename: 'ok.html', screenshot_path: '..\\..\\evil.png' });
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
    expect(existsSync(path.join(dir, 'ok.html'))).toBe(false); // write gated behind both validations
  });

  test('UNC screenshot_path is rejected', async () => {
    const t = findTool(uiTools, 'render_and_preview_ui');
    const res = await t.implementation({ html_content: '<p>hi</p>', filename: 'ok.html', screenshot_path: '\\\\server\\share\\evil.png' });
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
  });
});

describe('F3 — scatter charts use supplied data (no fabricated randomness)', () => {
  test('deterministic {x: index, y: value} mapping — identical output on every call', () => {
    const data = [{ label: 'a', value: 5 }, { label: 'b', value: 7 }, { label: 'c', value: 2 }];
    const html1 = buildChartHtml({ type: 'scatter', data });
    const html2 = buildChartHtml({ type: 'scatter', data });
    expect(html1).toBe(html2); // the old Math.random() y differed on EVERY call
    expect(html1).toContain('{"x":0,"y":5}');
    expect(html1).toContain('{"x":1,"y":7}');
    expect(html1).toContain('{"x":2,"y":2}');
    expect(html1).not.toContain('Math.random');
  });
});

describe('F4 — generate_chart output_path stays inside the working directory', () => {
  let dir: string;
  const chartTools = registerDataVisualizationTools(DEFAULT_CONFIG);

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'chart-path-pin-'));
    setWorkingDir(dir);
    jest.spyOn(console, 'error').mockImplementation(() => {}); // renderChart's dynamic import cannot resolve under jest — silenced
  });
  afterEach(() => {
    (console.error as jest.Mock).mockRestore();
    resetWorkingDir();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort on Windows locks */ }
  });

  test('absolute output_path is rejected (validatePath alone misses it)', async () => {
    const t = findTool(chartTools, 'generate_chart');
    const res = await t.implementation({
      type: 'bar',
      data: [{ label: 'a', value: 1 }],
      output_path: path.join(os.tmpdir(), 'evil-chart.png'),
    });
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
  });

  test("'..' escape output_path is rejected", async () => {
    const t = findTool(chartTools, 'generate_chart');
    const res = await t.implementation({
      type: 'bar',
      data: [{ label: 'a', value: 1 }],
      output_path: '..\\..\\evil-chart.png',
    });
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
  });

  test('valid relative output_path produces a file inside the working dir', async () => {
    const t = findTool(chartTools, 'generate_chart');
    const res = await t.implementation({
      type: 'bar',
      data: [{ label: 'a', value: 1 }],
      output_path: 'chart-out.png',
    });
    expect(res.success).toBe(true);
    expect(res.data.output_file).toBe(path.join(dir, 'chart-out.html'));
    expect(existsSync(res.data.output_file)).toBe(true);
    // Under jest the Puppeteer render cannot run (dynamic browser import) — the HTML fallback is the
    // deterministic outcome; the point of this pin is the RESOLVED PATH staying inside the working dir.
    expect(res.data.method).toBe('html_fallback');
  });
});

describe('F5/F6 — textProcessingTools regex validation (project isSafeRegex)', () => {
  let dir: string;
  const textTools = registerTextProcessingTools(DEFAULT_CONFIG);

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'text-proc-pin-'));
    setWorkingDir(dir);
    writeFileSync(path.join(dir, 'fixture.txt'), 'alpha\t1\nbeta\t2\nalpha\t3\n', 'utf-8');
  });
  afterEach(() => {
    resetWorkingDir();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort on Windows locks */ }
  });

  test('F5: real ReDoS shape (a+)+ rejected with the house envelope', async () => {
    const t = findTool(textTools, 'text_transform');
    const res = await t.implementation({ file_name: 'fixture.txt', pattern: '(a+)+$' });
    expect(res.success).toBe(false);
    expect(res.error).toBe(REGEX_REJECTION);
  });

  test('F5: the old false-positive class ([0-9]*) now passes (local validator rejected any [..]*)', async () => {
    const t = findTool(textTools, 'text_transform');
    const res = await t.implementation({ file_name: 'fixture.txt', pattern: '[0-9]*', dry_run: true });
    expect(res.success).toBe(true);
    expect(res.data.dry_run).toBe(true);
  });

  test('F5: simple safe pattern still transforms (dry-run preview, no write)', async () => {
    const t = findTool(textTools, 'text_transform');
    const res = await t.implementation({ file_name: 'fixture.txt', pattern: 'alpha', replacement: 'ALPHA', dry_run: true });
    expect(res.success).toBe(true);
    expect(res.data.total_changes_previewed).toBe(2);
    expect(readFileSync(path.join(dir, 'fixture.txt'), 'utf-8')).toContain('alpha'); // untouched
  });

  test('F6: text_extract filter regex ReDoS shape rejected', async () => {
    const t = findTool(textTools, 'text_extract');
    const res = await t.implementation({ file_name: 'fixture.txt', pattern: '(a+)+' });
    expect(res.success).toBe(false);
    expect(res.error).toBe(REGEX_REJECTION);
  });

  test('F6: over-length filter pattern rejected before compilation (500-char cap)', async () => {
    const t = findTool(textTools, 'text_extract');
    const res = await t.implementation({ file_name: 'fixture.txt', pattern: 'a'.repeat(501) });
    expect(res.success).toBe(false);
    expect(res.error).toBe(REGEX_REJECTION);
  });

  test('F6: invalid regex yields the error envelope (compile guarded)', async () => {
    const t = findTool(textTools, 'text_extract');
    const res = await t.implementation({ file_name: 'fixture.txt', pattern: '[' });
    expect(res.success).toBe(false);
    expect(res.error).toBe('Invalid regex pattern');
  });

  test('F6: valid filter pattern extracts matching lines (compiled once)', async () => {
    const t = findTool(textTools, 'text_extract');
    const res = await t.implementation({ file_name: 'fixture.txt', pattern: 'alpha' });
    expect(res.success).toBe(true);
    expect(res.data.lines_matched).toBe(2);
    expect(res.data.extracted_count).toBe(2);
  });
});

describe('F7 — markdown_preview path validation + size cap + html:false', () => {
  let dir: string;
  const mdTools = registerMarkdownPreviewTools(DEFAULT_CONFIG);

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'md-preview-pin-'));
    setWorkingDir(dir);
  });
  afterEach(() => {
    resetWorkingDir();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort on Windows locks */ }
  });

  test("'..' escape path is rejected before any read", async () => {
    const t = findTool(mdTools, 'markdown_preview');
    const res = await t.implementation({ file_path: '..\\..\\evil.md' });
    expect(res.success).toBe(false);
    expect(res.error).toBe(PATH_REJECTION);
  });

  test('missing file yields the not-found envelope', async () => {
    const t = findTool(mdTools, 'markdown_preview');
    const res = await t.implementation({ file_path: 'nope.md' });
    expect(res.success).toBe(false);
    expect(res.error).toContain('not found');
  });

  test('file over the 10MB cap is rejected', async () => {
    writeFileSync(path.join(dir, 'huge.md'), Buffer.alloc(10_000_001, 0x61));
    const t = findTool(mdTools, 'markdown_preview');
    const res = await t.implementation({ file_path: 'huge.md' });
    expect(res.success).toBe(false);
    expect(res.error).toContain('too large');
  });

  test('html:false — embedded <script> renders as escaped text, never executes', async () => {
    writeFileSync(path.join(dir, 'doc.md'), '# Title\n\n<script>alert(1)</script>\n\n**bold**\n', 'utf-8');
    const t = findTool(mdTools, 'markdown_preview');
    const res = await t.implementation({ file_path: 'doc.md' });
    expect(res.success).toBe(true);
    const rendered: string = readFileSync(res.data.outputPath, 'utf-8');
    expect(rendered).not.toContain('<script>alert(1)</script>'); // raw markup never reaches the page
    expect(rendered).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(rendered).toContain('<h1>Title</h1>');   // markdown syntax rendering unchanged
    expect(rendered).toContain('<strong>bold</strong>');
  });
});