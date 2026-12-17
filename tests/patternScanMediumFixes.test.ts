/**
 * Regression tests for patternScan.ts — REVIEW FIXES (2026-12-16) MEDIUM findings 5–7.
 *
 *  M5 (caller-defeatable size ceilings): maxFileSizeBytes had no upper clamp — a caller could pass a huge
 *     value and make the scan read arbitrarily large files. Fix under test: requests above
 *     MAX_SCAN_FILE_SIZE_BYTES (16 MB) are clamped down AND reported via result.clampedParams. (The review
 *     also named a 'minFileSize' param — none exists in this module; maxFileSizeBytes is the only size knob.)
 *  M6 (symlink/junction traversal escapes root): walkDirectory stat()'d symlink entries and followed them
 *     out of the root. Fix under test: symlink entries are skipped outright (lstat view via readdir
 *     withFileTypes), and directory descent additionally requires realpath containment inside the root
 *     (junction belt-and-braces on Windows).
 *  M7 (uninterruptible mid-file eval): the 3 s wall cap could only fire between event-loop turns, so a
 *     single pathological file blocked the worker indefinitely. Fix under test: a cooperative Date.now()
 *     gate inside the eval loop aborts the file (timeCap → skipped('time-cap') + call-level aborted).
 *     Unit-tested directly via the exported scanFileWithLimits with a past/future deadline.
 */

import * as fs from 'fs';
import * as fsp from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { patternScan, scanFileWithLimits, MAX_SCAN_FILE_SIZE_BYTES, type ScanLimits } from '../src/tools/patternScan';

describe('patternScan — REVIEW FIXES (2026-12-16) MEDIUM findings 5–7', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pscanmed-'));
  });

  afterEach(() => {
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best-effort */ }
  });

  describe('M5 — maxFileSizeBytes clamped to a hard ceiling, reported in the envelope', () => {
    test('oversized request is clamped to 16MB: a 16MB+ file is skipped even when 1e9 was requested', async () => {
      const dir = path.join(tmpRoot, 'clamp');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'inside.txt'), 'PROBE inside small file', 'utf-8');
      // 16MB + 4KB — above the hard ceiling, far below the caller-requested 1e9. Pre-fix this file would
      // have been READ in full (the caller's huge ceiling defeated the protection); now it is stat-skipped.
      fs.writeFileSync(path.join(dir, 'big.txt'), Buffer.alloc(MAX_SCAN_FILE_SIZE_BYTES + 4096, 0x61));

      const r = await patternScan({ pattern: 'PROBE', root: dir, maxFileSizeBytes: 1_000_000_000 });
      expect(r.ok).toBe(true);
      expect(r.clampedParams).toContain('maxFileSizeBytes');
      expect(r.skipped.some((s) => s.file === 'big.txt' && s.reason === 'size')).toBe(true);
      // The small in-root file still scanned normally.
      expect(r.matches.some((m) => m.file === 'inside.txt')).toBe(true);
    });

    test('normal (within-ceiling) requests are NOT clamped — clampedParams absent', async () => {
      const dir = path.join(tmpRoot, 'noclamp');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'a.txt'), 'PROBE line', 'utf-8');
      const r = await patternScan({ pattern: 'PROBE', root: dir, maxFileSizeBytes: 1024 * 1024 });
      expect(r.ok).toBe(true);
      expect(r.clampedParams).toBeUndefined();
      expect(r.matches.length).toBe(1);
    });
  });

  describe('M6 — symlinks/junctions never escape the scan root', () => {
    test('symlinked file AND symlinked dir pointing outside the root are not scanned', async () => {
      const root = path.join(tmpRoot, 'root');
      const outside = path.join(tmpRoot, 'outside');
      fs.mkdirSync(root);
      fs.mkdirSync(outside);
      fs.writeFileSync(path.join(root, 'inside.txt'), 'INSIDE_PROBE_MARKER', 'utf-8');
      fs.writeFileSync(path.join(outside, 'secret.txt'), 'SECRET_PROBE_MARKER', 'utf-8');

      try {
        await fsp.symlink(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'));
        await fsp.symlink(outside, path.join(root, 'outlink'));
      } catch {
        // Windows without elevation/developer mode cannot create symlinks — skip like fileSearch.test.ts.
        console.log('Skipping symlink traversal test — platform does not support it or requires elevated privileges.');
        return;
      }

      const r = await patternScan({ pattern: 'PROBE', root });
      expect(r.ok).toBe(true);
      // In-root file scanned...
      expect(r.matches.some((m) => m.file === 'inside.txt' && m.content.includes('INSIDE_PROBE_MARKER'))).toBe(true);
      // ...but NOTHING from outside the root leaks in (pre-fix: both the link and the dir link were followed).
      expect(r.matches.some((m) => m.file.includes('link'))).toBe(false);
      expect(r.matches.some((m) => m.file.includes('outlink'))).toBe(false);
      expect(r.matches.some((m) => m.content.includes('SECRET_PROBE_MARKER'))).toBe(false);
    });
  });

  describe('M7 — cooperative wall-clock gate inside the eval loop', () => {
    const lim: ScanLimits = {
      maxLines: 1000,
      perFileCap: 50,
      lineLenCap: 300,
      sizeLimit: 256 * 1024,
      totalCap: 200,
      evalLineLen: 10_000,
    };

    test('deadline already passed → the file aborts mid-eval with timeCap (pre-fix: ran to completion)', async () => {
      const file = path.join(tmpRoot, 'many.txt');
      fs.writeFileSync(file, Array.from({ length: 500 }, (_, i) => `line ${i} PROBE`).join('\n'), 'utf-8');

      const aborted = await scanFileWithLimits(file, 'many.txt', /PROBE/, lim, Date.now() - 1);
      expect(aborted.timeCap).toBe(true);
      expect(aborted.matches.length).toBe(0); // aborted before evaluating any line
    });

    test('deadline in the future → normal completion, no timeCap, per-file cap respected', async () => {
      const file = path.join(tmpRoot, 'many2.txt');
      fs.writeFileSync(file, Array.from({ length: 500 }, (_, i) => `line ${i} PROBE`).join('\n'), 'utf-8');

      const ok = await scanFileWithLimits(file, 'many2.txt', /PROBE/, lim, Date.now() + 60_000);
      expect(ok.timeCap).toBeUndefined();
      expect(ok.matches.length).toBe(50); // perFileCap
    });

    test('healthy scans never emit time-cap skips', async () => {
      const dir = path.join(tmpRoot, 'healthy');
      fs.mkdirSync(dir);
      fs.writeFileSync(path.join(dir, 'a.txt'), 'PROBE here', 'utf-8');
      const r = await patternScan({ pattern: 'PROBE', root: dir });
      expect(r.ok).toBe(true);
      expect(r.skipped.some((s) => s.reason === 'time-cap')).toBe(false);
      expect(r.matches.length).toBe(1);
    });
  });
});