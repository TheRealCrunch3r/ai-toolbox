/**
 * FINDING 5 + 6 FIX (2026-12-16 review) regression pins: query_database read-only enforcement,
 * db_path confinement, and the 1000-row envelope cap.
 *
 * Before the fix: (a) the "read-only" claim was unenforced beyond security.ts's keyword filter — mutating
 * statements and mutating PRAGMAs (writable_schema, journal_mode=…) could run, and ANY SQLite file on the
 * machine could be opened; (b) stmt.all() returned EVERY row of a huge table into the envelope.
 *
 * The High-round wiring (DatabaseSync + lazy require() + types.d.ts shim) is kept intact — this suite
 * mocks node:sqlite the same way tests/databaseTools.test.ts does and drives the REAL guard code.
 */

jest.mock('node:sqlite', () => ({
  DatabaseSync: jest.fn(),
}));

// Mock security to always-valid so ONLY the new databaseTools-level guards are under test here.
jest.mock('../src/security', () => ({
  validateSQLQuery: jest.fn().mockImplementation(() => ({ valid: true })),
}));

jest.mock('../src/workingDir', () => ({
  getWorkingDir: jest.fn(),
}));

import { registerDatabaseTools, resetSqliteCache, MAX_RESULT_ROWS, assertReadOnlyStatement, resolveDbPath } from '../src/tools/databaseTools';
import { getWorkingDir } from '../src/workingDir';
import { DEFAULT_CONFIG } from '../src/config';
import * as path from 'path';
import * as os from 'os';

const { DatabaseSync } = require('node:sqlite') as { DatabaseSync: jest.Mock };
const mockedGetWorkingDir = getWorkingDir as jest.Mock;

/** Default healthy mock: one row, no iterate (exercises the all()+slice fallback path). */
function mockHealthyDb(rows: Array<Record<string, unknown>> = [{ id: 1 }]): void {
  (DatabaseSync as jest.Mock).mockImplementation(() => ({
    prepare: jest.fn().mockReturnValue({
      all: jest.fn().mockReturnValue(rows),
      run: jest.fn().mockReturnValue({ changes: 0, lastInsertRowid: 0 }),
    }),
    close: jest.fn(),
  }));
}

