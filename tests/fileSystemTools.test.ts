/**
 * Tests for File System Tools
 */

import * as fs from 'fs';
import * as path from 'path';

// Mock fs
jest.mock('fs', () => {
  const actualFs = jest.requireActual('fs');
  return {
    ...actualFs,
    readFileSync: jest.fn().mockReturnValue('file content'),
    writeFileSync: jest.fn(),
    appendFileSync: jest.fn(),
    readdirSync: jest.fn().mockReturnValue([]),
    statSync: jest.fn().mockReturnValue({
      isDirectory: () => false,
      isFile: () => true,
      size: 100,
      birthtime: new Date(),
      mtime: new Date(),
      atime: new Date(),
    } as fs.Stats),
    existsSync: jest.fn().mockReturnValue(true),
    rmSync: jest.fn(),
    unlinkSync: jest.fn(),
    renameSync: jest.fn(),
    copyFileSync: jest.fn(),
    mkdirSync: jest.fn(),
    promises: {
      stat: jest.fn().mockResolvedValue({
        isDirectory: () => false,
        isFile: () => true,
        size: 100,
      } as fs.Stats),
      readFile: jest.fn().mockResolvedValue(Buffer.from('file content')),
      readdir: jest.fn().mockResolvedValue([]),
      writeFile: jest.fn().mockResolvedValue(undefined),
      appendFile: jest.fn().mockResolvedValue(undefined),
      mkdir: jest.fn().mockResolvedValue(undefined),
      rm: jest.fn().mockResolvedValue(undefined),
      unlink: jest.fn().mockResolvedValue(undefined),
      rename: jest.fn().mockResolvedValue(undefined),
      copyFile: jest.fn().mockResolvedValue(undefined),
      access: jest.fn(),
      open: jest.fn(), // 16.12 F7 test: get_file_metadata head-read for >1MB files
    },
  };
});

// Mock security
jest.mock('../src/security', () => ({
  validatePath: jest.fn().mockReturnValue(true),
  isSafeRegex: jest.fn().mockReturnValue(true),
}));

// Mock workingDir
jest.mock('../src/workingDir', () => ({
  getWorkingDir: jest.fn().mockReturnValue('/test/working/dir'),
  setWorkingDir: jest.fn().mockReturnValue(true),
  resolvePath: jest.fn((p: string) => `/test/working/dir/${p}`),
}));

// Mock performanceUtils
jest.mock('../src/performanceUtils', () => ({
  levenshteinSimilarity: jest.fn().mockReturnValue(0.8),
  getCachedFuzzyResults: jest.fn().mockReturnValue(null),
  cacheFuzzyResults: jest.fn(),
  findFilesAsync: jest.fn().mockResolvedValue({ files: ['/test/file.ts'], count: 1 }),
  countTypeScriptFiles: jest.fn().mockResolvedValue(5),
  getAnalysisTimeout: jest.fn().mockReturnValue(30000),
}));

import { registerFileSystemTools } from '../src/tools/fileSystemTools';
import { DEFAULT_CONFIG } from '../src/config';
import { StateManager } from '../src/stateManager';

