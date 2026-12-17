/**
 * Security review fixes (16.12 review — FINDINGS 1–3): hermetic unit pins against the REAL modules
 * (extensionless imports bypass the toolsProvider mock mapper — same precedent as perceptualDiff.test.ts /
 * imageToolsE2EResolution.test.ts).
 *
 *  F1 screenshot_desktop shell injection: buildScreenshotCommand() must leave the model-controlled
 *     outputPath with NO shell-interpretable surface — win32: PowerShell ''-escaped literal inside
 *     -EncodedCommand base64 (UTF-16LE); linux: bash single-quote wrapping with '\'' escaping;
 *     darwin: plain argv element.
 *  F2 JPEG SOF parser: exact dimensions on real sharp-generated JPEGs (the old parser read a real
 *     1920x1080 JPEG as 14343x2052 — off-by-one onto the precision byte) + a synthetic buffer with a
 *     DHT segment BEFORE SOF (the old mask `(m & 0xF8) === 0xC0` also matched 0xC4).
 *  F3 chart HTML/JS injection: buildChartHtml() must neutralize `</script>` breakout via title/labels/
 *     colors and HTML-escape the <title> element; a trailing backslash in a title must not break the
 *     embedded JS string (the old `'…'` embedding escaped quotes only).
 *
 * sharp is a declared dependency and loads under jest (proven by perceptualDiff.test.ts fixtures).
 */

import { mkdtempSync, writeFileSync, rmSync } from 'fs';
import * as os from 'os';
import * as path from 'path';
import sharp = require('sharp');

import { getImageDimensions, buildScreenshotCommand, bashSingleQuote } from '../src/tools/imageProcessingTools';
import { buildChartHtml } from '../src/tools/dataVisualizationTools';

describe('FINDING 1 — screenshot_desktop command builders carry no injection surface', () => {
  test('win32: apostrophe/backtick/$() in outputPath are inert — PowerShell literal escape + -EncodedCommand', () => {
    const malicious = "C:\\tmp\\it's $(whoami) `id`.png";
    const { cmd, args } = buildScreenshotCommand('win32', malicious, 'png', 90);
    expect(cmd).toBe('powershell.exe');
    expect(args).toHaveLength(3);
    expect(args[0]).toBe('-NoProfile');
    expect(args[1]).toBe('-EncodedCommand'); // base64 transport: no command-line quoting layer can reinterpret path bytes
    const script = Buffer.from(args[2], 'base64').toString('utf16le');
    // The path appears exactly once inside a single-quoted literal with the apostrophe DOUBLED (PowerShell's
    // only escape inside '…'); $(whoami) and `id` sit INSIDE that literal — inert in PowerShell single-quoted strings.
    expect(script).toContain("'C:\\tmp\\it''s $(whoami) `id`.png'");
    expect(script).not.toContain("it's $(whoami)"); // the raw single-apostrophe breakout form is gone
    expect(script).toContain('C:\\tmp\\it'); // backslashes pass through verbatim (the old .replace(/\\/g,'\\') was a no-op)
    expect(script).toContain('[System.Drawing.Imaging.ImageFormat]::Png'); // png branch behavior preserved
  });

  test('win32 jpeg branch: same escaping + real System.Drawing encoder API (MEDIUM round FINDING 8)', () => {
    const { args } = buildScreenshotCommand('win32', "C:\\o'clock.png", 'jpeg', 85);
    const script = Buffer.from(args[2], 'base64').toString('utf16le');
    expect(script).toContain("'C:\\o''clock.png'"); // High-round escaping intact (PowerShell ''-doubling)
    expect(script).toContain('GetImageEncoders');   // real codec lookup (old GetCodecInfos() did not exist)
    expect(script).toContain("[System.Drawing.Imaging.Encoder]::Quality"); // real quality parameter
    expect(script).toContain('[long]85');           // quality literal preserved (zod-validated 1–100)
    expect(script).not.toContain('ImageEncodingFormat'); // fake type gone (FINDING 8 — never existed in .NET)
    expect(script).not.toContain('EncodedParameter');    // fake type gone (the real type is EncoderParameter)
  });

  test('linux: outputPath is single-quote wrapped — $(…), backticks and quotes are literal', () => {
    const malicious = '"; touch /tmp/pwned; #$(id)';
    const { cmd, args } = buildScreenshotCommand('linux', malicious, 'png', 90);
    expect(cmd).toBe('/bin/bash');
    expect(args[0]).toBe('-c');
    const script = args[1];
    const wrapped = `'${malicious}'`;
    expect(script.split(wrapped).length - 1).toBe(2); // both invocations carry the fully quoted form
    expect(script).not.toContain(`"${malicious}"`);   // the old double-quote wrapping (expansion surface) is gone
  });

  test('linux: embedded apostrophes use the POSIX close-escape-reopen sequence', () => {
    const { args } = buildScreenshotCommand('linux', "out'put.png", 'png', 90);
    expect(args[1]).toContain("'out'\\''put.png'");
    expect(bashSingleQuote("a'b")).toBe("'a'\\''b'");
    expect(bashSingleQuote('plain')).toBe("'plain'");
  });

  test('darwin: path stays a plain argv element (screencapture — no shell involved)', () => {
    const { cmd, args } = buildScreenshotCommand('darwin', "a'b;$(id).png", 'png', 90);
    expect(cmd).toBe('screencapture');
    expect(args).toEqual(['-m', '-x', "a'b;$(id).png"]);
  });
});

