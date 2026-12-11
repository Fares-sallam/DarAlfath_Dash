// The part of the `qrcode` package the invoice uses (its own typings are not installed here): the module matrix of a code.
declare module 'qrcode' {
  export interface QRCodeBitMatrix {
    size: number;
    get(row: number, col: number): number;
  }
  export interface QRCodeObject {
    modules: QRCodeBitMatrix;
    version: number;
  }
  export function create(text: string, options?: { errorCorrectionLevel?: 'L' | 'M' | 'Q' | 'H' }): QRCodeObject;
}