describe('query_database read-only + db_path + row cap (FINDING 5/6)', () => {
  let tools: ReturnType<typeof registerDatabaseTools>;
  let workDir: string;

  const callImpl = (params: Record<string, unknown>): Promise<any> =>
    (tools.find(t => t.name === 'query_database')!.implementation as (p: unknown) => Promise<any>)(params);

  beforeEach(() => {
    jest.clearAllMocks();
    resetSqliteCache();
    workDir = path.join(os.tmpdir(), `ai-toolbox-db-pin-${Date.now()}`);
    mockedGetWorkingDir.mockReturnValue(workDir);
    mockHealthyDb();
    tools = registerDatabaseTools(DEFAULT_CONFIG);
  });

  // ── FINDING 5: connection-level read-only ──
  test('opens the connection with readOnly: true (Node v26 enforces it live)', async () => {
    const result = await callImpl({ query: 'SELECT 1' });
    expect(result.success).toBe(true);
    expect(DatabaseSync).toHaveBeenCalledWith(':memory:', expect.objectContaining({ readOnly: true }));
  });

  // ── FINDING 5: db_path confinement ──
  test(':memory: is always allowed', async () => {
    const result = await callImpl({ query: 'SELECT 1', db_path: ':memory:' });
    expect(result.success).toBe(true);
    expect(DatabaseSync).toHaveBeenCalledWith(':memory:', expect.anything());
  });

  test('a db_path INSIDE the working directory is allowed', async () => {
    const result = await callImpl({ query: 'SELECT 1', db_path: path.join(workDir, 'data.db') });
    expect(result.success).toBe(true);
    expect(DatabaseSync).toHaveBeenCalledWith(path.join(workDir, 'data.db'), expect.objectContaining({ readOnly: true }));
  });

  test('a db_path OUTSIDE the working directory is rejected', async () => {
    const outside = path.join(os.tmpdir(), `other-project-${Date.now()}.sqlite`);
    const result = await callImpl({ query: 'SELECT 1', db_path: outside });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/inside the current working directory/);
    expect(DatabaseSync).not.toHaveBeenCalled();
  });

  test('a traversing db_path (..\\outside.sqlite) is rejected', async () => {
    const result = await callImpl({ query: 'SELECT 1', db_path: path.join(workDir, '..', 'outside.sqlite') });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/inside the current working directory/);
    expect(DatabaseSync).not.toHaveBeenCalled();
  });

  // ── FINDING 5: SQL-level guard ──
  test.each([
    ['PRAGMA journal_mode=wal', /PRAGMA/],            // assignment form mutates
    ['PRAGMA writable_schema=ON', /PRAGMA/],          // the review's named mutating PRAGMA
    ['PRAGMA journal_mode', /PRAGMA/],                // named mutating PRAGMA, even in read form (conservative)
    ['ATTACH DATABASE "x" AS y', /read-only/i],       // not SELECT/PRAGMA at all
    ['VACUUM', /read-only/i],
    ['SELECT 1; SELECT 2', /single SQL statement/i],  // multi-statement injection
    ['SELECT 1; DROP TABLE t', /single SQL statement/i],
  ])('rejects mutating/unsafe statement: %s', async (query, pattern) => {
    const result = await callImpl({ query });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(pattern);
  });

  test('read PRAGMAs and SELECTs still pass the guard', async () => {
    expect(() => assertReadOnlyStatement('SELECT * FROM users')).not.toThrow();
    expect(() => assertReadOnlyStatement('PRAGMA table_info(users)')).not.toThrow();
    expect(() => assertReadOnlyStatement('PRAGMA database_list')).not.toThrow();
    expect(() => assertReadOnlyStatement('PRAGMA main.table_info(users)')).not.toThrow();
  });

  test('resolveDbPath unit: :memory: passes, inside passes, outside throws', () => {
    expect(resolveDbPath(':memory:')).toBe(':memory:');
    expect(resolveDbPath('data.db')).toBe(path.join(workDir, 'data.db'));
    expect(() => resolveDbPath('/definitely/elsewhere/db.sqlite')).toThrow(/inside the current working directory/);
  });

  // ── FINDING 6: row cap ──
  test('results are capped at MAX_RESULT_ROWS with a truncation note (all() fallback path)', async () => {
    const many = Array.from({ length: MAX_RESULT_ROWS + 500 }, (_, i) => ({ id: i }));
    mockHealthyDb(many);
    const result = await callImpl({ query: 'SELECT * FROM huge' });
    expect(result.success).toBe(true);
    expect(result.data.results).toHaveLength(MAX_RESULT_ROWS);
    expect(result.data.rowCount).toBe(MAX_RESULT_ROWS);
    expect(result.data.rowLimit).toBe(MAX_RESULT_ROWS);
    expect(result.data.truncated).toBe(true);
    expect(result.data.note).toMatch(/truncated/i);
  });

  test('iterate() path also stops at the cap (row-at-a-time, no full buffering)', async () => {
    (DatabaseSync as jest.Mock).mockImplementation(() => ({
      prepare: jest.fn().mockReturnValue({
        iterate: function* () {
          for (let i = 0; i < MAX_RESULT_ROWS + 10; i++) yield { id: i };
        },
        all: jest.fn(),
      }),
      close: jest.fn(),
    }));
    const result = await callImpl({ query: 'SELECT * FROM huge' });
    expect(result.success).toBe(true);
    expect(result.data.results).toHaveLength(MAX_RESULT_ROWS);
    expect(result.data.truncated).toBe(true);
  });

  test('small result sets are untouched (no truncation fields)', async () => {
    mockHealthyDb([{ id: 1 }, { id: 2 }]);
    const result = await callImpl({ query: 'SELECT * FROM small' });
    expect(result.success).toBe(true);
    expect(result.data.results).toEqual([{ id: 1 }, { id: 2 }]);
    expect(result.data.truncated).toBeUndefined();
    expect(result.data.note).toBeUndefined();
  });
});