describe('FINDING 2 — JPEG SOF dimension parser (real sharp fixtures + synthetic DHT-before-SOF)', () => {
  let dir: string;

  beforeAll(async () => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'jpeg-dim-pin-'));
    const hd = Buffer.alloc(1920 * 1080 * 3, 128);
    writeFileSync(path.join(dir, 'hd.jpg'), await sharp(hd, { raw: { width: 1920, height: 1080, channels: 3 } }).jpeg({ quality: 80 }).toBuffer());
    const small = Buffer.alloc(320 * 240 * 3, 200);
    writeFileSync(path.join(dir, 'prog.jpg'), await sharp(small, { raw: { width: 320, height: 240, channels: 3 } }).jpeg({ progressive: true }).toBuffer());
    // Synthetic: SOI + DHT segment (old mask matched 0xC4 and would mis-read its payload as dims:
    // height 0x0001=1, width 0x0203=515) + SOF0 carrying the real 1920x1080 dims.
    const dhtPayload = Buffer.from([0x00, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10]);
    const dht = Buffer.concat([Buffer.from([0xFF, 0xC4, 0x00, 0x02 + dhtPayload.length]), dhtPayload]);
    const sof0 = Buffer.from([
      0xFF, 0xC0, 0x00, 0x10, // marker + length (16 = 2 len + 1 precision + 2 height + 2 width + 3x3 component specs)
      0x08,                   // precision
      0x04, 0x38,             // height 1080
      0x07, 0x80,             // width 1920
      0x01, 0x11, 0x00, 0x02, 0x11, 0x00, 0x03, 0x11, 0x00,
    ]);
    writeFileSync(path.join(dir, 'dht-before-sof.jpg'), Buffer.concat([Buffer.from([0xFF, 0xD8]), dht, sof0]));
  }, 30_000);

  afterAll(() => { try { rmSync(dir, { recursive: true }); } catch { /* best effort on Windows locks */ } });

  test('real 1920x1080 JPEG parses to exactly 1920x1080 (old off-by-one: width 14343, height 2052)', () => {
    expect(getImageDimensions(path.join(dir, 'hd.jpg'))).toEqual({ width: 1920, height: 1080 });
  });

  test('progressive JPEG (SOF2, marker 0xC2) parses to exactly 320x240', () => {
    expect(getImageDimensions(path.join(dir, 'prog.jpg'))).toEqual({ width: 320, height: 240 });
  });

  test('DHT (0xC4) before SOF is skipped, not mis-parsed as a frame header', () => {
    expect(getImageDimensions(path.join(dir, 'dht-before-sof.jpg'))).toEqual({ width: 1920, height: 1080 });
  });

  test('non-image buffer still returns null (behavior preserved)', () => {
    const p = path.join(dir, 'not-an-image.jpg');
    writeFileSync(p, Buffer.from([0x00, 0x01, 0x02, 0x03]));
    expect(getImageDimensions(p)).toBeNull();
  });
});

