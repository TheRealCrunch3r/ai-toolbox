import type { Tool } from '@lmstudio/sdk';
import { tool } from '@lmstudio/sdk';
import { z } from 'zod';
import * as path from 'path';
import type { PluginConfig } from '../config.js';
import { validateSQLQuery } from '../security.js';
import { getWorkingDir } from '../workingDir.js';

// Lazy-load node:sqlite (Node.js 23+). Graceful fallback for older Node versions.
// LINT FIX (16.12): single disable-covered alias for the import() type annotation (consistent-type-imports).
// eslint-disable-next-line @typescript-eslint/consistent-type-imports
type NodeSqliteModule = typeof import('node:sqlite');

let sqliteModule: NodeSqliteModule | null = null;
let sqliteLoadError: string | null = null;

async function getSqlite(): Promise<NodeSqliteModule> {
  if (sqliteModule) return sqliteModule;
  if (sqliteLoadError) throw new Error(sqliteLoadError);

  try {
    // Lazy CJS require — NOT a dynamic import(): the build output is CJS (package.json type:
    // commonjs) and a raw import('node:sqlite') bypasses jest's module registry (verified live
    // 2026-12-16: the mocked module was ignored while the real builtin ran). Same lazy semantics:
    // the builtin loads only on first query; on Node <23 the require throws and we degrade
    // gracefully below.
    // LINT FIX (16.12): require() is deliberate here (comment above — dynamic import() bypasses jest's
    // registry; verified live 2026-12-16). Scoped disable instead of a dynamic import.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    sqliteModule = require('node:sqlite') as NodeSqliteModule;
    return sqliteModule;
  } catch (err) {
    sqliteLoadError = err instanceof Error ? err.message : String(err);
    throw new Error(
      `SQLite is not available (node:sqlite requires Node.js 23+). ` +
      `Original error: ${sqliteLoadError}. ` +
      `Please disable database queries in plugin settings or upgrade Node.`
    );
  }
}

/** Reset sqlite module cache (for testing) */
export function resetSqliteCache(): void {
  sqliteModule = null;
  sqliteLoadError = null;
}

/** Typed params interface */
interface QueryDatabaseParams {
  query: string;
  db_path?: string;
}

// ==================== FINDING 5 FIX (2026-12-16 review): read-only enforcement ====================
// The tool claimed "read-only" but (a) DatabaseSync accepted ANY statement the SQL filter let through and
// (b) ANY SQLite file on the machine could be opened (including other projects' DBs). Two guards below:
//   1. SQL-level: only single SELECT / read-only PRAGMA statements (DatabaseSync's real readOnly option is
//      passed too — verified live on Node v26.13.0: `{ readOnly: true }` makes writes throw "attempt to
//      write a readonly database" — but older runtimes may ignore unknown options, so the SQL guard is the
//      load-bearing layer and the connection flag is defense-in-depth).
//   2. Path-level: db_path must be ':memory:' or resolve INSIDE the current working directory.

/** FINDING 6 FIX (2026-12-16 review): hard cap on rows returned into the tool envelope (was: stmt.all()
 * buffered every row of a potentially huge table into the response). */
export const MAX_RESULT_ROWS = 1000;

/** PRAGMA names that mutate state in at least some forms — rejected in ANY form (conservative). */
const MUTATING_PRAGMAS = new Set([
  'writable_schema', 'journal_mode', 'optimize', 'mmap_size', 'memory_size',
  'cache_size', 'temp_store', 'busy_timeout',
]);

/**
 * SQL-level read-only guard (defense-in-depth over security.ts validateSQLQuery, which is mocked in some
 * suites — this guard lives HERE so it always runs). Throws with a clear reason on anything that is not a
 * single read-only statement. Exported for unit pins (tests/databaseToolsReadOnly.test.ts).
 */
export function assertReadOnlyStatement(query: string): void {
  const trimmed = query.trim();
  const upper = trimmed.toUpperCase();

  // Single statement only — semicolons enable multi-statement injection (trailing ';' also rejected; callers
  // can drop it — mirrors security.ts validateSQLQuery behavior).
  if (trimmed.includes(';')) {
    throw new Error('Only a single SQL statement is allowed (no semicolons)');
  }

  if (upper.startsWith('SELECT')) return;

  if (upper.startsWith('PRAGMA')) {
    // Any assignment form (PRAGMA name = value / PRAGMA name TO value) MUTATES — reject.
    if (/[=]/.test(trimmed) || /\bTO\b/i.test(trimmed)) {
      throw new Error('Read-only tool: PRAGMA statements that assign values are not allowed');
    }
    const m = /^PRAGMA\s+(?:main\.)?([a-z0-9_]+)\b/i.exec(trimmed);
    const name = m ? m[1].toLowerCase() : '';
    if (MUTATING_PRAGMAS.has(name)) {
      throw new Error(`Read-only tool: PRAGMA ${name} can mutate the database and is not allowed`);
    }
    return;
  }

  throw new Error('Read-only tool: only SELECT and read-only PRAGMA statements are allowed');
}

