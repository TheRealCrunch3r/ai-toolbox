/**
 * FINDING 1 (2026-12-16 review) regression pins for parseGitBlameLine().
 *
 * The old inline parser expected `hash origLine finalLine [author] (epoch ...)` — a format git has
 * NEVER emitted — so git_blame always returned success:true with an empty array. Lines below are
 * REAL `git blame` output captured live from this repo on 2026-12-16 (git default format):
 *   ^36c2f83 (TheRealCrunch3r 2026-05-22 21:20:21 +0200 1) import type { Tool } ...
 *   bf175deb (TheRealCrunch3r 2026-06-14 18:49:57 +0200   1) /**
 *
 * NOTE: gitGithubTools.test.ts mocks the whole module, so the parser is exported as a pure
 * function (same pattern as extractRemoteOriginUrl in gitGithubRepoName.test.ts) and pinned here.
 */

import { parseGitBlameLine } from '../src/tools/gitGithubTools';

describe('parseGitBlameLine (real git blame format)', () => {
  test('parses a normal line: 8-char hash, padded line number', () => {
    const r = parseGitBlameLine('bf175deb (TheRealCrunch3r 2026-06-14 18:49:57 +0200   1) /**');
    expect(r).toMatchObject({
      commitHash: 'bf175deb',
      author: 'TheRealCrunch3r',
      line: 1,
      originalLine: 1,
      summary: '/**',
    });
    // timestamp stays a numeric epoch (field contract preserved), derived from the date string
    // INCLUDING its offset (parser normalizes "+0200" → "+02:00" before Date.parse)
    expect(typeof r!.timestamp).toBe('number');
    expect(r!.timestamp).toBe(Math.floor(Date.parse('2026-06-14T18:49:57+02:00') / 1000));
  });

  test('parses a boundary commit with ^ prefix (caret NOT part of the hash)', () => {
    const r = parseGitBlameLine(
      "^36c2f83 (TheRealCrunch3r 2026-05-22 21:20:21 +0200 1) import type { Tool } from '@lmstudio/sdk';"
    );
    expect(r?.commitHash).toBe('36c2f83');
    expect(r?.line).toBe(1);
    expect(r?.summary).toBe("import type { Tool } from '@lmstudio/sdk';");
  });

  test('handles author names containing spaces', () => {
    const r = parseGitBlameLine('a1b2c3d (Jane Q. Doe 2026-01-02 03:04:05 +0000 12) const x = 1;');
    expect(r?.author).toBe('Jane Q. Doe');
    expect(r?.line).toBe(12);
    expect(r?.summary).toBe('const x = 1;');
  });

  test('handles full 40-char hashes', () => {
    const r = parseGitBlameLine(
      '0123456789abcdef0123456789abcdef01234567 (A U Thor 2026-01-02 03:04:05 +0000 3) x'
    );
    expect(r?.commitHash).toBe('0123456789abcdef0123456789abcdef01234567');
  });

  test('empty source line yields empty summary (trailing-space line)', () => {
    const r = parseGitBlameLine('8fcef00a (TheRealCrunch3r 2026-05-30 22:06:15 +0200   5) ');
    expect(r?.summary).toBe('');
    expect(r?.line).toBe(5);
  });

  test('preserves leading indentation of source content', () => {
    const r = parseGitBlameLine('bf175deb (TheRealCrunch3r 2026-06-14 18:49:57 +0200   2)   indented code');
    expect(r?.summary).toBe('  indented code'); // exactly ONE separator space stripped
  });

  test('returns null for non-blame lines', () => {
    expect(parseGitBlameLine('')).toBeNull();
    expect(parseGitBlameLine('fatal: not a git repository')).toBeNull();
    // the OLD fabricated format must NOT parse (proves the fake-format parser is gone)
    expect(parseGitBlameLine('36c2f83 1 1 [author] (1747942821 summary)')).toBeNull();
  });
});