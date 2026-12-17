/**
 * Regression tests for vectorRagTools.ts — REVIEW FIXES (2026-12-16) Findings 2 + 3.
 *
 * Finding 2 (PDF page tracking):
 *  - The shipped pdf-parse joins pages with "\n\n" only and emits NO page markers, so the old
 *    positional split yielded ONE element for a normal PDF → every chunk got page_number: 1, and body
 *    text containing lines like "Page 3" drifted the numbering.
 *  - Fix under test: ragIndexPdf injects real "Page N" markers via pdf-parse's pagerender;
 *    chunkPdfText captures the marker's OWN number. This suite builds a minimal 2-page PDF in-test
 *    (no PDF-writing dependency available) and asserts page_number differs across pages, that the
 *    per-page CONTENT attribution is correct, and that a body line "Page 3 of 10" does NOT drift.
 *
 * Finding 3 (chunk-ID collision):
 *  - ids used to be `${prefix}_${Date.now()}_${chunkIndex}`; rag_index_files processes the file list in
 *    one synchronous burst, so small files handled per Date.now() tick produced identical ids and
 *    store.add(doc.id) silently overwrote earlier files while indexedCount still counted both.
 *  - Fix under test: ids embed a path hash + process-monotonic counter. Five tiny files indexed in one
 *    burst must yield store.count === indexedChunks === 5 (pre-fix this was 1 on a same-tick collision).
 *
 * Conventions (see memoryApiSelfDescription.test.ts): fixtures written to os.tmpdir so the repo's own
 * .session_context is never touched; sharedStore is a module singleton → rag_clear_index between tests.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { registerRagTools } from '../src/tools/vectorRagTools';
import { DEFAULT_CONFIG } from '../src/config';

// ==================== Helpers ====================

type RagTool = { name?: string; implementation?: (args: Record<string, unknown>) => Promise<unknown> };

function findToolByName(tools: RagTool[], name: string): RagTool | undefined {
  return tools.find(t => t.name === name);
}

/**
 * Build a minimal, valid multi-page PDF (latin1 bytes, classic xref table) — verified to parse with the
 * bundled pdf.js v1.10.100 via pdf-parse. NOTE: files this small are < Node's Buffer pool threshold, so
 * they exercise the pooled-Buffer path too (ragIndexPdf wraps the buffer in a Uint8Array — Finding 2).
 * Each page renders its lines via separate Td moves so pdf.js extracts them as separate text items.
 */
