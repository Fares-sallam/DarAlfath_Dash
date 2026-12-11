// A QR code drawn as vector (one path), so it prints sharp at any size and needs no image file. Pure: same text, same drawing.
import { create } from 'qrcode';

/** Quiet zone around the code, in modules (the specification asks for 4). */
const QUIET = 4;
/** Far more than any address the invoice carries; a longer text is refused rather than printed as a code nobody can scan. */
export const QR_TEXT_MAX = 200;

/** The dark modules of a code, row by row (true = dark). Throws when the text is empty, too long, or cannot be encoded. */
export function qrRows(text: string): boolean[][] {
  if (typeof text !== 'string' || text.length === 0 || text.length > QR_TEXT_MAX) throw new Error('QR text must be 1-200 characters');
  const { modules } = create(text, { errorCorrectionLevel: 'M' });
  const rows: boolean[][] = [];
  for (let r = 0; r < modules.size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < modules.size; c++) row.push(modules.get(r, c) === 1);
    rows.push(row);
  }
  return rows;
}

/**
 * The code as an inline <svg> (dark modules on white, with its quiet zone), or '' when it cannot be made.
 * Each horizontal run of dark modules is one rectangle of the single path, so the drawing stays small.
 */
export function qrSvg(text: string, label = ''): string {
  let rows: boolean[][];
  try { rows = qrRows(text); } catch { return ''; }
  const size = rows.length;
  const parts: string[] = [];
  rows.forEach((row, y) => {
    let x = 0;
    while (x < size) {
      if (!row[x]) { x++; continue; }
      let end = x;
      while (end < size && row[end]) end++;
      parts.push(`M${x + QUIET} ${y + QUIET}h${end - x}v1h-${end - x}z`);
      x = end;
    }
  });
  const box = size + QUIET * 2;
  const aria = label ? ` role="img" aria-label="${label.replace(/[^\p{L}\p{N} ._:/-]/gu, '')}"` : ' aria-hidden="true"';
  return `<svg class="qr" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box} ${box}" shape-rendering="crispEdges"${aria}>`
    + `<rect width="${box}" height="${box}" fill="#fff"/><path d="${parts.join('')}" fill="#0b2a3a"/></svg>`;
}
