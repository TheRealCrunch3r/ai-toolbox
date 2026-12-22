import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import * as path from 'path';
import * as fs from 'fs';
// REVIEW FIX (2026-12-16 Finding 3): crypto hash for collision-proof chunk ids (see makeChunkId below).
import * as crypto from 'crypto';
// REVIEW FIX (2026-12-16 Finding 2 follow-up): STATIC import of pdf-parse (NOT dynamic) — house pattern
// documented in contextManagementTools.ts: "the CJS Jest transform cannot resolve `await import(...)`".
// rag_index_pdf previously used `await import('pdf-parse')`, which threw "A dynamic import callback was not
// specified" under plain `npx jest` (no --experimental-vm-modules) → ragIndexPdf returned success:false for
// EVERY PDF in those runs. pdf-parse only requires its ~650KB pdf.js bundle lazily inside the call, so the
// top-level static import costs nothing at module load. esModuleInterop:true (tsconfig.json:10) makes the
// default import of the CJS `module.exports = PDF` work under both ts-jest and the tsup CJS build.
import pdfParse from 'pdf-parse';
import type { PluginConfig } from '../config.js';
import { htmlToText } from 'html-to-text';
import { fetchWithRetry, readCappedText } from '../performanceUtils.js';
import { validateUrl, validateUrlAsync } from './httpClientTools.js';
// COMPETITIVE (22.12, COMPETITIVE_LOSSES Move 1): rag_index_workspace needs the house path-containment
// gate + working-dir default root. Both jest-map to the REAL src modules (jest.config.cjs L45/L52), so
// the containment behavior is testable hermetically.
import { validatePath } from '../security.js';
import { getWorkingDir } from '../workingDir.js';

// ==================== Typed Params Interfaces ====================

interface RagIndexFilesParams {
  directoryPath: string;
  filePattern?: string;
  batchSize?: number;
}

interface RagIndexWorkspaceParams {
  directoryPath?: string;
  filePattern?: string;
  respectGitignore?: boolean;
  maxFileSizeKB?: number;
}

interface RagIndexPdfParams {
  filePath: string;
  chunkSize?: number; // Words per chunk (default: 300)
  overlap?: number;   // Overlapping words between chunks (default: 50)
}

interface RagIndexDocxParams {
  filePath: string;
  chunkSize?: number; // Words per chunk (default: 300)
  overlap?: number;   // Overlapping words between chunks (default: 50)
}

interface RagIndexXlsxParams {
  filePath: string;
  chunkSize?: number; // Rows per chunk (default: 100)
  includeSheetNames?: boolean; // Include sheet name in each row (default: true)
}

interface RagQueryVectorParams {
  query: string;
  topK?: number;
}

interface RagClearIndexParams {
  confirm: boolean;
}

interface RagWebContentParams {
  url: string;
  query: string;
}

// ==================== Types ====================

interface DocumentChunk {
  id: string;
  text: string;
  metadata: {
    file_path: string;
    file_name: string;
    chunk_index: number;
    total_chunks: number;
    word_count: number;
    page_number?: number;      // PDF-specific: page where this chunk originates
    total_pages?: number;       // PDF-specific: total pages in the source document
  };
}

interface SearchResult {
  id: string;
  text: string;
  score: number;
  metadata: DocumentChunk['metadata'];
}

// ==================== Persistent Vector Store (Singleton) ====================

/** Simple persistent vector store using in-memory storage with cosine similarity */
class LocalVectorStore {
  private documents: Map<string, { embedding: Float32Array; chunk: DocumentChunk }> = new Map();
  private indexName: string;

  constructor(indexName: string = 'ai_toolbox_rag') {
    this.indexName = indexName;
  }

  /** Add documents to the store */
  add(documents: DocumentChunk[]): void {
    for (const doc of documents) {
      this.documents.set(doc.id, { embedding: new Float32Array(0), chunk: doc });
    }
  }

  /**
   * REVIEW FIX (2026-12-16 M4): remove every chunk originating from `filePath` so re-indexing the same
   * file REPLACES its previous entries instead of accumulating duplicates. Store entries carry
   * metadata.file_path (set by every indexer), so the path is the dedupe key. Returns removed count.
   */
  removeByFilePath(filePath: string): number {
    let removed = 0;
    for (const [id, entry] of this.documents) {
      if (entry.chunk.metadata.file_path === filePath) {
        this.documents.delete(id); // Map deletion during iteration is safe per spec
        removed++;
      }
    }
    return removed;
  }

  /** Set embeddings for all documents */
  setEmbeddings(ids: string[], embeddings: Float32Array[]): void {
    ids.forEach((id, i) => {
      const entry = this.documents.get(id);
      if (entry) {
        entry.embedding = embeddings[i];
      }
    });
  }

  /** Search for similar documents */
  search(queryEmbedding: Float32Array, topK: number): SearchResult[] {
    const results: Array<{ id: string; score: number }> = [];

    for (const [id, entry] of this.documents.entries()) {
      if (entry.embedding.length === 0) continue;
      
      // Cosine similarity
      let dotProduct = 0;
      let normA = 0;
      let normB = 0;

      for (let i = 0; i < entry.embedding.length; i++) {
        dotProduct += queryEmbedding[i] * entry.embedding[i];
        normA += entry.embedding[i] * entry.embedding[i];
        normB += queryEmbedding[i] * queryEmbedding[i];
      }

      const similarity = normA > 0 && normB > 0 ? dotProduct / (Math.sqrt(normA) * Math.sqrt(normB)) : 0;
      
      results.push({ id, score: similarity });
    }

    // Sort by similarity descending and return top K
    return results
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map(({ id, score }) => {
        const entry = this.documents.get(id);
        if (!entry) return null;
        return {
          id: entry.chunk.id,
          text: entry.chunk.text,
          score,
          metadata: entry.chunk.metadata,
        };
      })
      .filter((e): e is NonNullable<typeof e> => e !== null);
  }

  /** Clear all documents */
  clear(): void {
    this.documents.clear();
  }

  /** Get document count */
  get count(): number {
    return this.documents.size;
  }
}

// Singleton instance that persists across tool calls
let sharedStore: LocalVectorStore | null = null;

function getSharedStore(): LocalVectorStore {
  if (!sharedStore) {
    sharedStore = new LocalVectorStore();
  }
  return sharedStore;
}

// ==================== Chunk ID generation ====================

// REVIEW FIX (2026-12-16 Finding 3): ids used to be `${prefix}_${Date.now()}_${index}`. rag_index_files
// processes the whole file list in ONE synchronous burst (no awaits between files), so multiple small files
// handled per Date.now() tick produced identical ids (every file starts at chunk_index 0) — and
// LocalVectorStore.add() keys documents by id (documents.set(doc.id, ...)), so a later file silently
// OVERWROTE the earlier file's chunks while indexedCount still counted both. ids are now collision-proof:
// a hash of the source path (traceability + per-file separation) AND a process-monotonic counter (uniqueness
// even for the same file re-indexed within one tick).
let chunkIdCounter = 0;

function makeChunkId(prefix: string, filePath: string | undefined, index: number): string {
  chunkIdCounter += 1;
  const pathHash = filePath ? crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 10) : 'nopath';
  return `${prefix}_${pathHash}_${chunkIdCounter}_${index}`;
}

// ==================== Text Chunking ====================

/**
 * Split text into chunks with overlap.
 * REVIEW FIX (2026-12-16 M1): exported for tests (overlap/count regression suite).
 */
