/**
 * FINDING 3 FIX (2026-12-16 review) regression pins: create_backup size caps.
 *
 * Before the fix, create_backup buffered the ENTIRE backup tree in RAM with no ceiling — a large working
 * directory could exhaust memory. The fix enforces a per-file cap and a total cap (BACKUP_SIZE_LIMITS,
 * exported mutable so these tests lower it instead of writing 100+ MiB fixtures) and returns a clear
 * error naming the offending file / the cap. The High-round basename-only destination guard is pinned
 * separately in tests/createBackupGuard.test.ts (kept green).
 */

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { registerBackupTools, BACKUP_SIZE_LIMITS } from '../src/tools/backupTools';
import { DEFAULT_CONFIG } from '../src/config';

describe('create_backup size caps (FINDING 3)', () => {
  const tools = registerBackupTools(DEFAULT_CONFIG);
  const create = tools.find(t => t.name === 'create_backup');
  let tmpBase: string;

  const savedLimits = { ...BACKUP_SIZE_LIMITS };

  beforeEach(async () => {
    tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-toolbox-cap-pin-'));
  });

  afterEach(async () => {
    Object.assign(BACKUP_SIZE_LIMITS, savedLimits); // restore caps for every later suite
    await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
  });

  test('a file over the per-file cap fails with a clear error (and writes no zip)', async () => {
    BACKUP_SIZE_LIMITS.maxFileBytes = 16; // lower the cap — no 100 MiB fixture needed
    await fs.writeFile(path.join(tmpBase, 'big.log'), 'x'.repeat(64), 'utf-8');

    const result = await create!.implementation({ confirm: true, targetDirectory: tmpBase });
    expect((result as any).success).toBe(false);
    expect((result as any).error).toMatch(/per-file backup cap \(16 bytes\)/);
    expect((result as any).error).toContain('big.log');

    // No archive (or temp archive) may have been produced.
    const backupDir = path.join(tmpBase, '.ai_toolbox_backups');
    const files = await fs.readdir(backupDir).catch(() => []);
    expect(files).toHaveLength(0);
  });

  test('a tree over the total cap fails with a clear error', async () => {
    BACKUP_SIZE_LIMITS.maxFileBytes = 1024 * 1024; // per-file fine...
    BACKUP_SIZE_LIMITS.maxTotalBytes = 24;         // ...but two 16-byte files blow the total cap
    await fs.writeFile(path.join(tmpBase, 'a.txt'), 'a'.repeat(16), 'utf-8');
    await fs.writeFile(path.join(tmpBase, 'b.txt'), 'b'.repeat(16), 'utf-8');

    const result = await create!.implementation({ confirm: true, targetDirectory: tmpBase });
    expect((result as any).success).toBe(false);
    expect((result as any).error).toMatch(/total size cap \(24 bytes uncompressed\)/);
  });

  test('a small tree still backs up successfully with caps in place (no regression)', async () => {
    BACKUP_SIZE_LIMITS.maxFileBytes = 1024 * 1024;
    BACKUP_SIZE_LIMITS.maxTotalBytes = 1024 * 1024;
    await fs.writeFile(path.join(tmpBase, 'notes.txt'), 'hello backup', 'utf-8');

    const result = await create!.implementation({ destination: 'cap-ok.zip', confirm: true, targetDirectory: tmpBase });
    expect((result as any).success).toBe(true);
    expect((result as any).filename).toBe('cap-ok.zip');
    expect((result as any).filesBackedUp).toBe(1);
  });
});