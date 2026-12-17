/**
 * Regression tests for vectorRagTools.ts — REVIEW FIXES (2026-12-16) MEDIUM findings 1–4.
 *
 *  M1 (dead overlap + over-counted total_chunks): the chunker advanced by the FULL chunkSize so
 *     `overlap` never subtracted anything, while total_chunks reported ceil(len/(chunkSize-overlap))
 *     (~20% over-count at 500/50 defaults). Fix under test: real overlap (advance step = chunkSize -
 *     overlap, break at end-of-text) and total_chunks = the ACTUAL emitted chunk count. Proven here by
 *     checking that consecutive chunks literally share their overlap words AND the count matches.
 *  M2 (declared filePattern ignored): rag_index_files advertised filePattern but the walk hard-coded an
 *     extension allow-list. Fix under test: extension filtering derived from the pattern's ".ext" tokens;
 *     absent pattern keeps the historical allow-list (backwards compatibility).
 *  M3 (read before size cap): statSync size gate now runs BEFORE fs.readFileSync — oversized files are
 *     rejected without ever being allocated. Behavioural proof: the oversized file is skipped and never
 *     indexed while smaller files still are.
 *  M4 (unbounded aggregate + re-index duplicates): per-call file/chunk ceilings + re-index dedupe by
 *     file path (store.removeByFilePath replaces previous entries for the same path).
 *
 * Conventions (see vectorRagPageTracking.test.ts): fixtures in os.tmpdir; sharedStore is a module
 * singleton → rag_clear_index between tests.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { registerRagTools, chunkText, chunkPdfText } from '../src/tools/vectorRagTools';
import { DEFAULT_CONFIG } from '../src/config';

// ==================== Helpers ====================

type RagTool = { name?: string; implementation?: (args: Record<string, unknown>) => Promise<unknown> };

function findToolByName(tools: RagTool[], name: string): RagTool | undefined {
  return tools.find(t => t.name === name);
}

interface IndexData {
  indexedChunks?: number;
  filesProcessed?: number;
  skippedFiles?: number;
  totalDocuments?: number;
  replacedFiles?: number;
  filesTruncated?: boolean;
  chunksTruncated?: boolean;
}

// ==================== Tests ====================

describe('vectorRagTools — REVIEW FIXES (2026-12-16) MEDIUM findings 1–4', () => {
  let tools: ReturnType<typeof registerRagTools>;
  let tmpRoot: string;

  beforeEach(() => {
    tools = registerRagTools(DEFAULT_CONFIG);
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vectrmed-'));
    const clear = findToolByName(tools, 'rag_clear_index');
    return clear!.implementation!({ confirm: true });
  });

  afterEach(() => {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best-effort */ }
  });

  describe('M1 — chunker overlap is real and total_chunks matches emitted chunks', () => {
    test('chunkText overlap=20/size=100 over 1000 words → consecutive chunks literally share 20 words; count exact', () => {
      const words = Array.from({ length: 1000 }, (_, i) => `w${i}`);
      const chunks = chunkText(words.join(' '), 100, 20);

      // Advance step = 100 - 20 = 80 → starts 0, 80, ..., 960 (960 + 100 reaches end) = 13 chunks.
      // Pre-fix: NO overlap (10 chunks emitted) while total_chunks claimed ceil(1000/80) = 13.
      expect(chunks.length).toBe(13);
      expect(chunks.every(c => c.metadata.total_chunks === chunks.length)).toBe(true);

      // THE core proof: the last 20 words of chunk i ARE the first 20 words of chunk i+1.
      for (let i = 0; i < chunks.length - 1; i++) {
        const a = chunks[i].text.split(' ');
        const b = chunks[i + 1].text.split(' ');
        expect(a.slice(-20)).toEqual(b.slice(0, 20));
      }
      // No degenerate 1-word tail chunks (the loop breaks at end-of-text).
      expect(chunks.every(c => c.metadata.word_count >= 20)).toBe(true);
    });

    test('chunkText overlap=0 → no overlap, disjoint chunks, exact count', () => {
      const words = Array.from({ length: 1000 }, (_, i) => `w${i}`);
      const chunks = chunkText(words.join(' '), 100, 0);
      expect(chunks.length).toBe(10);
      expect(chunks.every(c => c.metadata.total_chunks === 10)).toBe(true);
      // chunk 0 ends at w99; chunk 1 starts at w100 — disjoint.
      expect(chunks[0].text.split(' ').slice(-1)[0]).toBe('w99');
      expect(chunks[1].text.split(' ')[0]).toBe('w100');
    });

    test('chunkPdfText per-page overlap → per-page chunks overlap and per-page total_chunks is exact', () => {
      const words = Array.from({ length: 500 }, (_, i) => `p${i}`);
      const pdfText = `Page 1\n${words.join(' ')}`;
      const chunks = chunkPdfText(pdfText, 1, 100, 20);

      expect(chunks.length).toBeGreaterThanOrEqual(2);
      // total_chunks must equal the ACTUAL chunks emitted for this page (not a stale formula).
      expect(chunks.every(c => c.metadata.total_chunks === chunks.length)).toBe(true);
      expect(chunks.every(c => c.metadata.page_number === 1)).toBe(true);

      // Overlap proof between consecutive same-page chunks.
      for (let i = 0; i < chunks.length - 1; i++) {
        const a = chunks[i].text.split(' ');
        const b = chunks[i + 1].text.split(' ');
        expect(a.slice(-20)).toEqual(b.slice(0, 20));
      }
    });
  });

  describe('M2 — rag_index_files honours the declared filePattern (extension filter)', () => {
    function makeDocsDir(): string {
      const dir = path.join(tmpRoot, 'docs');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'notes.md'), 'zebra alpha markdown content', 'utf-8');
      fs.writeFileSync(path.join(dir, 'readme.txt'), 'giraffe beta text content', 'utf-8');
      fs.writeFileSync(path.join(dir, 'code.ts'), 'camel case source content', 'utf-8');
      return dir;
    }

    test('filePattern "*.md" indexes ONLY .md files', async () => {
      const dir = makeDocsDir();
      const indexFiles = findToolByName(tools, 'rag_index_files');
      const result = (await indexFiles!.implementation!({ directoryPath: dir, filePattern: '*.md' })) as { success: boolean; data?: IndexData };
      expect(result.success).toBe(true);
      expect(result.data?.filesProcessed).toBe(1);
      expect(result.data?.totalDocuments).toBe(1);
    });

    test('filePattern absent → historical allow-list (all three files indexed) — backwards compatible', async () => {
      const dir = makeDocsDir();
      const indexFiles = findToolByName(tools, 'rag_index_files');
      const result = (await indexFiles!.implementation!({ directoryPath: dir })) as { success: boolean; data?: IndexData };
      expect(result.success).toBe(true);
      expect(result.data?.filesProcessed).toBe(3);
      expect(result.data?.totalDocuments).toBe(3);
    });

    test('filePattern "*.{md,txt}" (brace group) indexes both extension families', async () => {
      const dir = makeDocsDir();
      const indexFiles = findToolByName(tools, 'rag_index_files');
      const result = (await indexFiles!.implementation!({ directoryPath: dir, filePattern: '*.{md,txt}' })) as { success: boolean; data?: IndexData };
      expect(result.success).toBe(true);
      expect(result.data?.filesProcessed).toBe(2);
      expect(result.data?.totalDocuments).toBe(2);
    });
  });

  describe('M3 — size cap checked BEFORE the file is read', () => {
    test('oversized file (>1MB) is skipped via stat gate; small files still indexed', async () => {
      const dir = path.join(tmpRoot, 'sizes');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'small.txt'), 'tiny content that indexes fine', 'utf-8');
      // 1MB + 10 bytes — over the cap. Pre-fix this was fully read into RAM first, then rejected.
      fs.writeFileSync(path.join(dir, 'big.txt'), 'x'.repeat(1024 * 1024 + 10), 'utf-8');

      const indexFiles = findToolByName(tools, 'rag_index_files');
      const result = (await indexFiles!.implementation!({ directoryPath: dir })) as { success: boolean; data?: IndexData };
      expect(result.success).toBe(true);
      expect(result.data?.skippedFiles).toBe(1); // the oversized file rejected at the stat gate
      expect(result.data?.totalDocuments).toBe(1); // only the small file made it into the store
      expect(result.data?.filesProcessed).toBe(2); // both were in scope; one skipped
    });
  });

  describe('M4 — per-call ceilings + re-index dedupe by file path', () => {
    test('re-indexing the same directory REPLACES entries for the same path (no duplicates)', async () => {
      const dir = path.join(tmpRoot, 'dedupe');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'same.txt'), 'content indexed twice', 'utf-8');

      const indexFiles = findToolByName(tools, 'rag_index_files');
      const first = (await indexFiles!.implementation!({ directoryPath: dir })) as { success: boolean; data?: IndexData };
      expect(first.success).toBe(true);
      expect(first.data?.totalDocuments).toBe(1);

      const second = (await indexFiles!.implementation!({ directoryPath: dir })) as { success: boolean; data?: IndexData };
      expect(second.success).toBe(true);
      // Store count stays 1 — the previous entry for the path was replaced, not accumulated.
      expect(second.data?.totalDocuments).toBe(1);
      expect(second.data?.replacedFiles).toBe(1);
    });

    test('per-call file ceiling: 501 matching files → only 500 processed, filesTruncated reported', async () => {
      const dir = path.join(tmpRoot, 'capfiles');
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < 501; i++) {
        fs.writeFileSync(path.join(dir, `f_${i}.txt`), `tiny file ${i}`, 'utf-8');
      }

      const indexFiles = findToolByName(tools, 'rag_index_files');
      const result = (await indexFiles!.implementation!({ directoryPath: dir })) as { success: boolean; data?: IndexData };
      expect(result.success).toBe(true);
      expect(result.data?.filesProcessed).toBe(500); // capped
      expect(result.data?.filesTruncated).toBe(true); // ceiling hit reported, not silent
      expect(result.data?.totalDocuments).toBe(500);
    }, 30000);
  });
});