export function chunkText(text: string, chunkSize: number = 500, overlap: number = 50, filePath?: string): DocumentChunk[] {
  // OOM GUARD: advance step is (chunkSize - overlap); if <= 0 the while-loop below never terminates and
  // pushes unbounded chunks. Tool schemas currently bound this — this guard makes it structurally impossible.
  if (!Number.isFinite(chunkSize) || chunkSize < 1 || !Number.isFinite(overlap) || overlap < 0 || overlap >= chunkSize) {
    throw new Error(`Invalid chunk parameters: require overlap (${overlap}) in [0, ${chunkSize}) for chunkSize ${chunkSize}`);
  }
  const words = text.split(/\s+/);
  const chunks: DocumentChunk[] = [];

  if (words.length <= chunkSize) {
    return [{
      id: makeChunkId('chunk', filePath, 0),
      text: text,
      metadata: {
        file_path: '',
        file_name: '',
        chunk_index: 0,
        total_chunks: 1,
        word_count: words.length,
      },
    }];
  }

  let startIndex = 0;
  let chunkIndex = 0;

  while (startIndex < words.length) {
    const endIndex = Math.min(startIndex + chunkSize, words.length);
    const chunkText = words.slice(startIndex, endIndex).join(' ');

    chunks.push({
      id: makeChunkId('chunk', filePath, chunkIndex),
      text: chunkText,
      metadata: {
        file_path: '', // Will be set later
        file_name: '', // Will be set later
        chunk_index: chunkIndex,
        total_chunks: 0, // set AFTER the loop — exact emitted count (M1 fix)
        word_count: endIndex - startIndex,
      },
    });

    chunkIndex++;
    // REVIEW FIX (2026-12-16 M1): REAL overlap. The old loop advanced by the FULL chunkSize
    // ('startIndex = Math.max(endIndex, startIndex + 1)'), so `overlap` never subtracted anything —
    // dead code — while total_chunks reported ceil(len / (chunkSize - overlap)), over-counting by
    // ~20% at the shipped 500/50 defaults (10 chunks emitted, 13 reported). Now the next chunk starts
    // `overlap` words BEFORE this one ends (advance step = chunkSize - overlap ≥ 1, enforced by the
    // OOM guard above that overlap < chunkSize), and the loop breaks once a chunk reaches end-of-text
    // so no degenerate 1-word tail chunks are emitted. total_chunks is then set to chunks.length.
    if (endIndex >= words.length) break; // final chunk reached end-of-text — no overlap window remains
    startIndex = Math.max(endIndex - overlap, startIndex + 1); // +1 guard unreachable while overlap < chunkSize; belt-and-braces
  }

  // REVIEW FIX (M1): total_chunks must equal the ACTUAL emitted chunk count.
  for (const c of chunks) c.metadata.total_chunks = chunks.length;

  return chunks;
}

/**
 * Chunk PDF text per-page with page number metadata.
 * REVIEW FIX (2026-12-16 M1): exported for tests (per-page overlap/count regression suite).
 */
export function chunkPdfText(
  pdfText: string,
  totalPages: number,
  chunkSize: number = 300,
  overlap: number = 50,
  filePath?: string
): DocumentChunk[] {
  // OOM GUARD (same as chunkText): reject overlap >= chunkSize — the per-page while-loop would never terminate.
  if (!Number.isFinite(chunkSize) || chunkSize < 1 || !Number.isFinite(overlap) || overlap < 0 || overlap >= chunkSize) {
    throw new Error(`Invalid chunk parameters: require overlap (${overlap}) in [0, ${chunkSize}) for chunkSize ${chunkSize}`);
  }
  // REVIEW FIX (2026-12-16 Finding 2): the shipped pdf-parse joins pages with "\n\n" ONLY and emits no page
  // markers, so the old positional split yielded ONE element for a normal PDF (every chunk got page_number: 1)
  // and body text containing lines like "Page 3" drifted the numbering. ragIndexPdf now injects real "Page N"
  // markers via pdf-parse's pagerender; the split CAPTURES the marker's OWN number instead of trusting the array
  // position, and requires the marker to sit alone on its line (so a body line like "Page 3 of 10" cannot split).
  const parts = pdfText.split(/(?<=^)[ \t]*Page[ \t]*(\d+)[ \t]*(?=\r|\n|$)/m);
  // parts alternate: [preamble, number1, content1, number2, content2, ...] — preamble usually empty, skipped.
  const pageContents: Array<{ pageNumber: number; text: string }> = [];
  for (let i = 1; i < parts.length; i += 2) {
    const pageNumber = Number.parseInt(parts[i], 10);
    const text = parts[i + 1] ?? '';
    if (Number.isFinite(pageNumber) && text.trim().length > 0) {
      pageContents.push({ pageNumber, text });
    }
  }

  if (pageContents.length === 0) {
    // Fallback: treat entire text as one "page" (only when NO markers were found at all)
    return chunkText(pdfText, chunkSize, overlap, filePath).map(chunk => ({
      ...chunk,
      metadata: {
        ...chunk.metadata,
        file_path: '',
        file_name: '',
        page_number: 1,
        total_pages: totalPages,
      },
    }));
  }

  const chunks: DocumentChunk[] = [];

  for (let pageIndex = 0; pageIndex < pageContents.length; pageIndex++) {
    const pageText = pageContents[pageIndex].text;
    const pageNumber = pageContents[pageIndex].pageNumber; // marker's OWN number — immune to positional drift
    const words = pageText.split(/\s+/);

    let startIndex = 0;
    let chunkIndexInPage = 0;
    const pageChunks: DocumentChunk[] = [];

    while (startIndex < words.length) {
      const endIndex = Math.min(startIndex + chunkSize, words.length);
      const chunkWords = words.slice(startIndex, endIndex);
      const chunkTextStr = chunkWords.join(' ');

      pageChunks.push({
        id: makeChunkId('pdf_chunk', filePath, pageIndex * 100 + chunkIndexInPage),
        text: chunkTextStr,
        metadata: {
          file_path: '', // Set later
          file_name: '', // Set later
          chunk_index: pageIndex * 100 + chunkIndexInPage,
          total_chunks: 0, // set AFTER the page loop — exact per-page emitted count (M1 fix)
          word_count: endIndex - startIndex,
          page_number: pageNumber, // from the injected marker (Finding 2)
          total_pages: totalPages,
        },
      });

      chunkIndexInPage++;
      // REVIEW FIX (2026-12-16 M1, per-page variant of chunkText): real overlap — advance step is
      // (chunkSize - overlap), break at end-of-text, exact total_chunks. Same OOM safety as chunkText.
      if (endIndex >= words.length) break;
      startIndex = Math.max(endIndex - overlap, startIndex + 1);
    }

    // REVIEW FIX (M1): per-page total_chunks = the ACTUAL chunk count emitted for THIS page.
    for (const c of pageChunks) c.metadata.total_chunks = pageChunks.length;
    chunks.push(...pageChunks);
  }

  return chunks;
}