/**
 * Path-level guard (FINDING 5 FIX): ':memory:' passes; anything else must resolve INSIDE the current
 * working directory — no opening arbitrary DB files elsewhere on the machine (other projects' data).
 */
export function resolveDbPath(dbPath: string): string {
  if (dbPath === ':memory:') return ':memory:';
  const base = getWorkingDir();
  const resolved = path.resolve(base, dbPath);
  const rel = path.relative(base, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`db_path must be inside the current working directory (${base}); got: ${dbPath}`);
  }
  return resolved;
}

export function registerDatabaseTools(_config: PluginConfig): Tool[] {
  const tools: Tool[] = [];

  // query_database tool — C7 FIX: Added optional db_path parameter
  tools.push(tool({
    name: 'query_database',
    description: 'Run read-only SQLite queries (single SELECT or read-only PRAGMA). Defaults to in-memory database; a file path must be inside the current working directory. Results are capped at 1000 rows.',
    parameters: {
      query: z.string().describe('SQL query string (single read-only SELECT/PRAGMA only)'),
      db_path: z.string().optional().default(':memory:').describe('Path to the SQLite database file (default: :memory:); must be inside the current working directory'),
    },
    implementation: async ({ query, db_path }: QueryDatabaseParams) => { // C5 FIX: typed params
      try {
        // Security check - use robust SQL validation instead of simple regex matching
        const validated = validateSQLQuery(query);
        if (!validated.valid) {
          return { success: false, error: `Unsafe SQL query detected: ${validated.reason}` };
        }

        // FINDING 5 FIX (2026-12-16 review): SQL-level read-only guard (runs regardless of what
        // validateSQLQuery's implementation allows) + db_path confined to the working directory.
        assertReadOnlyStatement(query);
        const dbFilePath = resolveDbPath(db_path || ':memory:');

        // Lazy-load node:sqlite with graceful fallback
        // FINDING 3 FIX (2026-12-16 review): node:sqlite has NO `open` export (verified live on this
        // Node: exports are Database, DatabaseSync, Statement, StatementSync, Session, constants,
        // backup) — the old `open(...)` threw "open is not a function" on EVERY call. DatabaseSync is
        // the real API: construct → prepare → all → close (same call chain as below, verified live).
        // FINDING 5 FIX: `readOnly: true` verified live on Node v26.13.0 — writes through this
        // connection throw "attempt to write a readonly database". Older runtimes may ignore the
        // option; assertReadOnlyStatement above is the load-bearing layer either way.
        const { DatabaseSync } = await getSqlite();
        const db = new DatabaseSync(dbFilePath, { readOnly: true });

        try {
          const stmt = db.prepare(query);
          // FINDING 6 FIX (2026-12-16 review): hard row cap. Preferred path uses iterate() (row-at-a-time,
          // stops at the cap — no full-table buffering); falls back to all()+slice for runtimes/mocks
          // without iterate(). The envelope reports the cap and whether results were truncated.
          const results: Record<string, unknown>[] = [];
          let truncated = false;
          // Runtime guard: some runtimes/mocks expose all()/run() only — fall back to those.
          if (typeof stmt.iterate === 'function') {
            for (const row of stmt.iterate()) {
              if (results.length >= MAX_RESULT_ROWS) { truncated = true; break; }
              // LINT FIX (16.12): the shim types iterate() as IterableIterator<any> (real API shape);
              // cast at the push site to keep the results array typed.
              results.push(row as Record<string, unknown>);
            }
          } else {
            const all = stmt.all() as Record<string, unknown>[];
            truncated = all.length > MAX_RESULT_ROWS;
            if (truncated) results.push(...all.slice(0, MAX_RESULT_ROWS));
            else results.push(...all);
          }

          return {
            success: true,
            data: {
              query,
              results,
              rowCount: results.length,
              rowLimit: MAX_RESULT_ROWS,
              ...(truncated
                ? { truncated: true, note: `Results truncated to the first ${MAX_RESULT_ROWS} rows — add a narrower WHERE clause or LIMIT to see everything.` }
                : {}),
            },
          };
        } finally {
          db.close();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { success: false, error: `Database query failed: ${message}` };
      }
    },
  }));

  return tools;
}
