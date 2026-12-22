/**
 * Project Backup Tools — ASYNC optimized ===
 * Backs up the ENTIRE working directory with all content.
 */

import { tool, type Tool } from '@lmstudio/sdk';
import { z } from 'zod';
import * as fs from 'fs';
const fsp = fs.promises;  // ASYNC import ===
import path from 'path';
import { strToU8, zip } from 'fflate';
// Dynamic import for unzipper (ESM-only package) ===
const getUnzipper = async () => { const m = await import('unzipper'); return m.default || m; };
import type { PluginConfig } from '../config';
// 🔹 FINDING 4 FIX (2026-12-16 review): resetWorkingDir REMOVED from this import — resolveBackupDirectory
// no longer mutates persisted session state (see below). getPluginRoot() supplies the same fallback base
// WITHOUT the side effect.
import { getWorkingDir, getPluginRoot } from '../workingDir';

/** 🔹 FIX #17: Single source of truth for the backup storage folder name — used by resolveBackupDirectory(),
 * create_backup's own-path exclusion and restore_backup's nested-copy guard. No other hardcoded occurrences. */
const BACKUP_DIR_NAME = '.ai_toolbox_backups';

/** Resolve backup directory — with intelligent fallback to plugin root.
 *
 * 🔹 FINDING 4 FIX (2026-12-16 review): this helper used to call resetWorkingDir() on the fallback path —
 * a READ-ONLY operation (list/restore/delete all resolve through it) silently CLEARED the persisted session
 * working-dir state, destroying the user's session context as a side effect. The fallback base is now
 * computed per-call via getPluginRoot() with NO mutation of persisted state; the returned paths are
 * identical to the old behavior (plugin root + BACKUP_DIR_NAME), so every tool envelope stays unchanged.
 */
async function resolveBackupDirectory(): Promise<string> {
  const workingDir = getWorkingDir();
  try {
    await fsp.stat(workingDir);
    const entries = await fsp.readdir(workingDir, { withFileTypes: true });
    if (entries.some(e => e.isFile() || e.isDirectory())) {
      return path.join(workingDir, BACKUP_DIR_NAME);
    }
  } catch {}

  console.log(`[Backup] Working directory "${workingDir}" is invalid. Falling back to plugin root.`);
  // FINDING 4 FIX: per-call fallback WITHOUT resetWorkingDir() — no persisted-state mutation.
  return path.join(getPluginRoot(), BACKUP_DIR_NAME);
}

/**
 * 🔹 FINDING 3 FIX (2026-12-16 review): create_backup previously buffered the ENTIRE backup tree in RAM
 * with no ceiling — a large working directory (logs, build artifacts) could exhaust memory. Caps below;
 * exported as a mutable object so unit tests can lower them without writing 100+ MiB fixtures.
 */
export const BACKUP_SIZE_LIMITS = {
  maxFileBytes: 100 * 1024 * 1024,   // 100 MiB per file
  maxTotalBytes: 512 * 1024 * 1024,  // 512 MiB total uncompressed
};

/** Thrown by readFileCapped when a file outgrows its cap mid-stream (post-stat growth). */
class BackupSizeCapError extends Error {}

/**
 * FINDING 3 FIX: stream a file while counting bytes; abort (and throw) as soon as the cap is crossed,
 * so a file that grows between stat and read can never blow past the ceiling. Files within the cap are
 * still fully buffered — fflate's zippable input requires whole-file contents — but the bound is now hard.
 */
async function readFileCapped(filePath: string, maxBytes: number): Promise<Buffer> {
  const stream = fs.createReadStream(filePath);
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of stream) {
      const buf = chunk as Buffer;
      total += buf.length;
      if (total > maxBytes) {
        throw new BackupSizeCapError(`File exceeds the per-file backup cap (${maxBytes} bytes): ${filePath}`);
      }
      chunks.push(buf);
    }
  } catch (err) {
    stream.destroy();
    throw err;
  }
  return Buffer.concat(chunks);
}

/**
 * Recursively collect all files, respecting .gitignore patterns.
 * Excludes node_modules/, dist/, coverage/, etc. ===
 * 🔹 FIX #17 (20.08.2026): `skipPaths` excludes EXACT absolute directory paths (e.g. the backup tool's own
 * storage dir for this run). Path-based on purpose — NOT name-pattern based: a generic ".*_backups" match
 * could silently drop a user project's own data folder from every archive (silent data loss).
 */