/** Chunk DOCX text with word-bounded splitting */
function chunkDocxText(docxText: string, chunkSize: number = 300, overlap: number = 50, filePath?: string): DocumentChunk[] {
  // OOM GUARD (same as chunkText): reject overlap >= chunkSize — the while-loop would never terminate.
  if (!Number.isFinite(chunkSize) || chunkSize < 1 || !Number.isFinite(overlap) || overlap < 0 || overlap >= chunkSize) {
    throw new Error(`Invalid chunk parameters: require overlap (${overlap}) in [0, ${chunkSize}) for chunkSize ${chunkSize}`);
  }
  const words = docxText.split(/\s+/);

  if (words.length <= chunkSize) {
    return [{
      id: makeChunkId('docx_chunk', filePath, 0),
      text: docxText,
      metadata: {
        file_path: '', // Set later
        file_name: '', // Set later
        chunk_index: 0,
        total_chunks: 1,
        word_count: words.length,
      },
    }];
  }

  const chunks: DocumentChunk[] = [];
  let startIndex = 0;
  let chunkIndex = 0;

  while (startIndex < words.length) {
    const endIndex = Math.min(startIndex + chunkSize, words.length);
    const chunkTextStr = words.slice(startIndex, endIndex).join(' ');

    chunks.push({
      id: makeChunkId('docx_chunk', filePath, chunkIndex),
      text: chunkTextStr,
      metadata: {
        file_path: '', // Set later
        file_name: '', // Set later
        chunk_index: chunkIndex,
        total_chunks: 0, // set AFTER the loop — exact emitted count (M1 fix)
        word_count: endIndex - startIndex,
      },
    });

    chunkIndex++;
    // REVIEW FIX (2026-12-16 M1): real overlap — advance step (chunkSize - overlap), break at
    // end-of-text, exact total_chunks (same fix + rationale as chunkText above).
    if (endIndex >= words.length) break;
    startIndex = Math.max(endIndex - overlap, startIndex + 1);
  }

  // REVIEW FIX (M1): total_chunks must equal the ACTUAL emitted chunk count.
  for (const c of chunks) c.metadata.total_chunks = chunks.length;

  return chunks;
}

/** Chunk spreadsheet data into row-based chunks with sheet awareness */
function chunkXlsxData(
  sheets: Array<{ name: string; rows: string[] }>,
  chunkSize: number = 100,
  includeSheetNames: boolean = true,
  filePath?: string
): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  let globalIndex = 0;

  for (const sheet of sheets) {
    if (sheet.rows.length === 0) continue;

    // Each row becomes a line in the chunk text
    let startIndex = 0;

    while (startIndex < sheet.rows.length) {
      const endIndex = Math.min(startIndex + chunkSize, sheet.rows.length);
      const rowsSlice = sheet.rows.slice(startIndex, endIndex);
      const prefix = includeSheetNames ? `${sheet.name}: ` : '';
      const chunkTextStr = rowsSlice.map(r => prefix + r).join('\n');

      chunks.push({
        id: makeChunkId('xlsx_chunk', filePath, globalIndex),
        text: chunkTextStr,
        metadata: {
          file_path: '', // Set later
          file_name: '', // Set later
          chunk_index: globalIndex,
          total_chunks: Math.ceil(sheet.rows.length / chunkSize),
          word_count: chunkTextStr.split(/\s+/).length,
          page_number: globalIndex + 1, // Reuse as "chunk number" for consistency
          total_pages: chunks.length + 1,
        },
      });

      globalIndex++;
      startIndex = endIndex;
    }
  }

  return chunks;
}

/** Generate simple TF-IDF-like embeddings for text */
function generateEmbedding(text: string): Float32Array {
  // Simple word frequency-based embedding (dimension: 100)
  const dimensions = 100;
  const embedding = new Float32Array(dimensions);
  
  // Tokenize and hash words to dimensions
  const words = text.toLowerCase().match(/[a-z]+/g) || [];
  const wordSet = new Set(words);
  
  for (const word of wordSet) {
    let hash = 0;
    for (let i = 0; i < word.length; i++) {
      hash = ((hash << 5) - hash) + word.charCodeAt(i);
      hash |= 0; // Convert to 32bit integer
    }
    
    const dimIndex = Math.abs(hash % dimensions);
    embedding[dimIndex] += 1.0 / (word.length + 1); // Weight by inverse length
  }

  // Normalize
  let norm = 0;
  for (let i = 0; i < dimensions; i++) {
    norm += embedding[i] * embedding[i];
  }
  norm = Math.sqrt(norm) || 1;
  
  for (let i = 0; i < dimensions; i++) {
    embedding[i] /= norm;
  }

  return embedding;
}

// ==================== Tool Implementations ====================

// REVIEW FIX (2026-12-16 M4): per-call scan-work ceilings. Previously rag_index_files had NO bound on the
// files scanned / chunks stored per call (a huge tree could balloon the in-memory store unbounded), and
// re-indexing the same path accumulated duplicate entries. Both are now bounded + reported in the envelope.
const MAX_INDEX_FILES_PER_CALL = 500;
const MAX_INDEX_CHUNKS_PER_CALL = 10_000;

// REVIEW FIX (2026-12-16 M2): the rag_index_files schema declared `filePattern` but the directory walk
// ignored it (hard-coded extension allow-list only). filePattern is now honoured as an EXTENSION filter:
// every ".ext" token in the pattern becomes an allowed extension — "*.md" yields exactly ['.md'], and
// brace groups like *.{ts,md} are expanded via a dedicated comma-list scan (the dot precedes the '{',
// so the plain token scan cannot see them). Absent or unrecognised patterns fall back to the historical
// allow-list → fully backwards-compatible.
const DEFAULT_ALLOWED_EXTS = ['.ts', '.js', '.tsx', '.jsx', '.md', '.json', '.yaml', '.yml', '.toml', '.txt'];

// DISCOVERY-FIX (20.12 audit): the indexer walk previously pruned ONLY node_modules/.git —
// dist/build artifacts were walked and INDEXED whenever their extension matched filePattern.
// House 12-dir heavy/junk set (same as the ripgrep tool's exclusions), lowercase comparison.
const RAG_INDEX_EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', '.nuxt', '__pycache__', '.cache', 'vendor', '.vscode', '.idea', '.vs']);

function allowedExtsFromPattern(filePattern: string | undefined): string[] {
  if (!filePattern || typeof filePattern !== 'string' || filePattern.trim() === '') return DEFAULT_ALLOWED_EXTS;
  const exts = new Set<string>();
  // Plain ".ext" tokens: *.md → .md
  const re = /\.([A-Za-z0-9]{1,8})/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(filePattern)) !== null) exts.add('.' + m[1].toLowerCase());
  // Brace groups: *.{md,txt} — the dot sits BEFORE the '{', so the comma list is scanned separately.
  const braceRe = /\.\{([^{}]*)\}/g;
  let b: RegExpExecArray | null;
  while ((b = braceRe.exec(filePattern)) !== null) {
    for (const alt of b[1].split(',')) {
      const t = alt.trim().replace(/^\./, '').toLowerCase();
      if (/^[A-Za-z0-9]{1,8}$/.test(t)) exts.add('.' + t);
    }
  }
  return exts.size > 0 ? Array.from(exts) : DEFAULT_ALLOWED_EXTS;
}

/**
 * Index files in a directory for semantic search.
 */
