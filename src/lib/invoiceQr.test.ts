import { describe, expect, it } from 'vitest';
import { QR_TEXT_MAX, qrRows, qrSvg } from './invoiceQr';

/** Reads the drawing back into a grid of dark/light modules, the way a scanner would see it (quiet zone cut off). */
function gridOf(svg: string): boolean[][] {
  const box = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)?.[1]);
  const size = box - 8;
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const path = /<path d="([^"]*)"/.exec(svg)?.[1] ?? '';
  for (const m of path.matchAll(/M(\d+) (\d+)h(\d+)v1h-(\d+)z/g)) {
    const [x, y, w, back] = [Number(m[1]) - 4, Number(m[2]) - 4, Number(m[3]), Number(m[4])];
    expect(back).toBe(w); // every rectangle closes on itself
    for (let i = 0; i < w; i++) grid[y][x + i] = true;
  }
  return grid;
}

/**
 * The grid of https://darolfath.com at level M, written out by hand ('#' dark). It was decoded back from a printed invoice with the
 * operating system's own barcode reader (result: https://darolfath.com), so a drawing that is mirrored, turned, inverted or built
 * from another text or error-correction level fails here even though it would still look like a QR code.
 */
const DAROLFATH_GRID = [
    '#######..#..##....#######',
    '#.....#...#.####..#.....#',
    '#.###.#.###.#..#..#.###.#',
    '#.###.#.##..###...#.###.#',
    '#.###.#.#.##....#.#.###.#',
    '#.....#.#...##.#..#.....#',
    '#######.#.#.#.#.#.#######',
    '........###...###........',
    '#.#####..###.####.#####..',
    '.#..##.#....##..#..#...#.',
    '##...##.#..######.#..#.##',
    '.###.#.#..#.#.##.###....#',
    '##....##..#.####.##.#.###',
    '###..#.#.#...#..##.#.#.#.',
    '#..#.########.##..####.##',
    '#.......##.#..#.#..##...#',
    '#.....##...#...######.#..',
    '........##..##.##...##...',
    '#######...#..##.#.#.#.###',
    '#.....#.##..##..#...##.##',
    '#.###.#.###.#.#######.###',
    '#.###.#.##.....#.##.#####',
    '#.###.#.#..##...#....##.#',
    '#.....#....#..####.###..#',
    '#######.#.##.....#.######',
  ];

describe('qrRows', () => {
  it('is exactly the grid that a real scanner reads as https://darolfath.com', () => {
    expect(qrRows('https://darolfath.com').map((r) => r.map((b) => (b ? '#' : '.')).join(''))).toEqual(DAROLFATH_GRID);
    expect(DAROLFATH_GRID).toHaveLength(25);
  });
  it('is a square grid, 4v+17 modules wide', () => {
    const rows = qrRows('https://darolfath.com');
    expect(rows.length).toBe(25); // version 2 holds this address at level M
    for (const r of rows) expect(r).toHaveLength(25);
  });
  it('is the same drawing every time for the same text, and a different one for another text', () => {
    expect(qrRows('https://darolfath.com')).toEqual(qrRows('https://darolfath.com'));
    expect(qrRows('https://darolfath.com')).not.toEqual(qrRows('https://darolfath.org'));
  });
  it('refuses nothing, an over-long text, and a non-text', () => {
    expect(() => qrRows('')).toThrow();
    expect(QR_TEXT_MAX).toBe(200);
    expect(() => qrRows('a'.repeat(201))).toThrow();
    expect(() => qrRows('a'.repeat(QR_TEXT_MAX + 1))).toThrow();
    expect(() => qrRows(undefined as unknown as string)).toThrow();
    expect(() => qrRows(42 as unknown as string)).toThrow();
    expect(qrRows('a'.repeat(QR_TEXT_MAX)).length).toBeGreaterThan(25);
  });
  it('has the three finder squares, the timing lines and the fixed dark module every QR code has', () => {
    for (const text of ['https://darolfath.com', 'x', 'https://darolfath.com/store?utm=invoice']) {
      const g = qrRows(text);
      const n = g.length;
      const finder = (r: number, c: number) => {
        for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
          const edge = i === 0 || i === 6 || j === 0 || j === 6;
          const core = i >= 2 && i <= 4 && j >= 2 && j <= 4;
          expect(g[r + i][c + j]).toBe(edge || core);
        }
      };
      finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
      for (let i = 8; i < n - 8; i++) {
        expect(g[6][i]).toBe(i % 2 === 0);
        expect(g[i][6]).toBe(i % 2 === 0);
      }
      expect(g[n - 8][8]).toBe(true);
    }
  });
});

describe('qrSvg', () => {
  const svg = qrSvg('https://darolfath.com', 'QR darolfath.com');
  it('draws exactly the modules qrRows says, with a 4-module quiet zone, in one path', () => {
    expect(gridOf(svg)).toEqual(qrRows('https://darolfath.com'));
    expect(svg).toContain('viewBox="0 0 33 33"'); // 25 + 2 * 4
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg).toContain('<rect width="33" height="33" fill="#fff"/>'); // the quiet zone is white, never transparent
  });
  it('merges each horizontal run into one rectangle (smaller than one square per module)', () => {
    const rects = (/<path d="([^"]*)"/.exec(svg)?.[1] ?? '').match(/M/g)?.length ?? 0;
    const dark = qrRows('https://darolfath.com').flat().filter(Boolean).length;
    expect(rects).toBeLessThan(dark);
    expect(rects).toBeGreaterThan(40);
  });
  it('is labelled for screen readers, with nothing in the label that could become markup', () => {
    expect(svg).toContain('role="img" aria-label="QR darolfath.com"');
    const evil = qrSvg('https://darolfath.com', '"><script>alert(1)</script>');
    expect(evil).not.toContain('<script');
    const label = /aria-label="([^"]*)"/.exec(evil)?.[1] ?? '';
    expect(label).not.toMatch(/[<>"'&]/); // the attribute ends where we end it, whatever the label held
    expect(evil.match(/aria-label=/g)).toHaveLength(1);
    expect(qrSvg('https://darolfath.com')).toContain('aria-hidden="true"');
  });
  it('gives nothing (rather than a code nobody can scan) when it cannot be made', () => {
    expect(qrSvg('')).toBe('');
    expect(qrSvg('a'.repeat(QR_TEXT_MAX + 1))).toBe('');
  });
  it('loads nothing from the network', () => {
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/); // only the SVG namespace is a URL
    expect(svg).not.toContain('<image');
    expect(svg).not.toContain('href=');
  });
});
