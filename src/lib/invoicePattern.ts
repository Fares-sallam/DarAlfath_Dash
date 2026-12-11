// The first row of the house crescent pattern (public/patterns/brand-pattern.svg: three rows of 68.2 units in a 226.8-unit tile),
// kept as data so the invoice can draw it as exact vector strips. A strip is cut on the motifs' own edges (not through them), which
// a background-image cannot promise: the browser rounds the tile to whole pixels and the cut falls inside a crescent.
// Each entry: [colour, [[x offset, path d], ...]].
const ROW: Array<[string, Array<[string, string]>]> = [
  ['#054180', [
    ['-11.55', 'M 14.25 1.5 L 27.47 1.5 C 27.47 1.5 21.66 19.94 39.74 34.1 C 39.74 34.1 11.01 27.72 14.25 1.5 Z'],
    ['215.25', 'M 14.25 1.5 L 27.47 1.5 C 27.47 1.5 21.66 19.94 39.74 34.1 C 39.74 34.1 11.01 27.72 14.25 1.5 Z'],
    ['-11.55', 'M 65.55 66.7 L 52.33 66.7 C 52.33 66.7 58.15 48.26 40.06 34.1 C 45.25 35.25 68.94 39.33 65.55 66.7 Z'],
    ['215.25', 'M 65.55 66.7 L 52.33 66.7 C 52.33 66.7 58.15 48.26 40.06 34.1 C 45.25 35.25 68.94 39.33 65.55 66.7 Z'],
    ['45.15', 'M 14.25 1.5 L 27.47 1.5 C 27.47 1.5 21.66 19.94 39.74 34.1 C 39.74 34.1 11.01 27.72 14.25 1.5 Z'],
    ['271.95', 'M 14.25 1.5 L 27.47 1.5 C 27.47 1.5 21.66 19.94 39.74 34.1 C 39.74 34.1 11.01 27.72 14.25 1.5 Z'],
    ['45.15', 'M 66.55 1.5 L 53.33 1.5 C 53.33 1.5 59.14 19.94 41.06 34.1 C 41.06 34.1 69.79 27.72 66.55 1.5 Z'],
    ['271.95', 'M 66.55 1.5 L 53.33 1.5 C 53.33 1.5 59.14 19.94 41.06 34.1 C 41.06 34.1 69.79 27.72 66.55 1.5 Z'],
    ['45.15', 'M 14.25 66.7 L 27.47 66.7 C 27.47 66.7 21.66 48.26 39.74 34.1 C 39.74 34.1 11.01 40.48 14.25 66.7 Z'],
    ['271.95', 'M 14.25 66.7 L 27.47 66.7 C 27.47 66.7 21.66 48.26 39.74 34.1 C 39.74 34.1 11.01 40.48 14.25 66.7 Z'],
    ['101.85', 'M 66.55 1.5 L 53.33 1.5 C 53.33 1.5 59.14 19.94 41.06 34.1 C 41.06 34.1 69.79 27.72 66.55 1.5 Z'],
    ['158.55', 'M 14.25 1.5 L 27.47 1.5 C 27.47 1.5 21.66 19.94 39.74 34.1 C 39.74 34.1 11.01 27.72 14.25 1.5 Z'],
    ['158.55', 'M 66.55 1.5 L 53.33 1.5 C 53.33 1.5 59.14 19.94 41.06 34.1 C 41.06 34.1 69.79 27.72 66.55 1.5 Z'],
  ]],
  ['#2aa3ab', [
    ['-11.55', 'M 66.55 1.5 L 53.33 1.5 C 53.33 1.5 59.14 19.94 41.06 34.1 C 41.06 34.1 69.79 27.72 66.55 1.5 Z'],
    ['215.25', 'M 66.55 1.5 L 53.33 1.5 C 53.33 1.5 59.14 19.94 41.06 34.1 C 41.06 34.1 69.79 27.72 66.55 1.5 Z'],
    ['-11.55', 'M 14.25 66.7 L 27.47 66.7 C 27.47 66.7 21.66 48.26 39.74 34.1 C 39.74 34.1 11.01 40.48 14.25 66.7 Z'],
    ['215.25', 'M 14.25 66.7 L 27.47 66.7 C 27.47 66.7 21.66 48.26 39.74 34.1 C 39.74 34.1 11.01 40.48 14.25 66.7 Z'],
    ['45.15', 'M 65.55 66.7 L 52.33 66.7 C 52.33 66.7 58.15 48.26 40.06 34.1 C 45.25 35.25 68.94 39.33 65.55 66.7 Z'],
    ['271.95', 'M 65.55 66.7 L 52.33 66.7 C 52.33 66.7 58.15 48.26 40.06 34.1 C 45.25 35.25 68.94 39.33 65.55 66.7 Z'],
    ['101.85', 'M 65.55 66.7 L 52.33 66.7 C 52.33 66.7 58.15 48.26 40.06 34.1 C 45.25 35.25 68.94 39.33 65.55 66.7 Z'],
    ['101.85', 'M 14.25 66.7 L 27.47 66.7 C 27.47 66.7 21.66 48.26 39.74 34.1 C 39.74 34.1 11.01 40.48 14.25 66.7 Z'],
    ['158.55', 'M 65.55 66.7 L 52.33 66.7 C 52.33 66.7 58.15 48.26 40.06 34.1 C 45.25 35.25 68.94 39.33 65.55 66.7 Z'],
    ['158.55', 'M 14.25 66.7 L 27.47 66.7 C 27.47 66.7 21.66 48.26 39.74 34.1 C 39.74 34.1 11.01 40.48 14.25 66.7 Z'],
  ]],
  ['#067e70', [
    ['101.85', 'M 14.25 1.5 L 27.47 1.5 C 27.47 1.5 21.66 19.94 39.74 34.1 C 39.74 34.1 11.01 27.72 14.25 1.5 Z'],
  ]],
];

const TILE_W = 226.8;
const ROW_H = 68.2;
// where the first row's drawing really begins and ends inside a tile (measured on the artwork)
const FIRST_X = 2.3;
const LAST_X = 225.4;
const TOP_Y = 1.45;
const DRAWN_H = 65.22;

/** The shared pattern definition: put it once on the page; the strips below refer to it. */
export function patternDefsSvg(): string {
  const groups = ROW.map(([colour, paths]) => `<g fill="${colour}">${paths.map(([x, d]) => `<path transform="translate(${x} 0)" d="${d}"/>`).join('')}</g>`).join('');
  return `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs><pattern id="daf-row" width="${TILE_W}" height="${ROW_H}" patternUnits="userSpaceOnUse">${groups}</pattern></defs></svg>`;
}

/** One strip of the pattern, `tiles` tiles wide (4 motifs each), as wide as its container, starting and ending on whole motifs. */
export function patternStripSvg(tiles: number, className = 'frieze'): string {
  const width = (tiles - 1) * TILE_W + LAST_X - FIRST_X;
  return `<svg class="${className}" viewBox="${FIRST_X} ${TOP_Y} ${width.toFixed(2)} ${DRAWN_H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false"><rect x="0" y="0" width="${(tiles * TILE_W).toFixed(2)}" height="${ROW_H}" fill="url(#daf-row)"/></svg>`;
}