async function ragIndexFiles({ 
  directoryPath, 
  filePattern,
  batchSize = 10 
}: RagIndexFilesParams): Promise<unknown> {
  try {
    // Validate directory exists
    if (!fs.existsSync(directoryPath)) {
      return { success: false, error: `Directory not found: ${directoryPath}` };
    }

    const store = getSharedStore();
    let indexedCount = 0;
    let skippedCount = 0;
    let replacedFiles = 0;   // M4: files whose previous entries were replaced (re-index dedupe)
    let filesTruncated = false; // M4: more matching files existed than MAX_INDEX_FILES_PER_CALL
    let chunksTruncated = false; // M4: chunk ceiling hit mid-run

    // REVIEW FIX (M2): extension allow-list now derives from the declared filePattern parameter.
    const allowedExts = allowedExtsFromPattern(filePattern);

    // Find files matching pattern
    const findFiles = (dir: string): string[] => {
      let results: string[] = [];
      
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        
        for (const entry of entries) {
          const fullPath = path.join(dir, entry.name);
          
          if (entry.isDirectory()) {
            // DISCOVERY-FIX (20.12 audit): prune the house heavy/junk set, not just node_modules/.git
            if (RAG_INDEX_EXCLUDED_DIRS.has(entry.name.toLowerCase())) continue;
            results = results.concat(findFiles(fullPath));
          } else if (entry.isFile()) {
            // REVIEW FIX (M2): extension checked against the allow-list derived from filePattern
            // (previously a hard-coded list that ignored the declared parameter entirely).
            const ext = path.extname(entry.name).toLowerCase();
            if (allowedExts.includes(ext)) {
              results.push(fullPath);
            }
          }
        }
      } catch (error) {
        console.error(`[AI Toolbox] Could not read directory ${dir}:`, error);
      }
      
      return results;
    };

    const files = findFiles(directoryPath);

    if (files.length === 0) {
      return { success: true, data: { indexedCount: 0, message: 'No matching files found' } };
    }

    // REVIEW FIX (M4): cap scan work per call — only the first MAX_INDEX_FILES_PER_CALL matching files
    // are processed; the ceiling hit is reported via filesTruncated instead of silently dropping files.
    if (files.length > MAX_INDEX_FILES_PER_CALL) {
      filesTruncated = true;
      files.length = MAX_INDEX_FILES_PER_CALL;
    }

    // Process each file
    for (const filePath of files) {
      // REVIEW FIX (M4): chunk ceiling — stop before storing beyond MAX_INDEX_CHUNKS_PER_CALL this call.
      if (indexedCount >= MAX_INDEX_CHUNKS_PER_CALL) {
        chunksTruncated = true;
        break;
      }
      try {
        // REVIEW FIX (2026-12-16 M3): SIZE GATE BEFORE THE READ. The old order called
        // fs.readFileSync first and only then rejected content.length > 1MB — so oversized files were
        // fully allocated into RAM before being skipped. statSync now rejects before any allocation.
        const stats = fs.statSync(filePath);
        if (stats.size > 1024 * 1024) {
          skippedCount++;
          continue;
        }

        const content = fs.readFileSync(filePath, 'utf-8');

        // REVIEW FIX (M4): re-index dedupe — replace any previous entries for this exact path instead
        // of accumulating duplicates (store entries carry metadata.file_path).
        const replaced = store.removeByFilePath(filePath);
        if (replaced > 0) replacedFiles++;

        // Chunk the text (Finding 3: filePath flows into collision-proof chunk ids)
        const chunks = chunkText(content, 500, 50, filePath);

        // Set metadata for each chunk
        chunks.forEach(chunk => {
          chunk.metadata.file_path = filePath;
          chunk.metadata.file_name = path.basename(filePath);
        });

        // Generate embeddings and add to store
        const ids = chunks.map(c => c.id);
        const embeddings = chunks.map(c => generateEmbedding(c.text));

        store.add(chunks);
        store.setEmbeddings(ids, embeddings);

        indexedCount += chunks.length;
      } catch (error) {
        console.error(`[AI Toolbox] Could not index ${filePath}:`, error);
        skippedCount++;
      }

      // Progress callback every batch
      if ((indexedCount + skippedCount) % batchSize === 0) {
        process.stdout.write(`\r[AI Toolbox] Indexed ${(indexedCount + skippedCount)} chunks...`);
      }
    }

    process.stdout.write('\n[AI Toolbox] Indexing complete\n');

    return {
      success: true,
      data: {
        indexedChunks: indexedCount,
        filesProcessed: files.length,
        skippedFiles: skippedCount,
        totalDocuments: store.count,
        directoryPath,
        // REVIEW FIX (M4): dedupe + ceiling reporting
        replacedFiles,
        filesTruncated,
        chunksTruncated,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: `RAG indexing failed: ${message}` };
  }
}

// ==================== Workspace-tree RAG (rag_index_workspace) ====================
// COMPETITIVE (22.12, COMPETITIVE_LOSSES Move 1): flips the workspace-file RAG loss vs Beledarian's
// `rag_local_files`. Differences that make this strictly stronger, all verified from their source:
//   - PERSISTENT index: their side re-embeds every chunk on EVERY query; ours indexes once into the
//     shared store and `rag_query_vector` serves cosine hits without re-embedding.
//   - No fake scores: their degraded fallback returns `{score: 1}` when embeddings are unavailable;
//     our store skips un-embedded entries in search (structural, never a fabricated hit).
//   - .gitignore-aware walk + house 12-dir junk prune + per-call ceilings (same doctrine as the
//     20.12 discovery audit: roots fail loudly, cuts are reported, never silent).

const WORKSPACE_ALLOWED_EXTS = [
  ...DEFAULT_ALLOWED_EXTS,
  '.py', '.go', '.rs', '.c', '.cpp', '.h', '.hpp', '.cs', '.rb', '.php',
  '.html', '.css', '.scss', '.less', '.sql', '.xml', '.ini', '.cfg',
  '.sh', '.bat', '.ps1', '.vue', '.svelte', '.gradle', '.properties',
];

const GITIGNORE_MAX_BYTES = 64 * 1024; // stat gate BEFORE reading a .gitignore (same doctrine as file reads)

interface GitignoreRule {
  regex: RegExp;
  basename: boolean; // pattern contains no '/' → matches at any depth by basename (git semantics)
  negated: boolean;  // leading '!' re-includes
  dirOnly: boolean;  // trailing '/' → directories only
  // REVIEW FIX (22.12 code review #2): anchored patterns (containing '/') resolve relative to the
  // OWNING .gitignore's directory, not the walk root (git semantics). '' = unanchored or root-owned;
  // otherwise '<dirRel>/' and the rule applies only to paths under that prefix.
  prefix: string;
}

/** Compile one .gitignore line to a matcher. Bounded subset: '*' (within segment), '**' (any depth),
 *  '?' (single char), leading '/' anchors to the owning dir, trailing '/' = dir-only. Returns null for unusable lines. */