function buildMinimalPdf(pageLines: string[][]): Buffer {
  const N = pageLines.length;
  const fontObj = 3 + 2 * N;
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let pos = 0;
  const push = (s: string): void => {
    const b = Buffer.from(s, 'latin1');
    chunks.push(b);
    pos += b.length;
  };

  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  offsets[1] = pos;
  push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  const kids: string[] = [];
  for (let k = 0; k < N; k++) kids.push(`${3 + 2 * k} 0 R`);
  offsets[2] = pos;
  push(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${N} >>\nendobj\n`);

  for (let k = 0; k < N; k++) {
    const pageObj = 3 + 2 * k;
    const contentObj = 4 + 2 * k;
    offsets[pageObj] = pos;
    push(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
        `/Resources << /Font << /F1 ${fontObj} 0 R >> /ProcSet [/PDF /Text] >> /Contents ${contentObj} 0 R >>\nendobj\n`
    );
    // First line at y=700, each subsequent line 30pt lower → distinct transform[5] values → '\n'-joined items.
    const ops = pageLines[k]
      .map((line, li) => (li === 0 ? `72 700 Td (${line}) Tj` : `0 -30 Td (${line}) Tj`))
      .join(' ');
    const stream = `BT /F1 24 Tf ${ops} ET`;
    offsets[contentObj] = pos;
    push(`${contentObj} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream\nendobj\n`);
  }

  offsets[fontObj] = pos;
  push(`${fontObj} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`);

  const xrefPos = pos;
  let xref = `xref\n0 ${fontObj + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= fontObj; i++) xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  push(xref);
  push(`trailer\n<< /Size ${fontObj + 1} /Root 1 0 R /ID [<AABBCCDD00112233AABBCCDD00112233> <AABBCCDD00112233AABBCCDD00112233>] >>\nstartxref\n${xrefPos}\n%%EOF\n`);
  return Buffer.concat(chunks);
}

// ==================== Tests ====================

describe('vectorRagTools — REVIEW FIXES (2026-12-16) Findings 2 + 3', () => {
  let tools: ReturnType<typeof registerRagTools>;
  let tmpRoot: string;

  beforeEach(() => {
    tools = registerRagTools(DEFAULT_CONFIG);
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrfix-'));
    // sharedStore is a module-level singleton — start each test from a clean index.
    const clear = findToolByName(tools, 'rag_clear_index');
    return clear!.implementation!({ confirm: true });
  });

  afterEach(() => {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best-effort */ }
  });

  describe('Finding 2 — PDF page tracking (marker injection + captured page numbers)', () => {
    test('2-page PDF → chunks carry page_number 1 AND 2 with correct per-page content (pre-fix: all page_number 1)', async () => {
      const pdfPath = path.join(tmpRoot, 'two_pages.pdf');
      fs.writeFileSync(pdfPath, buildMinimalPdf([
        ['ZEBRA alpha line one'],
        ['GIRAFFE beta line'],
      ]));

      const indexPdf = findToolByName(tools, 'rag_index_pdf');
      const indexResult = (await indexPdf!.implementation!({ filePath: pdfPath })) as {
        success: boolean; error?: string; data?: { indexedChunks?: number; totalPages?: number };
      };
      expect(indexResult.success).toBe(true);
      expect(indexResult.data?.totalPages).toBe(2);
      expect((indexResult.data?.indexedChunks ?? 0)).toBeGreaterThanOrEqual(2);

      const queryVector = findToolByName(tools, 'rag_query_vector');
      const queryResult = (await queryVector!.implementation!({ query: 'ZEBRA GIRAFFE', topK: 10 })) as {
        success: boolean;
        data?: { results?: Array<{ text: string; metadata: { page_number?: number; total_pages?: number } }> };
      };
      expect(queryResult.success).toBe(true);
      const results = queryResult.data?.results ?? [];
      expect(results.length).toBeGreaterThanOrEqual(2);

      const pages = new Set(results.map(r => r.metadata.page_number));
      // THE core proof: page numbers differ across pages (pre-fix every chunk was page_number: 1).
      expect(pages.has(1)).toBe(true);
      expect(pages.has(2)).toBe(true);

      // Content attribution: page 1's chunk carries page 1's text, page 2's carries page 2's text.
      const pageOne = results.find(r => r.metadata.page_number === 1);
      const pageTwo = results.find(r => r.metadata.page_number === 2);
      expect(pageOne?.text).toContain('ZEBRA');
      expect(pageTwo?.text).toContain('GIRAFFE');
      // total_pages metadata present and correct.
      expect(results.every(r => r.metadata.total_pages === 2)).toBe(true);
    }, 20000);

    test('body line "Page 3 of 10" does NOT drift numbering (pre-fix: positional numbering + loose split drifted)', async () => {
      const pdfPath = path.join(tmpRoot, 'drift.pdf');
      fs.writeFileSync(pdfPath, buildMinimalPdf([
        ['ZEBRA alpha line one', 'Page 3 of 10 decoy line'],
        ['GIRAFFE beta line'],
      ]));

      const indexPdf = findToolByName(tools, 'rag_index_pdf');
      const indexResult = (await indexPdf!.implementation!({ filePath: pdfPath })) as { success: boolean };
      expect(indexResult.success).toBe(true);

      const queryVector = findToolByName(tools, 'rag_query_vector');
      const queryResult = (await queryVector!.implementation!({ query: 'ZEBRA GIRAFFE decoy', topK: 10 })) as {
        success: boolean;
        data?: { results?: Array<{ text: string; metadata: { page_number?: number } }> };
      };
      expect(queryResult.success).toBe(true);
      const results = queryResult.data?.results ?? [];

      // Only two real pages exist: no chunk may claim page 3 (marker-only, alone-on-line matching).
      expect(results.some(r => r.metadata.page_number === 3)).toBe(false);
      // The decoy lives on page 1's chunk, which must stay page 1 — page 2 must stay 2 (no drift).
      const decoyChunk = results.find(r => r.text.includes('decoy'));
      expect(decoyChunk?.metadata.page_number).toBe(1);
      const giraffeChunk = results.find(r => r.text.includes('GIRAFFE'));
      expect(giraffeChunk?.metadata.page_number).toBe(2);
    }, 20000);
  });

  describe('Finding 3 — collision-proof chunk ids across one synchronous burst', () => {
    test('5 tiny files indexed in one burst → store keeps ALL chunks (no id collisions overwriting files)', async () => {
      const dir = path.join(tmpRoot, 'docs');
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < 5; i++) {
        // Tiny single-chunk files (each < 500 words → exactly chunk_index 0 for every file — the exact
        // old collision shape: chunk_<same Date.now()>_0 for all five when processed per tick).
        fs.writeFileSync(path.join(dir, `file_${i}.txt`), `unique content marker ${i} for collision testing.`, 'utf-8');
      }

      const indexFiles = findToolByName(tools, 'rag_index_files');
      const result = (await indexFiles!.implementation!({ directoryPath: dir })) as {
        success: boolean; error?: string;
        data?: { indexedChunks?: number; filesProcessed?: number; skippedFiles?: number; totalDocuments?: number };
      };

      expect(result.success).toBe(true);
      expect(result.data?.filesProcessed).toBe(5);
      expect(result.data?.indexedChunks).toBe(5);
      // THE core proof: store.count must equal indexedChunks. Pre-fix, same-tick files produced identical
      // ids and documents.set() overwrote earlier files (count could drop to 1) while indexedCount counted all.
      expect(result.data?.totalDocuments).toBe(5);
    });

    // UPDATED by the 2026-12-16 MEDIUM round (Finding M4): re-indexing the same path now REPLACES the
    // file's previous entries (store.removeByFilePath dedupe) instead of accumulating duplicates. This
    // test previously pinned the duplicate behavior (totalDocuments 2); it now pins the replacement.
    test('re-indexing the SAME file REPLACES its entries (M4 dedupe — no duplicate accumulation)', async () => {
      const dir = path.join(tmpRoot, 'repeat');
      fs.mkdirSync(dir, { recursive: true });
      const filePath = path.join(dir, 'same.txt');
      fs.writeFileSync(filePath, 'identical content indexed twice.', 'utf-8');

      const indexFiles = findToolByName(tools, 'rag_index_files');
      const first = (await indexFiles!.implementation!({ directoryPath: dir })) as { success: boolean; data?: { indexedChunks?: number; totalDocuments?: number; replacedFiles?: number } };
      expect(first.success).toBe(true);
      expect(first.data?.totalDocuments).toBe(1);
      expect(first.data?.replacedFiles ?? 0).toBe(0); // first index — nothing to replace

      const second = (await indexFiles!.implementation!({ directoryPath: dir })) as { success: boolean; data?: { indexedChunks?: number; totalDocuments?: number; replacedFiles?: number } };
      expect(second.success).toBe(true);
      // M4: same path → previous entry removed, new entry added → store count stays 1, replacement reported.
      expect(second.data?.totalDocuments).toBe(1);
      expect(second.data?.replacedFiles).toBe(1);
    });
  });
});