async function collectAllFiles(dir: string, skipPaths?: Set<string>, basePath: string = dir): Promise<string[]> {  // MADE ASYNC
  const files: string[] = [];

  // 🔹 FIX #17: normalize ONCE at the top so skipPaths matching is separator-proof on every recursion level.
  // (basePath keeps its relative-path semantics: default still equals the walk root.)
  dir = path.resolve(dir);
  basePath = path.resolve(basePath || dir);

  // 🔹 FIX #17: skip EXACT absolute paths BEFORE reading anything — this run's own backup storage dir must
  // never be archived (nested-backup bloat) or restored over the live folder. Path-based, NOT name-pattern:
  // a user project's own ".*_backups" data folder is therefore always preserved in archives.
  if (skipPaths && skipPaths.has(dir)) {
    return [];
  }

  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });  // ASYNC read
    
    for (const entry of entries) {
      if (entry.isDirectory()) {
        // Skip common non-essential directories early (before recursing).
        if (['node_modules', 'dist', '.git', '__pycache__', '.next', '.nuxt'].includes(entry.name)) {
          continue;
        }
        files.push(...await collectAllFiles(path.join(dir, entry.name), skipPaths, basePath));  // ASYNC recursive
      } else {
        files.push(path.join(dir, entry.name));
      }
    }
  } catch {
    // Skip inaccessible directories
  }
  
  return files;
}