function gitignorePatternToRegex(pattern: string): { regex: RegExp; basename: boolean; dirOnly: boolean } | null {
  let p = pattern;
  const dirOnly = p.endsWith('/');
  if (dirOnly) p = p.slice(0, -1);
  // REVIEW FIX (22.12 code review round 2): git anchors a leading-'/' pattern to the OWNING
  // .gitignore's directory. Stripping it silently degraded the rule to a BASENAME match (any
  // depth, prefix bypassed) - nested same-name dirs were wrongly ignored. Keep it anchored.
  const leadingSlash = p.startsWith('/');
  p = p.replace(/^\//, '');
  if (p === '') return null;
  const anchored = p.includes('/') || leadingSlash;
  let re = '';
  for (let i = 0; i < p.length; i++) {
    const ch = p[i];
    if (ch === '*') {
      if (p[i + 1] === '*') { re += '.*'; i++; if (p[i + 1] === '/') i++; continue; } // '**/' swallows the separator too
      re += '[^/]*';
      continue;
    }
    if (ch === '?') { re += '[^/]'; continue; }
    re += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  try {
    return { regex: new RegExp('^' + re + '$'), basename: !anchored, dirOnly };
  } catch {
    return null;
  }
}

/** Parse .gitignore content into bounded rules. Malformed lines are skipped, never fatal.
 *  `prefix` stamps the owning directory's rel path so anchored rules resolve against it (fix #2). */
export function parseGitignore(content: string, prefix: string = ''): GitignoreRule[] {
  const rules: GitignoreRule[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    let negated = false;
    let body = line;
    if (body.startsWith('!')) { negated = true; body = body.slice(1); }
    const converted = gitignorePatternToRegex(body);
    if (!converted) continue;
    rules.push({ regex: converted.regex, basename: converted.basename, negated, dirOnly: converted.dirOnly, prefix });
  }
  return rules;
}

/** Last-match-wins ignore verdict for one path (git semantics). `relPosixPath` is relative to the walk root. */
function gitignoreIgnored(rules: GitignoreRule[], relPosixPath: string, isDir: boolean): boolean {
  let ignored = false;
  const base = relPosixPath.split('/').pop() ?? relPosixPath;
  for (const r of rules) {
    if (r.dirOnly && !isDir) continue; // dir-only rules verdict via directory pruning; files inherit by exclusion
    if (r.basename) {
      if (r.regex.test(base)) ignored = !r.negated;
      continue;
    }
    // REVIEW FIX (#2): anchored rules apply ONLY under their owning directory's prefix; the match
    // target is the path relative to that directory (git resolves slashed patterns there).
    if (r.prefix && !relPosixPath.startsWith(r.prefix)) continue;
    const target = r.prefix ? relPosixPath.slice(r.prefix.length) : relPosixPath;
    if (r.regex.test(target)) ignored = !r.negated;
  }
  return ignored;
}

interface WorkspaceWalkResult {
  files: string[];
  // REVIEW FIX (22.12 code review #3 — documented semantics): an ignored DIRECTORY counts once (its
  // contents are never counted individually — pruning happens before descent); ignored FILES count
  // individually. House junk-set dirs are pruned before the gitignore check and never count here.
  ignoredCount: number;
  rulesParsed: number; // total .gitignore rules parsed across the walk (envelope field: gitignoreRules)
}

/** Recursive workspace walk: house junk-dir prune + optional .gitignore rules collected per directory.
 *  Root readdir errors THROW (fail loud — 20.12 discovery doctrine); sub-directory errors stay lenient. */
function walkWorkspace(root: string, opts: { respectGitignore: boolean; allowedExts: string[] }): WorkspaceWalkResult {
  const files: string[] = [];
  let ignoredCount = 0;
  let rulesParsed = 0;

  // REVIEW FIX (22.12 code review #1): rules travel DOWN as an immutable parameter — a .gitignore
  // applies only to its own directory and below (git semantics). The previous shared mutable array
  // leaked a subtree's rules into later-walked siblings and subsequent root entries (silent wrong
  // verdicts: files skipped or indexed incorrectly).
  const walkDir = (dir: string, rel: string, isRoot: boolean, parentRules: GitignoreRule[]): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      if (isRoot) throw error; // root unreadable → loud failure, never a false-green empty result
      console.error(`[AI Toolbox] Could not read directory ${dir}:`, error);
      return;
    }

    // .gitignore in this directory contributes rules for its whole subtree (bounded read)
    let rules = parentRules;
    if (opts.respectGitignore) {
      const giPath = path.join(dir, '.gitignore');
      try {
        const st = fs.statSync(giPath);
        if (st.isFile() && st.size <= GITIGNORE_MAX_BYTES) {
          const local = parseGitignore(fs.readFileSync(giPath, 'utf-8'), rel ? `${rel}/` : '');
          rules = parentRules.concat(local);
          rulesParsed += local.length;
        }
      } catch { /* absent or unreadable — no rules from this directory (lenient, logged elsewhere) */ }
    }

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        // House junk-set prune runs BEFORE the gitignore check — such dirs never count as gitignore-ignored.
        if (RAG_INDEX_EXCLUDED_DIRS.has(entry.name.toLowerCase())) continue;
        if (opts.respectGitignore && gitignoreIgnored(rules, childRel, true)) { ignoredCount++; continue; }
        walkDir(full, childRel, false, rules);
      } else if (entry.isFile()) {
        if (opts.respectGitignore && gitignoreIgnored(rules, childRel, false)) { ignoredCount++; continue; }
        const ext = path.extname(entry.name).toLowerCase();
        if (opts.allowedExts.includes(ext)) files.push(full);
      }
    }
  };

  walkDir(root, '', true, []);
  return { files, ignoredCount, rulesParsed };
}

/**
 * Index the whole workspace tree for semantic search — .gitignore-aware, junk-pruned, bounded.
 * Complements rag_index_files (source/markup allow-list): this tool's default set covers the broader
 * workspace (py/go/rs/html/css/sql/config/...) and its root defaults to the current working directory.
 */