describe('FINDING 3 — chart HTML/JS embedding is injection-safe (all chart types)', () => {
  const data = [{ label: 'a', value: 1 }];
  const ALL_TYPES = ['bar', 'line', 'pie', 'scatter', 'doughnut', 'radar', 'polarArea'] as const;
  const LABEL_TYPES = ['bar', 'line', 'pie', 'doughnut', 'radar', 'polarArea'] as const; // scatter does not embed data labels

  test('title `</title><script>` breakout: HTML-escaped in <title>, \\u003c-escaped in the script block', () => {
    const evil = '</title><script>alert(1)</script>';
    const html = buildChartHtml({ type: 'bar', data, title: evil });
    expect(html).toContain('<title>&lt;/title&gt;&lt;script&gt;alert(1)&lt;/script&gt;</title>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('\\u003cscript>'); // `<` neutralized (only `<` can close a script element)
    expect(html.split('</script>').length - 1).toBe(2); // exactly the two real script elements remain
  });

  test('every chart type neutralizes a </script> title breakout', () => {
    for (const type of ALL_TYPES) {
      const html = buildChartHtml({ type, data, title: '</script><script>alert(3)</script>' });
      expect(html).not.toContain('<script>alert(3)</script>');
      expect(html).toContain('\\u003c/script>');
      expect(html).toContain('&lt;script&gt;');
      expect(html.split('</script>').length - 1).toBe(2);
    }
  });

  test('labels carrying a </script><script> payload are neutralized (types that embed labels)', () => {
    for (const type of LABEL_TYPES) {
      const html = buildChartHtml({ type, data: [{ label: '</script><script>alert(4)</script>', value: 1 }], title: 't' });
      expect(html).not.toContain('</script><script>');
      expect(html).toContain('\\u003c/script>');
      expect(html.split('</script>').length - 1).toBe(2);
    }
  });

  test('custom colors carrying markup are neutralized through the JSON embedding', () => {
    const html = buildChartHtml({ type: 'bar', data, title: 't', colors: ['"><script>alert(5)</script>'] });
    expect(html).not.toContain('<script>alert(5)</script>');
    expect(html).toContain('\\u003cscript>');
    expect(html.split('</script>').length - 1).toBe(2);
  });

  test('trailing backslash + quotes in title survive the embedded-JS string round-trip', () => {
    const nasty = "it's a \"test\" C:\\path\\ \\";
    const html = buildChartHtml({ type: 'line', data, title: nasty });
    const m = html.match(/label:\s*("(?:[^"\\]|\\.)*")/);
    expect(m).not.toBeNull();
    expect(JSON.parse(m![1])).toBe(nasty);
  });

  test('benign chart keeps its shape: type literal, labels JSON, plain title text, canvas', () => {
    const html = buildChartHtml({ type: 'bar', data: [{ label: 'Q1', value: 10 }, { label: 'Q2', value: 20 }], title: 'My Chart' });
    expect(html).toContain("type: 'bar'");
    expect(html).toContain('labels: ["Q1","Q2"]');
    expect(html).toContain('label: "My Chart"');
    expect(html).toContain('text: "My Chart"');
    expect(html).toContain('<title>My Chart</title>');
    expect(html).toContain('<canvas id="myChart"></canvas>');
    expect(html.split('</script>').length - 1).toBe(2);
  });

  test('ampersand in title is HTML-escaped in the <title> element', () => {
    const html = buildChartHtml({ type: 'pie', data, title: 'A & B' });
    expect(html).toContain('<title>A &amp; B</title>');
  });
});