describe('File System Tools', () => {
  let tools: ReturnType<typeof registerFileSystemTools>;
  let mockFs: jest.Mocked<typeof fs>;

  beforeEach(() => {
    jest.clearAllMocks();
    mockFs = fs as jest.Mocked<typeof fs>;
    const stateManager = new StateManager(DEFAULT_CONFIG);
    tools = registerFileSystemTools(DEFAULT_CONFIG, stateManager);
  });

  test('should register file system tools', () => {
    expect(tools).toBeDefined();
    expect(Array.isArray(tools)).toBe(true);
    expect(tools.length).toBeGreaterThan(0);
  });

  describe('list_directory', () => {
    test('should list directory entries', async () => {
      const tool = tools?.find(t => t.name === 'list_directory');
      (mockFs.promises.readdir as jest.Mock).mockReturnValueOnce([
        { name: 'file.txt', isDirectory: () => false, isFile: () => true } as fs.Dirent,
        { name: 'subdir', isDirectory: () => true, isFile: () => false } as fs.Dirent,
      ]);
      const result = await tool?.implementation({ path: '.' });
      expect((result as any).success).toBe(true);
      expect((result as any).data.length).toBe(2);
    });

    test('should handle directory read error', async () => {
      const tool = tools?.find(t => t.name === 'list_directory');
      (mockFs.promises.readdir as jest.Mock).mockImplementationOnce(() => { throw new Error('EACCES'); });
      const result = await tool?.implementation({ path: '/restricted' });
      expect((result as any).success).toBe(false);
    });
  });

  describe('read_file', () => {
    test('should read file content', async () => {
      const tool = tools?.find(t => t.name === 'read_file');
      const result = await tool?.implementation({ file_name: 'test.txt', max_length: 5000 });
      expect((result as any).success).toBe(true);
    });

    test('should reject file too large (>10MB)', async () => {
      const tool = tools?.find(t => t.name === 'read_file');
      (fs.promises.stat as jest.Mock).mockResolvedValueOnce({ size: 11_000_000 } as fs.Stats);
      const result = await tool?.implementation({ file_name: 'huge.bin' });
      expect((result as any).success).toBe(false);
    });

    test('should reject binary files', async () => {
      const tool = tools?.find(t => t.name === 'read_file');
      (fs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from([0x00, 0x01, 0x02]));
      const result = await tool?.implementation({ file_name: 'binary.exe' });
      expect((result as any).success).toBe(false);
    });
  });

  describe('save_file', () => {
    test('should save single file', async () => {
      const tool = tools?.find(t => t.name === 'save_file');
      const result = await tool?.implementation({ file_name: 'test.txt', content: 'hello' });
      expect((result as any).success).toBe(true);
    });

    test('should save multiple files in batch', async () => {
      const tool = tools?.find(t => t.name === 'save_file');
      const result = await tool?.implementation({
        files: [
          { file_name: 'a.txt', content: 'A' },
          { file_name: 'b.txt', content: 'B' },
        ],
      });
      expect((result as any).success).toBe(true);
    });
  });

  describe('replace_text_in_file', () => {
    test('should replace text', async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('hello world'));
      const result = await tool?.implementation({
        file_name: 'test.txt',
        old_string: 'world',
        new_string: 'universe',
      });
      expect((result as any).success).toBe(true);
    });

    test('should reject when string not found', async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('hello world'));
      const result = await tool?.implementation({
        file_name: 'test.txt',
        old_string: 'notfound',
        new_string: 'replacement',
      });
      expect((result as any).success).toBe(false);
    });
  });

  describe('insert_at_line', () => {
    test('should insert at valid line', async () => {
      const tool = tools?.find(t => t.name === 'insert_at_line');
      // First call: initial content read for splitting. Second call: drift detection read-back.
      (mockFs.promises.readFile as jest.Mock)
        .mockResolvedValueOnce(Buffer.from('line1\nline2\nline3'))  // Initial content
        .mockResolvedValueOnce(Buffer.from('line1\ninserted\nline2\nline3'));  // Post-write verification
      const result = await tool?.implementation({
        file_name: 'test.txt',
        line_number: 2,
        content_to_insert: 'inserted',
      });
      expect((result as any).success).toBe(true);
    });

    test('should reject line out of bounds', async () => {
      const tool = tools?.find(t => t.name === 'insert_at_line');
      (mockFs.promises.readFile as jest.Mock).mockReturnValueOnce(Buffer.from('line1\nline2'));
      const result = await tool?.implementation({
        file_name: 'test.txt',
        line_number: 100,
        content_to_insert: 'nope',
      });
      expect((result as any).success).toBe(false);
    });
  });

  describe('delete_lines_in_file', () => {
    test('should delete single line', async () => {
      const tool = tools?.find(t => t.name === 'delete_lines_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('line1\nline2\nline3'));
      const result = await tool?.implementation({ file_name: 'test.txt', start_line: 2 });
      expect((result as any).success).toBe(true);
    });

    test('should delete line range', async () => {
      const tool = tools?.find(t => t.name === 'delete_lines_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('line1\nline2\nline3\nline4'));
      const result = await tool?.implementation({
        file_name: 'test.txt',
        start_line: 2,
        end_line: 3,
      });
      expect((result as any).success).toBe(true);
    });
  });

  describe('make_directory', () => {
    test('should create directory', async () => {
      const tool = tools?.find(t => t.name === 'make_directory');
      const result = await tool?.implementation({ directory_name: 'newdir' });
      expect((result as any).success).toBe(true);
    });

    test('should handle error', async () => {
      const tool = tools?.find(t => t.name === 'make_directory');
      (mockFs.promises.mkdir as jest.Mock).mockImplementationOnce(() => { throw new Error('EEXIST'); });
      const result = await tool?.implementation({ directory_name: 'existing' });
      expect((result as any).success).toBe(false);
    });
  });

  describe('delete_path', () => {
    test('should delete file', async () => {
      const tool = tools?.find(t => t.name === 'delete_path');
      mockFs.statSync.mockReturnValueOnce({ isDirectory: () => false, isFile: () => true } as fs.Stats);
      const result = await tool?.implementation({ path: 'file.txt' });
      expect((result as any).success).toBe(true);
    });

    test('should delete directory recursively', async () => {
      const tool = tools?.find(t => t.name === 'delete_path');
      mockFs.statSync.mockReturnValueOnce({ isDirectory: () => true, isFile: () => false } as fs.Stats);
      const result = await tool?.implementation({ path: 'dir' });
      expect((result as any).success).toBe(true);
    });
  });

  describe('delete_files_by_pattern', () => {
    test('should delete matching files', async () => {
      const tool = tools?.find(t => t.name === 'delete_files_by_pattern');
      mockFs.readdirSync.mockReturnValueOnce(['test.log', 'app.log', 'index.ts']);
      const result = await tool?.implementation({ pattern: '\\.log$' });
      expect((result as any).success).toBe(true);
    });
  });

  describe('change_directory', () => {
    test('should change directory', async () => {
      const tool = tools?.find(t => t.name === 'change_directory');
      (fs.promises.stat as jest.Mock).mockResolvedValueOnce({ isDirectory: () => true } as fs.Stats);
      const result = await tool?.implementation({ directory: '/test/dir' });
      expect((result as any).success).toBe(true);
    });

    test('should reject non-directory path', async () => {
      const tool = tools?.find(t => t.name === 'change_directory');
      (fs.promises.stat as jest.Mock).mockResolvedValueOnce({ isDirectory: () => false } as fs.Stats);
      const result = await tool?.implementation({ directory: '/test/file.txt' });
      expect((result as any).success).toBe(false);
    });
  });

  describe('get_file_metadata', () => {
    test('should return file stats', async () => {
      const tool = tools?.find(t => t.name === 'get_file_metadata');
      mockFs.statSync.mockReturnValueOnce({
        size: 1024,
        birthtime: new Date('2024-01-01'),
        mtime: new Date('2024-06-01'),
        atime: new Date('2024-06-10'),
        isDirectory: () => false,
        isFile: () => true,
      } as fs.Stats);
      const result = await tool?.implementation({ path: 'test.txt' });
      expect((result as any).success).toBe(true);
    });
  });

  describe('find_files', () => {
    test('should find files by pattern', async () => {
      const tool = tools?.find(t => t.name === 'find_files');
      const result = await tool?.implementation({ pattern: 'test', max_depth: 5 });
      expect((result as any).success).toBe(true);
    });
  });

  describe('fuzzy_find_local_files', () => {
    test('should search with fuzzy matching', async () => {
      const tool = tools?.find(t => t.name === 'fuzzy_find_local_files');
      const result = await tool?.implementation({ query: 'config', max_results: 5 });
      expect((result as any).success).toBe(true);
    });
  });

  // ==================== 21.09 EOL-FIX ====================
  describe('detectLineEndings (unit)', () => {
    const { detectLineEndings } = require('../src/tools/fileSystemTools');
    test("classifies uniform CRLF", () => expect(detectLineEndings('a\r\nb\r\nc')).toBe('crlf'));
    test("classifies pure LF (incl. empty string)", () => {
      expect(detectLineEndings('a\nb\nc')).toBe('lf');
      expect(detectLineEndings('')).toBe('lf');
    });
    test('classifies mixed endings', () => {
      expect(detectLineEndings('a\r\nb\nc')).toBe('mixed');
      expect(detectLineEndings('a\nb\r\nc')).toBe('mixed');
    });
  });

  describe('replace_text_in_file — EOL round-trip (21.09 EOL-FIX)', () => {
    /** Content actually handed to atomicWriteFile (writeFile call for the '.tmp' path). */
    function writtenContent(): string {
      const writeSpy = mockFs.promises.writeFile as jest.Mock;
      const call = writeSpy.mock.calls.find((c) => String(c[0]).endsWith('.tmp'));
      return call ? String(call[1]) : '<nothing written>';
    }

    test('uniform CRLF file: replacement keeps every line ending CRLF', async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('alpha\r\nbeta\r\ngamma'));
      const result: any = await tool?.implementation({ file_name: 'eol1.txt', old_string: 'beta', new_string: 'BETA' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('alpha\r\nBETA\r\ngamma');
    });

    test('mixed-EOL file: bare-LF lines are NOT flipped to CRLF (regression for silent corruption)', async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      // 'beta' sits on a bare-LF line; the old boolean logic (any-CRLF-in-file) rewrote it to CRLF.
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('alpha\r\nbeta\ngamma'));
      const result: any = await tool?.implementation({ file_name: 'eol2.txt', old_string: 'beta', new_string: 'BETA' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('alpha\r\nBETA\ngamma'); // byte-exact outside the replaced range
    });

    test('pure LF file stays pure LF and CRLF in old/new strings still matches', async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('alpha\nbeta\ngamma'));
      // Model pasted a snippet with CRLF endings — normalization must still find it, output stays LF.
      const result: any = await tool?.implementation({ file_name: 'eol3.txt', old_string: 'alpha\r\nbeta', new_string: 'X' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('X\ngamma');
    });

    test("normalize_line_endings:false stays raw (pre-existing contract)", async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('alpha\nbeta'));
      const result: any = await tool?.implementation({ file_name: 'eol4.txt', old_string: 'alpha\r\nbeta', new_string: 'X', normalize_line_endings: false });
      expect(result.success).toBe(false); // raw \r\n does not exist in an LF file
    });
  });

  describe('get_file_metadata — EOL/BOM reporting (21.09 EOL-FIX)', () => {
    test('reports eol + bom for CRLF-with-BOM files', async () => {
      const tool = tools?.find(t => t.name === 'get_file_metadata');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('\uFEFFalpha\r\nbeta'));
      const result: any = await tool?.implementation({ path: 'meta1.txt' });
      expect(result.success).toBe(true);
      expect(result.data.eol).toBe('crlf');
      expect(result.data.bom).toBe(true);
    });

    test('reports eol + bom:false for pure LF files without BOM', async () => {
      const tool = tools?.find(t => t.name === 'get_file_metadata');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('alpha\nbeta'));
      const result: any = await tool?.implementation({ path: 'meta2.txt' });
      expect(result.success).toBe(true);
      expect(result.data.eol).toBe('lf');
      expect(result.data.bom).toBe(false);
    });

    test('reports eol:"mixed" for mixed-ending files', async () => {
      const tool = tools?.find(t => t.name === 'get_file_metadata');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('alpha\r\nbeta\ngamma'));
      const result: any = await tool?.implementation({ path: 'meta3.txt' });
      expect(result.success).toBe(true);
      expect(result.data.eol).toBe('mixed');
    });

    test('survives an unreadable file (stats still reported, no eol/bom keys)', async () => {
      const tool = tools?.find(t => t.name === 'get_file_metadata');
      (mockFs.promises.readFile as jest.Mock).mockImplementationOnce(() => Promise.reject(new Error('EACCES')));
      const result: any = await tool?.implementation({ path: 'meta4.txt' });
      expect(result.success).toBe(true);
      expect(result.data.size).toBe(100);
      expect(result.data.eol).toBeUndefined();
      expect(result.data.bom).toBeUndefined();
    });
  });

  // ==================== 2026-12-16 REVIEW FIX (FINDING 1) — file_diff OOM guards ====================
  describe('file_diff — size cap + LCS cell budget (REVIEW FIX FINDING 1)', () => {
    test('produces a unified diff for normal files (unchanged algorithm/output)', async () => {
      const tool = tools?.find(t => t.name === 'file_diff');
      // file_diff reads with 'utf-8' → the mock must resolve STRINGS (the real fs honors the encoding arg)
      (mockFs.promises.readFile as jest.Mock)
        .mockResolvedValueOnce('alpha\nbeta\ngamma')
        .mockResolvedValueOnce('alpha\nBETA\ngamma');
      const result: any = await tool?.implementation({ file_a: 'a.txt', file_b: 'b.txt' });
      expect(result.success).toBe(true);
      expect(typeof result.data.diff).toBe('string');
      expect(result.data.diff).toContain('-beta');
      expect(result.data.diff).toContain('+BETA');
      expect(result.data.files).toEqual(['a.txt', 'b.txt']);
    });

    test('rejects an oversize file A (>10MB) BEFORE reading it', async () => {
      const tool = tools?.find(t => t.name === 'file_diff');
      (mockFs.promises.stat as jest.Mock).mockResolvedValueOnce({ size: 11_000_000 } as fs.Stats);
      const result: any = await tool?.implementation({ file_a: 'huge.txt', file_b: 'b.txt' });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/too large/i);
      expect(result.error).toMatch(/10MB/);
      // stat gate fires BEFORE the read — the whole file must never be loaded into memory
      expect(mockFs.promises.readFile).not.toHaveBeenCalled();
    });

    test('rejects an oversize file B (>10MB)', async () => {
      const tool = tools?.find(t => t.name === 'file_diff');
      (mockFs.promises.stat as jest.Mock)
        .mockResolvedValueOnce({ size: 100 } as fs.Stats)        // file A fine
        .mockResolvedValueOnce({ size: 12_500_000 } as fs.Stats); // file B oversize
      const result: any = await tool?.implementation({ file_a: 'a.txt', file_b: 'huge.txt' });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/too large/i);
      expect(mockFs.promises.readFile).not.toHaveBeenCalled();
    });

    test('aborts on the LCS cell budget BEFORE allocating the matrix (many small lines)', async () => {
      const tool = tools?.find(t => t.name === 'file_diff');
      // 6001-line files (stat stays small — this pins the LINE-count gate independently of the byte gate):
      // (6001+1)×(6001+1) ≈ 36M cells > 25M budget → standard error envelope, no matrix allocated.
      const bigA = 'a\n'.repeat(6000);
      const bigB = 'b\n'.repeat(6000);
      (mockFs.promises.readFile as jest.Mock)
        .mockResolvedValueOnce(bigA)
        .mockResolvedValueOnce(bigB);
      const result: any = await tool?.implementation({ file_a: 'biga.txt', file_b: 'bigb.txt' });
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/too large/i);
      expect(result.error).toMatch(/budget/i);
    });

    test('a diff within the cell budget still succeeds (gate is not over-restrictive)', async () => {
      const tool = tools?.find(t => t.name === 'file_diff');
      // 1001×1001 = ~1M cells — far below the 25M budget → full diff runs.
      const linesA = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n');
      const linesB = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n') + '\nextra';
      (mockFs.promises.readFile as jest.Mock)
        .mockResolvedValueOnce(linesA)
        .mockResolvedValueOnce(linesB);
      const result: any = await tool?.implementation({ file_a: 'a.txt', file_b: 'b.txt' });
      expect(result.success).toBe(true);
      expect(result.data.diff).toContain('+extra');
    });
  });

  // ==================== 16.12 MEDIUM-FIX REGRESSIONS (fileSystemTools findings F1/F2/F3/F5/F7) ====================
  describe('16.12 review fixes — EOL-accurate inserts, identity splice, overlap, scan bound, metadata cap', () => {
    /** Content actually handed to atomicWriteFile (the writeFile call for the '.tmp' path). */
    function writtenContent(): string {
      const writeSpy = mockFs.promises.writeFile as jest.Mock;
      const call = writeSpy.mock.calls.find((c) => String(c[0]).endsWith('.tmp'));
      return call ? String(call[1]) : '<nothing written>';
    }

    // ---- F1: mixed-EOL insert_at_line — the old boolean split merged "m2\nm3" into one line ----
    test('insert_at_line on mixed-EOL file addresses the TRUE line (old split mis-placed the insert)', async () => {
      const tool = tools?.find(t => t.name === 'insert_at_line');
      // Old model: split('\r\n') → ["m1", "m2\nm3", ""] — insert at line 3 landed AFTER m3 (at the phantom).
      (mockFs.promises.readFile as jest.Mock)
        .mockResolvedValueOnce(Buffer.from('m1\r\nm2\nm3\r\n'))
        .mockResolvedValueOnce(Buffer.from('m1\r\nm2\nNEW\nm3\r\n')); // post-write drift read-back
      const result: any = await tool?.implementation({ file_name: 'mix.txt', line_number: 3, content_to_insert: 'NEW' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('m1\r\nm2\nNEW\nm3\r\n'); // NEW sits before m3; every original terminator untouched
    });

    test('insert_at_line: mixed-EOL file exposes its TRUE line count (no false out-of-bounds)', async () => {
      const tool = tools?.find(t => t.name === 'insert_at_line');
      // 4 real lines (m1, m2, m3 + trailing phantom); old model counted 3 and rejected line 5.
      (mockFs.promises.readFile as jest.Mock)
        .mockResolvedValueOnce(Buffer.from('m1\r\nm2\nm3\r\n'))
        .mockResolvedValueOnce(Buffer.from('m1\r\nm2\nm3\r\n\r\nNEW'));
      const result: any = await tool?.implementation({ file_name: 'mix2.txt', line_number: 5, content_to_insert: 'NEW' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('m1\r\nm2\nm3\r\n\r\nNEW'); // append-at-end quirk preserved byte-exact
    });

    // ---- F1: mixed-EOL line_operations insert + post-write check with the same model ----
    test('line_operations insert on mixed-EOL file keeps every line distinct (post-write check agrees)', async () => {
      const tool = tools?.find(t => t.name === 'line_operations');
      (mockFs.promises.readFile as jest.Mock)
        .mockResolvedValueOnce(Buffer.from('m1\r\nm2\nm3\r\n'))
        .mockResolvedValueOnce(Buffer.from('m1\r\nm2\nNEW\nm3\r\n'));
      const result: any = await tool?.implementation({ file_name: 'mix3.txt', operation: 'insert', target_line: 3, content: 'NEW' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('m1\r\nm2\nNEW\nm3\r\n');
    });

    // ---- F2: identity splice must re-insert the RAW matched slice, not the parameter ----
    test('identity splice on LF file: CRLF-carrying old/new strings do NOT inject CRs', async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('alpha\nbeta'));
      const result: any = await tool?.implementation({ file_name: 'id1.txt', old_string: 'alpha\r\nbeta', new_string: 'alpha\r\nbeta' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('alpha\nbeta'); // raw slice wins over the CRLF-carrying parameter
    });

    test('identity splice on mixed file: raw slice keeps the LF line LF (no CR injected)', async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('x\r\ny\nz'));
      const result: any = await tool?.implementation({ file_name: 'id2.txt', old_string: 'y\r\nz', new_string: 'y\r\nz' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('x\r\ny\nz');
    });

    // ---- F3: global replace must advance PAST the whole match (no overlapping self-matches) ----
    test('overlapping self-matches replace once, non-overlapping — consistent with CRLF branch + count', async () => {
      const tool = tools?.find(t => t.name === 'replace_text_in_file');
      (mockFs.promises.readFile as jest.Mock).mockResolvedValueOnce(Buffer.from('aaa'));
      const result: any = await tool?.implementation({ file_name: 'ovl.txt', old_string: 'aa', new_string: 'X' });
      expect(result.success).toBe(true);
      expect(writtenContent()).toBe('Xa'); // old idx+1 advance yielded "X" (overlap) while count said 1
      expect(result.data.replacements).toBe(1);
    });

    // ---- F4: drift end-shift — covered by the updated pins in tests/lineOpsCrlf.test.ts ----

    // ---- F5: max_files must bound the SCAN, not just matching files ----
    test('find_replace_all max_files bounds the scan: non-matching files consume the budget', async () => {
      const tool = tools?.find(t => t.name === 'find_replace_all');
      // 5 files, NONE matching; max_files=2 → at most 2 files may be read (was 5 before the fix).
      (mockFs.promises.readdir as jest.Mock).mockResolvedValue([
        { name: 'a.txt', isDirectory: () => false, isFile: () => true } as fs.Dirent,
        { name: 'b.txt', isDirectory: () => false, isFile: () => true } as fs.Dirent,
        { name: 'c.txt', isDirectory: () => false, isFile: () => true } as fs.Dirent,
        { name: 'd.txt', isDirectory: () => false, isFile: () => true } as fs.Dirent,
        { name: 'e.txt', isDirectory: () => false, isFile: () => true } as fs.Dirent,
      ]);
      (mockFs.promises.readFile as jest.Mock).mockResolvedValue(Buffer.from('no match here'));
      const result: any = await tool?.implementation({ directory: '.', pattern: 'ZZZQ', dry_run: true, max_files: 2 });
      expect(result.success).toBe(true);
      expect(result.data.totalMatches).toBe(0);
      expect((mockFs.promises.readFile as jest.Mock).mock.calls.length).toBeLessThanOrEqual(2);
    });

    // ---- F7: get_file_metadata must never read an uncapped file ----
    test('get_file_metadata on >1MB file: stats + BOM-only head read, NO full-content read', async () => {
      const tool = tools?.find(t => t.name === 'get_file_metadata');
      (mockFs.promises.stat as jest.Mock).mockResolvedValueOnce({
        isDirectory: () => false, isFile: () => true, size: 2_000_000,
        birthtime: new Date(), mtime: new Date(), atime: new Date(),
      } as fs.Stats);
      (mockFs.promises.open as jest.Mock).mockResolvedValue({
        read: jest.fn().mockImplementation(async (buf: Buffer) => {
          buf[0] = 0xEF; buf[1] = 0xBB; buf[2] = 0xBF;
          return { bytes: 3, buffer: buf };
        }),
        close: jest.fn().mockResolvedValue(undefined),
      });
      const result: any = await tool?.implementation({ path: 'big.txt' });
      expect(result.success).toBe(true);
      expect(result.data.size).toBe(2_000_000);
      expect(mockFs.promises.readFile).not.toHaveBeenCalled(); // the uncapped read is gone
      expect(result.data.bom).toBe(true);                       // BOM still detected from the head read
      expect(result.data.eol).toBeUndefined();                  // EOL skipped beyond the 1MB budget (not guessed)
    });
  });
});