async function ragIndexWorkspace({
  directoryPath,
  filePattern,
  respectGitignore = true,
  maxFileSizeKB = 1024,
}: RagIndexWorkspaceParams): Promise<unknown> {
  try {
    const wd = getWorkingDir();
    const root = directoryPath ? path.resolve(wd, directoryPath) : wd;

    // Discovery doctrine (20.12): a missing/non-dir root fails LOUDLY — never an empty false-green.
    let rootStats: fs.Stats;
    try {
      rootStats = fs.statSync(root);
    } catch {
      return { success: false, error: `Workspace root not found: ${root}` };
    }
    if (!rootStats.isDirectory()) {
      return { success: false, error: `Workspace root is not a directory: ${root}` };
    }

    // Containment (16.12 doctrine): the root must land inside an allowed base (plugin root or current wd).
    if (!validatePath(root, wd)) {
      return { success: false, error: `Workspace root outside allowed bases (plugin root / working dir): ${root}` };
    }

    const allowedExts = filePattern ? allowedExtsFromPattern(filePattern) : WORKSPACE_ALLOWED_EXTS;
    const walk = walkWorkspace(root, { respectGitignore, allowedExts });
    const files = walk.files;

    if (files.length === 0) {
      return {
        success: true,
        data: {
          indexedChunks: 0,
          filesProcessed: 0,
          skippedFiles: 0,
          ignoredByGitignore: walk.ignoredCount,
          gitignoreRules: walk.rulesParsed,
          totalDocuments: getSharedStore().count,
          root,
          respectGitignore,
          message: 'No matching workspace files found',
        },
      };
    }

    const store = getSharedStore();
    let indexedCount = 0;
    let skippedCount = 0;
    let replacedFiles = 0;
    let filesTruncated = false;
    let chunksTruncated = false;

    // Same per-call ceilings as rag_index_files (M4): bounded scan work + bounded store growth, reported.
    if (files.length > MAX_INDEX_FILES_PER_CALL) {
      filesTruncated = true;
      files.length = MAX_INDEX_FILES_PER_CALL;
    }

    const sizeCapBytes = Math.max(1, maxFileSizeKB) * 1024;
    for (const filePath of files) {
      if (indexedCount >= MAX_INDEX_CHUNKS_PER_CALL) {
        chunksTruncated = true;
        break;
      }
      try {
        // SIZE GATE BEFORE THE READ (M3 doctrine): statSync rejects before any allocation.
        const stats = fs.statSync(filePath);
        if (stats.size > sizeCapBytes) {
          skippedCount++;
          continue;
        }

        const content = fs.readFileSync(filePath, 'utf-8');

        // Re-index dedupe (M4): replace previous entries for this exact path.
        const replaced = store.removeByFilePath(filePath);
        if (replaced > 0) replacedFiles++;

        const chunks = chunkText(content, 500, 50, filePath);
        chunks.forEach(chunk => {
          chunk.metadata.file_path = filePath;
          chunk.metadata.file_name = path.basename(filePath);
        });

        const ids = chunks.map(c => c.id);
        const embeddings = chunks.map(c => generateEmbedding(c.text));

        store.add(chunks);
        store.setEmbeddings(ids, embeddings);

        indexedCount += chunks.length;
      } catch (error) {
        console.error(`[AI Toolbox] Could not index workspace file ${filePath}:`, error);
        skippedCount++;
      }
    }

    return {
      success: true,
      data: {
        root,
        indexedChunks: indexedCount,
        filesProcessed: files.length,
        skippedFiles: skippedCount,
        ignoredByGitignore: walk.ignoredCount,
        gitignoreRules: walk.rulesParsed,
        respectGitignore,
        replacedFiles,
        filesTruncated,
        chunksTruncated,
        totalDocuments: store.count,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: `Workspace indexing failed: ${message}` };
  }
}

/**
 * Query the vector index for semantically similar documents.
 */
async function ragQueryVector({ query, topK = 5 }: RagQueryVectorParams): Promise<unknown> {
  try {
    const store = getSharedStore();

    if (store.count === 0) {
      return { success: false, error: 'No documents indexed. Run rag_index_workspace, rag_index_files, rag_index_pdf, rag_index_docx, or rag_index_xlsx first.' };
    }

    // Generate embedding for the query
    const queryEmbedding = generateEmbedding(query);

    // Search the actual vector store
    const results = store.search(queryEmbedding, topK);

    // Calculate average score for confidence note
    const avgScore = results.length > 0 
      ? results.reduce((sum, r) => sum + r.score, 0) / results.length 
      : 0;
    
    let confidenceNote = `Semantic similarity search — ${results.length} result(s) found`;
    if (avgScore >= 0.7) {
      confidenceNote += ' — high relevance';
    } else if (avgScore >= 0.4) {
      confidenceNote += ' — moderate relevance';
    } else {
      confidenceNote += ' — low relevance';
    }

    return {
      success: true,
      data: {
        query,
        topK,
        totalDocuments: store.count,
        results,
        confidence: 'INFERRED' as const, // Semantic similarity = inferred relevance (graphify pattern)
        provenance: 'rag_query_vector' as const,
        note: confidenceNote,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: `RAG query failed: ${message}` };
  }
}

/**
 * Index a PDF file for semantic search by extracting paginated text chunks.
 */
async function ragIndexPdf({ filePath, chunkSize = 300, overlap = 50 }: RagIndexPdfParams): Promise<unknown> {
  try {
    // Validate file exists
    if (!fs.existsSync(filePath)) {
      return { success: false, error: `File not found: ${filePath}` };
    }

    const ext = path.extname(filePath).toLowerCase();
    if (ext !== '.pdf') {
      return { success: false, error: `Only PDF files are supported. Got: ${ext}` };
    }

    // Validate file size (max 100MB to prevent OOM)
    const stats = fs.statSync(filePath);
    const maxSize = 100 * 1024 * 1024; // 100MB
    if (stats.size > maxSize) {
      return { success: false, error: `File too large (${(stats.size / 1024 / 1024).toFixed(1)}MB), max is 100MB` };
    }

    const store = getSharedStore();

    // Load PDF and extract text using pdf-parse (STATIC top-level import — see the import comment at the
    // top of this file: dynamic `await import('pdf-parse')` is unresolvable under plain-jest CJS runs).
    const dataBuffer = fs.readFileSync(filePath);
    // REVIEW FIX (2026-12-16 Finding 2, part 1 — marker injection): the shipped pdf-parse (node_modules/
    // pdf-parse/lib/pdf-parse.js:57,86) HONORS an options.pagerender function, but its default render_page
    // emits no page markers and pages are joined with "\n\n" only (line 90) — so chunkPdfText could never
    // split per page. Inject a real "Page N\n" marker ahead of each page's rendered text. pdf.js page proxies
    // expose pageNumber (bundled pdf.js v1.10.100 worker: `this.pageNumber = pageNumber`); the closure counter
    // is a fallback for renders that lack it. Line-joining replicates pdf-parse's default render_page.
    // REVIEW FIX (Finding 2, part 2 — pooled-Buffer hardening): pdf.js v1.10.100 fails with "bad XRef entry"
    // on small Node Buffers (fs.readFileSync returns pooled slices with byteOffset > 0 for files < ~4KB);
    // verified empirically that wrapping in a Uint8Array parses cleanly. This also fixes rag_index_pdf for
    // all small PDFs, which previously failed outright.
    let renderedPageFallback = 0;
    // 🔹 REVIEW FIX (2026-12-16, FINDING 11): the local 'pdf-parse' declaration (src/types.d.ts) now types the
    // first param as Uint8Array|string per the real pdf.js contract, so the Uint8Array wrapper (the pooled-Buffer
    // fix above) passes WITHOUT the old `as unknown as Buffer` cast — behavior byte-identical.
    const result = await pdfParse(new Uint8Array(dataBuffer), {
      pagerender: (pageData: {
        pageNumber?: number;
        getTextContent: (renderOptions: { normalizeWhitespace: boolean; disableCombineTextItems: boolean }) =>
          Promise<{ items: Array<{ str: string; transform: number[] }> }>;
      }) => {
        renderedPageFallback += 1;
        const pageNumber = typeof pageData.pageNumber === 'number' ? pageData.pageNumber : renderedPageFallback;
        return pageData
          .getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false })
          .then((textContent) => {
            let lastY: number | undefined;
            let text = '';
            for (const item of textContent.items) {
              if (lastY === undefined || lastY === item.transform[5]) {
                text += item.str;
              } else {
                text += '\n' + item.str;
              }
              lastY = item.transform[5];
            }
            return `Page ${pageNumber}\n${text}`;
          });
      },
    });

    console.log(`[AI Toolbox] PDF loaded: ${result.numpages} pages, ${(result.text.length / 1024).toFixed(1)}KB raw text`);

    // Chunk by page with page number metadata (Finding 3: filePath flows into collision-proof chunk ids)
    const chunks = chunkPdfText(result.text, result.numpages, chunkSize, overlap, filePath);

    if (chunks.length === 0) {
      return { success: true, data: { indexedChunks: 0, message: 'PDF contained no extractable text' } };
    }

    // Set metadata for each chunk
    chunks.forEach(chunk => {
      chunk.metadata.file_path = filePath;
      chunk.metadata.file_name = path.basename(filePath);
    });

    // REVIEW FIX (2026-12-16 M4): re-index dedupe — replace previous entries for this path.
    const replacedPreviousChunks = store.removeByFilePath(filePath);

    // Generate embeddings and add to store
    const ids = chunks.map(c => c.id);
    const embeddings = chunks.map(c => generateEmbedding(c.text));

    store.add(chunks);
    store.setEmbeddings(ids, embeddings);

    return {
      success: true,
      data: {
        indexedChunks: chunks.length,
        replacedPreviousChunks,
        totalPages: result.numpages,
        rawTextSizeKB: (result.text.length / 1024).toFixed(1),
        chunkSizeWords: chunkSize,
        overlapWords: overlap,
        totalDocumentsAfterIndexing: store.count,
        filePath,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: `PDF indexing failed: ${message}` };
  }
}


/**
 * Index a DOCX file for semantic search by extracting text via mammoth.
 */
async function ragIndexDocx({ filePath, chunkSize = 300, overlap = 50 }: RagIndexDocxParams): Promise<unknown> {
  try {
    if (!fs.existsSync(filePath)) {
      return { success: false, error: `File not found: ${filePath}` };
    }

    const ext = path.extname(filePath).toLowerCase();
    if (ext !== '.docx') {
      return { success: false, error: `Only DOCX files are supported. Got: ${ext}` };
    }

    // Validate file size (max 50MB)
    const stats = fs.statSync(filePath);
    const maxSize = 50 * 1024 * 1024;
    if (stats.size > maxSize) {
      return { success: false, error: `File too large (${(stats.size / 1024 / 1024).toFixed(1)}MB), max is 50MB` };
    }

    const store = getSharedStore();

    // Load DOCX and extract raw text using mammoth
    const dataBuffer = fs.readFileSync(filePath);
    const mammoth = await import('mammoth');
    const mammothTyped = mammoth as unknown as { extractRawText: (opts: { buffer: Buffer }) => Promise<{ value: string; messages: Array<{ message: string }> }> };
    const result = await mammothTyped.extractRawText({ buffer: dataBuffer });

    console.log(`[AI Toolbox] DOCX loaded: ${(result.value.length / 1024).toFixed(1)}KB text`);

    // Chunk the extracted text (Finding 3: filePath flows into collision-proof chunk ids)
    const chunks = chunkDocxText(result.value, chunkSize, overlap, filePath);

    if (chunks.length === 0) {
      return { success: true, data: { indexedChunks: 0, message: 'DOCX contained no extractable text' } };
    }

    // Set metadata for each chunk
    chunks.forEach(chunk => {
      chunk.metadata.file_path = filePath;
      chunk.metadata.file_name = path.basename(filePath);
    });

    // REVIEW FIX (2026-12-16 M4): re-index dedupe — replace previous entries for this path.
    const replacedPreviousChunks = store.removeByFilePath(filePath);

    // Generate embeddings and add to store
    const ids = chunks.map(c => c.id);
    const embeddings = chunks.map(c => generateEmbedding(c.text));

    store.add(chunks);
    store.setEmbeddings(ids, embeddings);

    return {
      success: true,
      data: {
        indexedChunks: chunks.length,
        replacedPreviousChunks,
        rawTextSizeKB: (result.value.length / 1024).toFixed(1),
        chunkSizeWords: chunkSize,
        overlapWords: overlap,
        totalDocumentsAfterIndexing: store.count,
        filePath,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: `DOCX indexing failed: ${message}` };
  }
}

/**
 * Index an XLS/XLSX spreadsheet for semantic search by extracting row data.
 */
async function ragIndexXlsx({ filePath, chunkSize = 100, includeSheetNames }: RagIndexXlsxParams): Promise<unknown> {
  try {
    if (!fs.existsSync(filePath)) {
      return { success: false, error: `File not found: ${filePath}` };
    }

    const ext = path.extname(filePath).toLowerCase();
    if (ext !== '.xlsx' && ext !== '.xls') {
      // Try to detect format by extension; xls requires xlsx library which may not be installed
      return { success: false, error: `Only XLSX files are supported. Got: ${ext}. For XLS support, install 'xlsx' package.` };
    }

    // Validate file size (max 50MB)
    const stats = fs.statSync(filePath);
    const maxSize = 50 * 1024 * 1024;
    if (stats.size > maxSize) {
      return { success: false, error: `File too large (${(stats.size / 1024 / 1024).toFixed(1)}MB), max is 50MB` };
    }

    const store = getSharedStore();

    // Load XLSX and extract sheet data using xlsx library
    /* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return */
    let xlsx: any;
    try {
      xlsx = await import('xlsx');
    } catch {
      return { success: false, error: `xlsx package not installed. Run: npm install xlsx` };
    }

    const dataBuffer = fs.readFileSync(filePath);
    const workbook = xlsx.read(dataBuffer, { type: 'buffer' });

    // Extract all sheets as arrays of rows (each row is a comma-separated string)
    const sheets: Array<{ name: string; rows: string[] }> = [];
    for (const sheetName of workbook.SheetNames) {
      const sheetData = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1 });
      // Convert each row to a comma-separated string for readability in chunks
      const rows = sheetData.map((row: any[]) => row.map(cell => cell ?? '').join(', ')) as string[];
      sheets.push({ name: sheetName, rows });
    }

    console.log(`[AI Toolbox] XLSX loaded: ${workbook.SheetNames.length} sheets`);

    // Chunk the spreadsheet data (Finding 3: filePath flows into collision-proof chunk ids)
    const chunks = chunkXlsxData(sheets, chunkSize, includeSheetNames ?? true, filePath);

    if (chunks.length === 0) {
      return { success: true, data: { indexedChunks: 0, message: 'XLSX contained no extractable data' } };
    }

    // Set metadata for each chunk
    chunks.forEach(chunk => {
      chunk.metadata.file_path = filePath;
      chunk.metadata.file_name = path.basename(filePath);
    });

    // REVIEW FIX (2026-12-16 M4): re-index dedupe — replace previous entries for this path.
    const replacedPreviousChunks = store.removeByFilePath(filePath);

    // Generate embeddings and add to store
    const ids = chunks.map(c => c.id);
    const embeddings = chunks.map(c => generateEmbedding(c.text));

    store.add(chunks);
    store.setEmbeddings(ids, embeddings);

    return {
      success: true,
      data: {
        indexedChunks: chunks.length,
        replacedPreviousChunks,
        sheetsCount: (workbook.SheetNames as string[]).length,
        sheetNames: workbook.SheetNames as string[],
        chunkSizeRows: chunkSize,
        totalDocumentsAfterIndexing: store.count,
        filePath,
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: `XLSX indexing failed: ${message}` };
  }
}


async function ragClearIndex({ confirm }: RagClearIndexParams): Promise<unknown> {
  if (!confirm) {
    return { success: false, error: 'Confirmation required to clear index' };
  }

  const store = getSharedStore();
  store.clear();

  return {
    success: true,
    data: { message: 'Vector index cleared successfully' },
  };
}

/**
 * Fetch content from a URL and use RAG to find relevant chunks.
 */
async function ragWebContent({ url, query }: RagWebContentParams): Promise<unknown> {
  try {
    // Validate URL
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      return { success: false, error: `Invalid URL: ${url}` };
    }

    const urlCheck = validateUrl(parsedUrl.toString());
    if (!urlCheck.valid) return { success: false, error: urlCheck.error ?? 'URL blocked for security reasons' };

    // Fetch the content with proper headers to avoid bot detection.
    // fetchWithRetry adds per-attempt timeout + exponential backoff (previously raw, unbounded fetch).
    const response = await fetchWithRetry(parsedUrl.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
      },
    }, 3, 1000, validateUrlAsync); // SSRF mode: manual redirects, per-hop validateUrlAsync (CODE_REVIEW #2)

    if (!response.ok) {
      return { success: false, error: `HTTP ${response.status}: ${response.statusText}` };
    }

    // OOM guard (24.08 fix): SOFT cap via streaming read — stops at budget, cancels the socket, and
    // returns PARTIAL content instead of throwing. Hard "Page too large" failures made typical
    // Wikipedia articles (>250k chars of HTML) fail every time AFTER consuming the full allocation;
    // a truncated page still yields usable chunks (same readCappedText pattern as the search engines).
    // Budget halved from 500_000: this was the largest per-call allocator in the plugin, and ~40–60%
    // of Wikipedia HTML is markup that gets stripped below anyway.
    const MAX_RAG_HTML_CHARS = 250_000;
    let content: string;
    content = await readCappedText(response, MAX_RAG_HTML_CHARS);

    // Strip markup BEFORE chunking/embedding (previously raw HTML was chunked as "text" — tag soup
    // consumed the word budget and bestMatch.text returned unreadable markup to the LLM).
    const text = htmlToText(content, { wordwrap: false });
    const truncated = content.length >= MAX_RAG_HTML_CHARS;

    // Chunk the (now clean) text
    const chunks = chunkText(text);
    
    if (chunks.length === 0) {
      return { success: false, error: 'No content could be extracted from URL' };
    }

    // Generate embedding for query and rank all chunks by similarity (top 5 returned — a single
    // chunk is usually too thin for research queries; scores let the LLM weigh relevance).
    const queryEmbedding = generateEmbedding(query);
    const scored: Array<{ chunk: DocumentChunk; score: number }> = [];

    for (const chunk of chunks) {
      const chunkEmbedding = generateEmbedding(chunk.text);
      
      // Calculate cosine similarity
      let dotProduct = 0;
      let normA = 0;
      let normB = 0;
      
      for (let i = 0; i < chunkEmbedding.length; i++) {
        dotProduct += queryEmbedding[i] * chunkEmbedding[i];
        normA += chunkEmbedding[i] * chunkEmbedding[i];
        normB += queryEmbedding[i] * queryEmbedding[i];
      }
      
      const similarity = normA > 0 && normB > 0 
        ? dotProduct / (Math.sqrt(normA) * Math.sqrt(normB)) 
        : 0;

      scored.push({ chunk, score: similarity });
    }

    scored.sort((a, b) => b.score - a.score);
    const topChunks = scored.slice(0, 5).map(({ chunk, score }) => ({
      text: chunk.text,
      score,
      metadata: chunk.metadata,
    }));
    const bestMatch = topChunks[0] ?? null;

    return {
      success: true,
      data: {
        url,
        query,
        totalChunks: chunks.length,
        truncated, // true when the source page exceeded MAX_RAG_HTML_CHARS and was cut mid-stream
        bestMatch, // highest-scoring chunk (topChunks[0]) — key kept for backward compatibility
        chunks: topChunks, // top 5 by score, each { text, score, metadata }
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { success: false, error: `RAG search failed: ${message}` };
  }
}