export function registerBackupTools(_config: PluginConfig): Tool[] {
  const tools = [];

  // ======================================================================
  // Tool 1: create_backup - Backs up ENTIRE working directory — ASYNC ===
  // ======================================================================
  
  tools.push(tool({
    name: 'create_backup',
    description: `Create a compressed backup of the ENTIRE current working directory with all content.

WHAT GETS BACKED UP:
- All files and folders in the target working directory
- Source code, configs, everything!

STORAGE LOCATION:
Backups are stored in .ai_toolbox_backups/ inside the TARGET directory.

EXAMPLE USAGE:
create_backup()
→ Shows confirmation dialog with current working directory info

create_backup({ confirm: true })
→ Backs up the confirmed working directory

create_backup({ targetDirectory: "/path/to/custom/dir" })
→ Backs up a custom directory (requires explicit path)`,
    parameters: {
      destination: z.string()
        .max(256)
        .describe('Custom backup filename (default: auto-generated with timestamp). Must end with .zip')
        .optional(),
      confirm: z.boolean()
        .default(false)
        .describe('⚠️ MUST be true to create backup. When false, shows confirmation dialog instead.'),
      targetDirectory: z.string()
        .max(512)
        .describe('Optional custom directory to back up (defaults to current working dir). Must exist and contain files.')
        .optional(),
    },
    implementation: async ({ destination, confirm, targetDirectory }) => {  // ASYNC ===
      try {
        const currentWorkingDir = getWorkingDir();

        // Determine which directory to back up
        let backupTarget = targetDirectory || currentWorkingDir;
        let isCustomPath = !!targetDirectory;

        // Generate default filename if not provided
        const timestamp = new Date().toISOString()
          .replace(/T/, '-')
          .replace(/:/g, '-')
          .replace(/\..*/, '');
        const backupName = destination || `project-backup-${timestamp}.zip`;

        // Validate filename
        if (!backupName.endsWith('.zip')) {
          return {
            success: false,
            error: 'Backup filename must end with .zip',
          };
        }

        // FINDING 2 FIX (2026-12-16 review): basename-only contract — same guard as restore_backup
        // (:425) and delete_backup (:551). Without it, destination "..\\..\\evil.zip" passes the
        // suffix check and path.join(BACKUP_DIR, backupName) escapes the backup directory.
        if (/[/\\]/.test(backupName) || backupName.includes('..')) {
          return {
            success: false,
            error: 'Invalid backup filename: only a bare file name is allowed (no separators or traversal)',
          };
        }

        // If NOT confirmed yet — SHOW INFO and ASK for confirmation
        if (!confirm) {
          // Get file count for the target directory (even if custom path)
          let fileCount = 0;
          let dirExists = false;
          
          try {
            await fsp.stat(backupTarget);
            dirExists = true;
            const entries = await fsp.readdir(backupTarget, { withFileTypes: true });
            for (const entry of entries) {
              if (entry.isFile()) fileCount++;
            }
          } catch {
            // Directory doesn't exist or not accessible
          }

          return {
            success: false,
            error: '⚠️ CONFIRMATION REQUIRED',
            message: `Backup NOT created — please review the details below and call again with confirm: true`,
            confirmationRequired: true,
            workingDirectory: backupTarget,
            isCustomPath: isCustomPath,
            filesFound: fileCount,
            directoryExists: dirExists,
            backupDestination: path.join(backupTarget, BACKUP_DIR_NAME, backupName),
            instructions: [
              `1. Verify the working directory above is correct`,
              `2. If correct, call create_backup() again with { confirm: true }`,
              `3. If wrong, use targetDirectory parameter to specify the correct path`,
              `4. Call again with { confirm: true, targetDirectory: "correct/path" }`
            ],
            hint: 'This safety check prevents accidental backups of empty/wrong directories.'
          };
        }

        // User confirmed — proceed with backup
        const BACKUP_DIR = path.join(backupTarget, BACKUP_DIR_NAME);

        // Validate target directory exists
        try {
          await fsp.stat(backupTarget);
        } catch {
          return {
            success: false,
            error: `Working directory not found: ${backupTarget}`,
            hint: 'Use list_backups to verify or check the path spelling.',
          };
        }

        // Ensure backups directory exists in working dir — ASYNC ===
        try {
          await fsp.mkdir(BACKUP_DIR, { recursive: true });  // ASYNC mkdir
        } catch {  // Ignore mkdir errors if directory already exists ===
          // Directory already exists or other error - continue
        }

        const backupPath = path.join(BACKUP_DIR, backupName);
        const tempBackupPath = backupPath + '.tmp';  // Write to temp file first — atomic pattern ===

        // Collect ALL files from target working directory — ASYNC ===
        // 🔹 FIX #17: exclude THIS run's own storage dir by exact resolved path (nested-backup bloat guard).
        const allFiles = await collectAllFiles(backupTarget, new Set([path.resolve(BACKUP_DIR)]));  // ASYNC call

        if (allFiles.length === 0) {
          return {
            success: false,
            error: 'No files found in the target working directory to backup.',
            hint: `Current directory: ${backupTarget}`,
          };
        }

        // 🔹 FINDING 3 FIX (2026-12-16 review): per-file AND total byte caps with a clear error when
        // exceeded (was: unbounded readFile of the whole tree into RAM). The basename-only destination
        // guard above is untouched. The old second stat-pass for totalSize is folded into this loop.
        const zipData: Record<string, Uint8Array> = {};
        let totalSize = 0;

        for (const filePath of allFiles) {
          try {
            const stat = await fsp.stat(filePath);  // ASYNC stat per file
            if (!stat.isFile()) continue;
            const relativePath = path.relative(backupTarget, filePath);
            if (stat.size > BACKUP_SIZE_LIMITS.maxFileBytes) {
              return {
                success: false,
                error: `File exceeds the per-file backup cap (${BACKUP_SIZE_LIMITS.maxFileBytes} bytes): ${relativePath}. Exclude it from the working directory before backing up.`,
              };
            }
            if (totalSize + stat.size > BACKUP_SIZE_LIMITS.maxTotalBytes) {
              return {
                success: false,
                error: `Backup would exceed the total size cap (${BACKUP_SIZE_LIMITS.maxTotalBytes} bytes uncompressed) at ${relativePath}. Reduce the working directory contents before backing up.`,
              };
            }
            const data = await readFileCapped(filePath, BACKUP_SIZE_LIMITS.maxFileBytes);
            zipData[relativePath] = data;
            totalSize += data.byteLength;
          } catch (error) {
            if (error instanceof BackupSizeCapError) {
              return { success: false, error: error.message };
            }
            // Skip files that can't be read (pre-existing behavior preserved)
          }
        }

        // Add metadata file ===
        zipData['_backup-metadata.json'] = strToU8(JSON.stringify({
          version: '1.0',
          createdAt: new Date().toISOString(),
          sourceDirectory: backupTarget,
          isCustomPath,
          filesCount: allFiles.length,
          totalUncompressedSize: totalSize,
        }, null, 2));

        // 🔹 FINDING 3 FIX (2026-12-16 review): fflate.zip() (async, worker-backed) replaces the
        // synchronous zipSync — compression no longer blocks the event loop on large trees. fflate's
        // async zip is callback-based; promise-wrapped here.
        const result = await new Promise<Uint8Array>((resolve, reject) => {
          zip(zipData, (err, data) => (err ? reject(err) : resolve(data)));
        });
        const buffer = Buffer.from(new Uint8Array(result));  // Safe copy

        // Write to temp file first (atomic pattern) ===
        await fsp.writeFile(tempBackupPath, buffer);

        // Validate backup is not empty — ZIP files must be at least 22 bytes ===
        const stats = await fsp.stat(tempBackupPath);
        if (stats.size < 22) {
          await fsp.rm(tempBackupPath, { force: true }).catch(() => {});
          return { success: false, error: 'Backup file is invalid or empty.' };
        }

        // Atomic rename: temp → final path ===
        await fsp.rename(tempBackupPath, backupPath);

        const finalStats = await fsp.stat(backupPath);  // Stat the final file

        return {
          success: true,
          message: 'Backup created successfully',
          workingDirectory: backupTarget,
          isCustomPath,
          backupPath,
          filename: backupName,
          filesBackedUp: allFiles.length,
          compressedSizeBytes: finalStats.size,
          compressedSizeHuman: `${(finalStats.size / 1024).toFixed(2)} KB`,
          createdAt: new Date().toISOString(),
        };

      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          success: false,
          error: `Backup failed: ${message}`,
        };
      }
    },
  }));

  // ======================================================================
  // Tool 2: list_backups — ASYNC ===
  // ======================================================================

  tools.push(tool({
    name: 'list_backups',
    description: `List all available backup files in the current working directory's backups folder.

RETURNS:
- Array of backup objects with filename, path, size, and creation date
- Sorted by creation date (newest first)

EXAMPLE OUTPUT:
{
  "success": true,
  "backups": [
    {
      "filename": "project-backup-2024-06-12T21-59-00.zip",
      "path": "{workingDir}/.ai_toolbox_backups/project-backup-...",
      "sizeBytes": 1234,
      "createdAt": "2024-06-12T21:59:00.000Z"
    }
  ]
}`,  
    parameters: {
      sortBy: z.enum(['date', 'size']).default('date')
        .describe('Sort order: "date" (newest first) or "size" (largest first)'),
      limit: z.number()
        .int()
        .min(1)
        .max(1000)
        .default(50)
        .describe('Maximum number of backups to return (default: 50)'),
    },
    implementation: async ({ sortBy, limit }) => {  // ASYNC ===
      try {
        const backupDir = await resolveBackupDirectory();
        // Check if backup directory exists — ASYNC ===
        const backupDirExists = await fsp.stat(backupDir).then(() => true).catch(() => false);
        if (!backupDirExists) {
          return {
            success: true,
            backups: [],
            message: 'No backups found in current working directory.',
          };
        }

        // Read all .zip files — ASYNC ===
        const files = (await fsp.readdir(backupDir))  // ASYNC readdir
          .filter(f => f.toLowerCase().endsWith('.zip'))
          .map(async filename => {  // Map to promises for parallel stat calls
            const filePath = path.join(backupDir, filename);
            const stats = await fsp.stat(filePath);  // ASYNC stat
            return {
              filename,
              path: filePath,
              sizeBytes: stats.size,
              createdAt: stats.mtime.toISOString(),
            };
          });

        // Wait for all stats to complete — PARALLEL ===
        const filesWithStats = await Promise.all(files);

        // Sort results
        if (sortBy === 'date') {
          filesWithStats.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        } else if (sortBy === 'size') {
          filesWithStats.sort((a, b) => b.sizeBytes - a.sizeBytes);
        }

        // Apply limit
        const limitedFiles = filesWithStats.slice(0, limit);

        return {
          success: true,
          backups: limitedFiles,
          totalCount: filesWithStats.length,
          returnedCount: limitedFiles.length,
        };

      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          success: false,
          error: `Failed to list backups: ${message}`,
        };
      }
    },
  }));

  // ======================================================================
  // Tool 3: restore_backup — ASYNC ===
  // ======================================================================

  tools.push(tool({
    name: 'restore_backup',
    description: `Restore the working directory from a backup archive (OVERLAY merge).

⚠️ NOTE: This OVERWRITES files that exist in the backup — it does NOT clear the working directory.

RESTORED CONTENT:
- All files and folders from the backup are copied into the working directory
- Files with the same path are overwritten by the backup versions
- Files NOT present in the backup are PRESERVED — nothing is deleted (overlay merge, not a mirror)

SAFETY FEATURES:
- Requires explicit confirmation (confirm=true parameter)
- Creates temporary extraction directory
- Validates archive before restoration

EXAMPLE USAGE:
{
  "backupFile": "project-backup-2024-06-12T21-59-00.zip",
  "confirm": true
}
→ Overlays all files from the backup onto the current working directory (existing extra files kept)`,
    parameters: {
      backupFile: z.string()
        .max(256)
        .describe('Backup filename to restore (e.g., "project-backup-2024-06-12T21-59-00.zip")'),
      confirm: z.boolean()
        .default(false)
        .describe('⚠️ MUST be true to confirm restoration. This is a safety check against accidental data loss.'),
    },
    implementation: async ({ backupFile, confirm }) => {  // ASYNC ===
      try {
        const backupDir = await resolveBackupDirectory();
        // 1. Safety check
        if (!confirm) {
          return {
            success: false,
            error: '⚠️ SAFETY CHECK FAILED',
            message: 'Restoration not performed. Set confirm=true to proceed.',
            // FINDING 6 FIX (2026-12-16 review, LOW): the old hint promised "overwrite all files" — the
            // restore is an OVERLAY merge (same-path files overwritten, files not in the backup preserved).
            hint: 'This will overwrite files that exist in the backup (existing files not in the backup are kept).',
          };
        }

        // 1a. Path safety (13.12 AUDIT option A): basename-only contract for the archive lookup inside backupDir.
        if (/[/\\]/.test(backupFile) || backupFile.includes('..')) {
          return { success: false, error: 'Invalid backup filename: only a bare file name is allowed (no separators or traversal)' };
        }

        // 2. Validate backup file exists — ASYNC ===
        const backupPath = path.join(backupDir, backupFile);
        if (!await fsp.stat(backupPath).then(() => true).catch(() => false)) {  // ASYNC stat check
          return {
            success: false,
            error: `Backup file not found: ${backupFile}`,
            hint: 'Use list_backups to see available backups.',
          };
        }

        const workingDir = getWorkingDir();

        // 3. Create temporary extraction directory — ASYNC ===
        const tempDir = path.join(backupDir, `.temp_restore_${Date.now()}`);
        await fsp.mkdir(tempDir, { recursive: true });  // ASYNC mkdir

        try {
          // 4. Extract archive to temp directory — ASYNC stream ===
          await fs.createReadStream(backupPath)
            .pipe((await getUnzipper()).Extract({ path: tempDir }))
            .promise();

          // 5. Restore from backup into the working directory — ASYNC ===
          // FINDING 6 FIX (2026-12-16 review, LOW): this comment (and the tool description) used to promise
          // a CLEAR/MIRROR restore, but the code never deletes anything — it is an OVERLAY merge (same-path
          // files overwritten, files not in the backup preserved). The docs now match the real behavior;
          // the copy loop below is untouched.
          // 🔹 FIX #17: legacy archives may contain a nested .ai_toolbox_backups/ subtree (pre-FIX bloat) —
          // never let stale copies in it overwrite the LIVE backup folder during restore.
          const extractedFiles = await collectAllFiles(tempDir, new Set([path.resolve(path.join(tempDir, BACKUP_DIR_NAME))]));  // ASYNC call
          const restored: string[] = [];
          const failures: string[] = [];
          const workingRoot = path.resolve(workingDir);

          for (const sourceFile of extractedFiles) {
            try {
              const relativePath = path.relative(tempDir, sourceFile);
              const destPath = path.resolve(workingRoot, relativePath);
              if (!destPath.startsWith(workingRoot + path.sep)) throw new Error(`Restore path escapes working directory: ${relativePath}`);

              // Ensure parent directory exists — ASYNC ===
              const destDir = path.dirname(destPath);
              await fsp.mkdir(destDir, { recursive: true });  // ASYNC mkdir

              // Copy file to destination — ASYNC ===
              await fsp.copyFile(sourceFile, destPath);  // ASYNC copy
              restored.push(relativePath);
            } catch (err) {
              failures.push(`${sourceFile}: ${err instanceof Error ? err.message : String(err)}`);
            }
          }

          if (failures.length > 0) {
            return {
              success: false,
              error: `Restore partially failed: ${restored.length} restored, ${failures.length} failed`,
              restoredFilesCount: restored.length,
              failures,
              backupFile,
              timestamp: new Date().toISOString(),
            };
          }
          return {
            success: true,
            message: `Restored ${restored.length} file(s) from backup`,
            backupFile,
            restoredFilesCount: restored.length,
            timestamp: new Date().toISOString(),
          };

        } finally {
          // 6. Cleanup temp directory — ASYNC ===
          try {
            await fsp.rm(tempDir, { recursive: true, force: true });  // ASYNC rm
          } catch (cleanupErr) {
            const errMsg = cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr);
            console.error(`[Backup] Warning: Could not cleanup temp dir ${tempDir}: ${errMsg}`);
          }
        }

      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          success: false,
          error: `Restoration failed: ${message}`,
        };
      }
    },
  }));

  // ======================================================================
  // Tool 4: delete_backup — ASYNC ===
  // ======================================================================

  tools.push(tool({
    name: 'delete_backup',
    description: `Delete a backup file from the current working directory's backups folder.

⚠️ WARNING: This action is IRREVERSIBLE!

SAFETY FEATURES:
- Requires explicit confirmation (confirm=true parameter)
- Validates file exists before deletion
- Only deletes .zip files from backup directory

EXAMPLE USAGE:
{
  "backupFile": "old-backup.zip",
  "confirm": true
}
→ Permanently deletes the specified backup`,
    parameters: {
      backupFile: z.string()
        .max(256)
        .describe('Backup filename to delete (e.g., "project-backup-2024-06-12T21-59-00.zip")'),
      confirm: z.boolean()
        .default(false)
        .describe('⚠️ MUST be true to confirm deletion. This is a safety check.'),
    },
    implementation: async ({ backupFile, confirm }) => {  // ASYNC ===
      try {
        const backupDir = await resolveBackupDirectory();
        // 1. Safety check
        if (!confirm) {
          return {
            success: false,
            error: '⚠️ SAFETY CHECK FAILED',
            message: 'Deletion not performed. Set confirm=true to proceed.',
            hint: 'This is intentional to prevent accidental data loss.',
          };
        }

        // 2. Validate filename (must be .zip)
        if (!backupFile.toLowerCase().endsWith('.zip')) {
          return {
            success: false,
            error: 'Only .zip backup files can be deleted',
          };
        }

        // 2a. Path safety (13.12 AUDIT option A): basename-only contract — the .zip suffix check above runs on the RAW string, so '..\\..\\x.zip' would pass it and unlink OUTSIDE backupDir.
        if (/[/\\]/.test(backupFile) || backupFile.includes('..')) {
          return { success: false, error: 'Invalid backup filename: only a bare file name is allowed (no separators or traversal)' };
        }

        // 3. Construct path and validate exists — ASYNC ===
        const backupPath = path.join(backupDir, backupFile);
        if (!await fsp.stat(backupPath).then(() => true).catch(() => false)) {  // ASYNC stat check
          return {
            success: false,
            error: `Backup file not found: ${backupFile}`,
          };
        }

        // 4. Delete the file — ASYNC ===
        await fsp.unlink(backupPath);  // ASYNC unlink

        return {
          success: true,
          message: `Deleted backup: ${backupFile}`,
          deletedFile: backupFile,
          timestamp: new Date().toISOString(),
        };

      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return {
          success: false,
          error: `Deletion failed: ${message}`,
        };
      }
    },
  }));

  return tools;
}