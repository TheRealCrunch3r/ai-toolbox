/**
 * FINDING 2 (2026-12-16 review) regression pins: create_backup destination validation.
 *
 * Before the fix, `destination` only got a `.zip` suffix check, then went straight into
 * `path.join(BACKUP_DIR, backupName)` — "..\\..\\evil.zip" wrote a zip OUTSIDE the backup
 * directory. The fix applies the same basename-only guard as restore_backup (:425) and
 * delete_backup (:551). No test file existed for backupTools before this pin.
 */

import { registerBackupTools } from '../src/tools/backupTools';
import { DEFAULT_CONFIG } from '../src/config';

describe('create_backup destination guard (FINDING 2)', () => {
  const tools = registerBackupTools(DEFAULT_CONFIG);
  const create = tools.find(t => t.name === 'create_backup');

  test.each([
    '..\\..\\evil.zip',        // the exact exploit from the review (Windows separators)
    '../../evil.zip',          // POSIX separators
    'sub/evil.zip',            // any separator at all
    '..\\inside.zip',          // bare ".." component
    'C:\\Windows\\evil.zip',   // absolute path
  ])('rejects traversal/separator destination %s', async (dest) => {
    expect(create).toBeDefined();
    const result = await create!.implementation({ destination: dest, confirm: true });
    expect((result as any).success).toBe(false);
    expect((result as any).error).toMatch(/Invalid backup filename/);
  });

  test('bare filename passes the guard (flows on to confirmation, not the error envelope)', async () => {
    expect(create).toBeDefined();
    const result = await create!.implementation({ destination: 'good-backup.zip', confirm: false });
    expect((result as any).error).not.toMatch(/Invalid backup filename/);
  });

  test('.zip suffix check still fires for non-zip destinations', async () => {
    const result = await create!.implementation({ destination: 'notes.txt', confirm: true });
    expect((result as any).success).toBe(false);
    expect((result as any).error).toMatch(/must end with \.zip/);
  });
});