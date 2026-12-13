/**
 * tests/attachmentResolution.test.ts — 13.12 cast-blindness sweep fix (owner GO): shared BUG #4 ladder.
 * Pins every rung with fixtures shaped EXACTLY like the shipped @lmstudio/sdk FileHandle surface
 * (index.d.ts: getFilePath()/isImage() + readonly fields; NO readFile/read members) plus legacy shapes:
 *   R1  getFilePath → existing disk path wins, bytes come from disk
 *   R2  missing/unreadable host path falls through to legacy readFile
 *   R3  throwing getFilePath falls through to legacy read (String→Buffer conversion)
 *   R4  shipped-surface-only handle with absent disk file → null (the exact pre-fix live defect: old cast
 *       probe found neither readFile nor read and produced garbage/null instead of resolving)
 *   R5  non-object handles → null; broken legacy surface → null + observable warn
 */
import { resolveAttachmentBuffer } from '../src/utils/attachmentResolution';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';

const TMP = path.join(os.tmpdir(), 'ai-toolbox-attach-res-test');

beforeAll(async () => { await fs.mkdir(TMP, { recursive: true }); });
afterAll(async () => { await fs.rm(TMP, { recursive: true, force: true }); });

describe('resolveAttachmentBuffer — BUG #4 ladder (13.12 sweep fix)', () => {
  it('R1: getFilePath with an existing disk file wins and returns the disk bytes', async () => {
    const f = path.join(TMP, 'r1.pdf');
    await fs.writeFile(f, Buffer.from([0x25, 0x50, 0x44, 0x46])); // %PDF magic
    const handle = { name: 'r1.pdf', getFilePath: async () => f, isImage: () => false }; // exact shipped surface shape
    const buf = await resolveAttachmentBuffer(handle);
    expect(buf).not.toBeNull();
    expect((buf as Buffer).equals(Buffer.from([0x25, 0x50, 0x44, 0x46]))).toBe(true);
  });

  it('R2: non-existent host path falls through to legacy readFile', async () => {
    const readFile = jest.fn(async () => Buffer.from('legacy'));
    const handle = { name: 'r2.pdf', getFilePath: async () => path.join(TMP, 'does-not-exist.pdf'), readFile };
    const buf = await resolveAttachmentBuffer(handle);
    expect(readFile).toHaveBeenCalled();
    expect((buf as Buffer).toString()).toBe('legacy');
  });

  it('R3: throwing getFilePath falls through to legacy read (String→Buffer)', async () => {
    const handle = { name: 'r3.pdf', getFilePath: async () => { throw new Error('remote namespace'); }, read: async () => 'raw-text' };
    const buf = await resolveAttachmentBuffer(handle);
    expect((buf as Buffer).toString()).toBe('raw-text');
  });

  it('R4: shipped-surface-only handle with absent disk file resolves to null (pre-fix live defect documented)', async () => {
    // This exact shape made readDocument/extractPdfText fail on live hosts before the sweep fix.
    const handle = { name: 'ghost.pdf', getFilePath: async () => path.join(TMP, 'gone.pdf'), isImage: () => false };
    expect(await resolveAttachmentBuffer(handle)).toBeNull();
  });

  it('R5a: non-object handles return null without throwing', async () => {
    expect(await resolveAttachmentBuffer(null)).toBeNull();
    expect(await resolveAttachmentBuffer(undefined)).toBeNull();
    expect(await resolveAttachmentBuffer('string')).toBeNull();
  });

  it('R5b: broken legacy surface returns null and warns observably', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const handle = { name: 'broken.pdf', readFile: async () => { throw new Error('io'); } };
      expect(await resolveAttachmentBuffer(handle)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('broken.pdf');
    } finally { warn.mockRestore(); }
  });
});