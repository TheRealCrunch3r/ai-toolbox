/**
 * Attachment buffer resolution — shared BUG #4 pattern (13.12 cast-blindness sweep, owner GO).
 *
 * PROVENANCE: the shipped @lmstudio/sdk FileHandle's public surface (index.d.ts) exposes ONLY
 * getFilePath() / isImage() + readonly fields — it has NO readFile()/read() members. Live attachment reads
 * that probe readFile/read therefore always failed while hermetic unit tests with fake handles passed.
 * This was found once already: imageProcessingTools.resolveAttachmentFile carries the same ladder as its
 * BUG #4 fix (08.12, live-proof). The 13.12 sweep found the identical broken cast in two more sites
 * (documentTools.readDocument, promptPreprocessor.extractPdfText); both now route through this resolver.
 *
 * Ladder order:
 *   1. getFilePath() → absolute disk path (current SDK surface — preferred; no temp copy needed)
 *   2. legacy readFile() → Promise<Buffer> (older hosts / fixture shapes)
 *   3. legacy read() → Promise<string|unknown>, converted via String()
 * Any rung failure falls through non-fatally; null means "no readable surface produced a buffer" and the
 * caller keeps its own error contract (readDocument: success:false envelope; extractPdfText: logged throw).
 * Dependency-free by construction (fs only) — safe to import from promptPreprocessor / tools without cycles.
 */
import { existsSync } from 'fs';
import { readFile } from 'fs/promises';

interface AttachmentLikeHandle {
  name?: unknown;
  getFilePath?: () => Promise<string>;
  readFile?: () => Promise<Buffer>;
  read?: () => Promise<unknown>;
}

export async function resolveAttachmentBuffer(handle: unknown): Promise<Buffer | null> {
  // Assert on the raw unknown FIRST: `(handle ?? null)` would infer `{}` — mutually assignable with this
  // all-optional interface — which @typescript-eslint/no-unnecessary-type-assertion rejects. The guard below
  // treats undefined exactly like null (typeof !== 'object'), so semantics are unchanged.
  const h = handle as AttachmentLikeHandle | null;
  if (h === null || typeof h !== 'object') return null;

  // Rung 1 — current SDK surface: host disk path for locally stored attachments.
  if (typeof h.getFilePath === 'function') {
    try {
      const diskPath = await h.getFilePath();
      if (diskPath && existsSync(diskPath)) {
        return await readFile(diskPath);
      }
    } catch { /* base64/remote namespace or transient failure — fall through to read surfaces */ }
  }

  // Rungs 2–3 — legacy read members (pre-SDK-surface hosts and hermetic fixtures). One warn on failure so a
  // present-but-broken surface stays observable instead of silently degrading to null.
  try {
    if (typeof h.readFile === 'function') {
      return await h.readFile();
    }
    if (typeof h.read === 'function') {
      return Buffer.from(String(await h.read()));
    }
  } catch {
    console.warn(
      `[attachmentResolution] Attachment "${typeof h.name === 'string' ? h.name : '?'}" exposes a read surface that failed — returning null`,
    );
  }
  return null;
}