// ==================== Tool Registration ====================

export function registerRagTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  // rag_index_files tool
  tools.push(tool({
    name: 'rag_index_files',
    description: 'Index files in a directory for semantic search. Supports TypeScript, JavaScript, Markdown, JSON, YAML, and text files.',
    parameters: {
      directoryPath: z.string().describe('Directory path to index'),
      filePattern: z.string().optional().default('*.{ts,js,tsx,jsx,md,json,yaml,yml,toml,txt}').describe('Extension filter: allowed extensions are taken from the ".ext" tokens in the pattern (e.g. "*.md" or "*.{ts,md}"); defaults to the standard source/markup/text set'),
      batchSize: z.number().min(1).max(100).optional().default(10).describe('Batch size for progress reporting'),
    },
    implementation: async (params) => ragIndexFiles(params as RagIndexFilesParams),
  }));

  // rag_index_workspace tool (NEW 22.12 — COMPETITIVE_LOSSES Move 1): workspace-tree semantic indexing.
  tools.push(tool({
    name: 'rag_index_workspace',
    description: 'Index the whole workspace tree for semantic search: broad default file set (source/markup/config/data incl. py, go, rs, html, css, sql), .gitignore-aware walk, house junk-dir pruning, persistent index — query results via rag_query_vector. Bounded per call; roots fail loudly.',
    parameters: {
      directoryPath: z.string().optional().describe('Workspace root to index (default: current working directory; must be inside an allowed base)'),
      filePattern: z.string().optional().describe('Extension filter, e.g. "*.md" or "*.{ts,md}" (default: broad workspace set beyond the source/markup list)'),
      respectGitignore: z.boolean().optional().default(true).describe('Honor .gitignore rules while walking (default: true)'),
      maxFileSizeKB: z.number().min(1).max(10240).optional().default(1024).describe('Per-file size cap in KB, checked before read (default: 1024)'),
    },
    implementation: async (params) => ragIndexWorkspace(params as RagIndexWorkspaceParams),
  }));

  // rag_query_vector tool
  tools.push(tool({
    name: 'rag_query_vector',
    description: 'Query the vector index for semantically similar documents. Returns top-k most relevant chunks.',
    parameters: {
      query: z.string().describe('Search query text'),
      topK: z.number().min(1).max(20).optional().default(5).describe('Number of results to return'),
    },
    implementation: async (params) => ragQueryVector(params as RagQueryVectorParams),
  }));

  // rag_clear_index tool
  tools.push(tool({
    name: 'rag_clear_index',
    description: 'Clear the vector search index. Requires confirmation.',
    parameters: {
      confirm: z.boolean().describe('Set to true to confirm clearing the index'),
    },
    implementation: async (params) => ragClearIndex(params),
  }));

  // rag_web_content tool (NEW)
  tools.push(tool({
    name: 'rag_web_content',
    description: 'Fetch content from a URL, and then use RAG to find and return only the text chunks most relevant to a specific query.',
    parameters: {
      url: z.string().url().describe('The URL to fetch'),
      query: z.string().describe('The search query for relevance matching'),
    },
    implementation: async (params) => ragWebContent(params),
  }));


  // rag_index_pdf tool (NEW) — Index PDF files for semantic search with page-aware chunks
  tools.push(tool({
    name: 'rag_index_pdf',
    description: 'Index a PDF file for semantic search by extracting paginated text chunks. Each chunk preserves its page number for traceable results.',
    parameters: {
      filePath: z.string().describe('Path to the PDF file'),
      chunkSize: z.number().min(50).max(1000).optional().default(300).describe('Words per chunk (default: 300)'),
      overlap: z.number().min(0).max(200).optional().default(50).describe('Overlapping words between chunks (default: 50)'),
    },
    implementation: async (params) => ragIndexPdf(params as RagIndexPdfParams),
  }));


  // rag_index_docx tool (NEW) — Index DOCX files for semantic search using mammoth extraction
  tools.push(tool({
    name: 'rag_index_docx',
    description: 'Index a DOCX file for semantic search by extracting text via mammoth. Chunks are word-bounded with configurable size.',
    parameters: {
      filePath: z.string().describe('Path to the DOCX file'),
      chunkSize: z.number().min(50).max(1000).optional().default(300).describe('Words per chunk (default: 300)'),
      overlap: z.number().min(0).max(200).optional().default(50).describe('Overlapping words between chunks (default: 50)'),
    },
    implementation: async (params) => ragIndexDocx(params as RagIndexDocxParams),
  }));

  // rag_index_xlsx tool (NEW) — Index XLSX spreadsheets for semantic search by extracting row data per sheet
  tools.push(tool({
    name: 'rag_index_xlsx',
    description: 'Index an XLSX spreadsheet for semantic search. Each sheet is chunked into rows with optional sheet-name prefix.',
    parameters: {
      filePath: z.string().describe('Path to the XLSX file'),
      chunkSize: z.number().min(10).max(500).optional().default(100).describe('Rows per chunk (default: 100)'),
      includeSheetNames: z.boolean().optional().default(true).describe('Include sheet name prefix in each row (default: true)'),
    },
    implementation: async (params) => ragIndexXlsx(params as RagIndexXlsxParams),
  }));

  return tools;
}
