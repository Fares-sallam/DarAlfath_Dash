import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { create } from 'qrcode';
import { QR_IMAGE, QR_TARGET } from './invoice';

// The invoice prints the owner's own branded QR file. These tests pin the file and prove, without a scanner, that it is the QR code of
// QR_TARGET (the standard code of that address at error-correction level H, version 4, mask 6, with the middle left for the logo).

const file = resolve(__dirname, '../../public', QR_IMAGE.replace(/^\//, ''));
const svg = readFileSync(file, 'utf8');

/** The owner's file as handed over (qr-darolfath.svg). When he supplies a new QR, replace the file AND this value. */
const SHA256 = '082926910b01a087b086ca04c928288428173f652a926f8745a87a9496832bd1';

const modules = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="88\.0" height="88\.0" rx="[\d.]+"\/>/g)]
  .map((m) => ({ row: Math.round((Number(m[2]) - 6) / 100) - 4, col: Math.round((Number(m[1]) - 6) / 100) - 4 }));
/** The white plate the logo sits on (the middle of the code that is left out), in module units. */
const logo = (() => {
  const m = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="[\d.]+" fill="#fff"\/>\s*<rect[^>]*fill="none" stroke="#2aa3ab"/.exec(svg);
  expect(m, 'the white plate under the logo').not.toBeNull();
  const [x, y, w, h] = m!.slice(1).map(Number);
  return { c0: x / 100 - 4, c1: (x + w) / 100 - 4, r0: y / 100 - 4, r1: (y + h) / 100 - 4 };
})();

describe('the branded QR file on the invoice', () => {
  it('is the file the owner gave, byte for byte', () => {
    expect(createHash('sha256').update(readFileSync(file)).digest('hex')).toBe(SHA256);
  });
  it('names the address it opens, and that is the one the invoice says it opens', () => {
    expect(/<title>[^<]*(https:\/\/[^\s<]+)<\/title>/.exec(svg)?.[1]).toBe(QR_TARGET);
    expect(QR_TARGET).toBe('https://darolfath.com/ar');
  });
  it('is inert: no script, no event handler, no network address (the logo is embedded as data)', () => {
    expect(svg).not.toMatch(/<script|<foreignObject|\son[a-z]+\s*=|javascript:/i);
    const links = [...svg.matchAll(/(?:xlink:)?href="([^"]*)"/g)].map((m) => m[1]);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatch(/^data:image\/png;base64,/);
    expect(svg.replace(/xmlns(:\w+)?="[^"]*"/g, '')).not.toMatch(/https?:\/\/(?!darolfath\.com\/ar<)/);
  });
  it('is the QR code of that address: every dark module is where the standard code has one, and only the logo area is left out', () => {
    const q = create(QR_TARGET, { errorCorrectionLevel: 'H', version: 4, maskPattern: 6 });
    const n: number = q.modules.size;
    expect(n).toBe(33);
    const have = new Set(modules.map((m) => `${m.row},${m.col}`));
    expect(have.size).toBe(modules.length); // no module drawn twice
    const finder = (r: number, c: number) => (r < 8 && c < 8) || (r < 8 && c >= n - 8) || (r >= n - 8 && c < 8); // drawn as the three framed squares
    const behindLogo = (r: number, c: number) => c + 1 > logo.c0 && c < logo.c1 && r + 1 > logo.r0 && r < logo.r1;
    let missing = 0;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (finder(r, c)) continue;
        const want = q.modules.get(r, c) === 1;
        const got = have.has(`${r},${c}`);
        expect(want || !got, `module ${r},${c} is drawn but the code has none there`).toBe(true);
        if (want && !got) {
          missing++;
          expect(behindLogo(r, c), `module ${r},${c} is missing outside the logo`).toBe(true);
        }
      }
    }
    // what the logo hides is well within what level H can rebuild (30%): here it is a few percent of the code
    expect(missing).toBeGreaterThan(0);
    expect(missing / (n * n)).toBeLessThan(0.06);
    expect(((logo.c1 - logo.c0) * (logo.r1 - logo.r0)) / (n * n)).toBeLessThan(0.1); // the plate itself covers under a tenth of the code
  });
  it('is drawn on white with its own quiet zone (4 modules), so it scans on any background', () => {
    expect(svg).toContain('viewBox="0 0 4100 4100"'); // 33 modules + 2 x 4
    expect(svg).toMatch(/<rect width="4100" height="4100" fill="#fff"\/>/);
  });
});
