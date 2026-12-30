/** A 1-bit picture for the printer, as kh-pos's escpos.ts takes it (core/lib/printing/escpos.ts MonoBitmap). */
export interface MonoBitmap {
  /** Width in dots; a multiple of 8. */
  width: number;
  height: number;
  /** 1 bit per dot, 1 = black, rows of width/8 bytes, most significant bit first. */
  bits: Uint8Array;
}

/**
 * Only near-white prints as white; any grey prints black. Text is drawn smoothed (grey edges), and thin strokes
 * (Khmer letters, the riel sign) are mostly grey: a lower level lost them and the text printed broken.
 */
export const THRESHOLD = 210;

/**
 * Turns a react-native-view-shot "raw" capture (4 bytes a pixel) into the printer's 1-bit picture, `width` dots
 * wide (a multiple of 8; extra pixels on the right are cut, missing ones are white). A pixel is black when its
 * darkest byte is under the threshold: that holds for ARGB and RGBA alike, as the page is opaque white.
 */
export function toMonoBitmap(pixels: Uint8Array, srcWidth: number, srcHeight: number, width: number): MonoBitmap {
  const w = Math.max(8, Math.floor(width / 8) * 8);
  const bits = new Uint8Array((w / 8) * srcHeight);
  monoRows(pixels, srcWidth, w, 0, srcHeight, bits);
  return { width: w, height: srcHeight, bits };
}

/** Rows y0..y1 of toMonoBitmap into `bits` (so a big picture can be done a part at a time). */
export function monoRows(pixels: Uint8Array, srcWidth: number, w: number, y0: number, y1: number, bits: Uint8Array): void {
  const rowBytes = w / 8;
  const cols = Math.min(w, srcWidth);
  for (let y = y0; y < y1; y++) {
    let i = y * srcWidth * 4;
    const row = y * rowBytes;
    for (let x = 0; x < cols; x++, i += 4) {
      const a = pixels[i]!;
      const b = pixels[i + 1]!;
      const c = pixels[i + 2]!;
      const d = pixels[i + 3]!;
      if (a < THRESHOLD || b < THRESHOLD || c < THRESHOLD || d < THRESHOLD) bits[row + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
}

const pause = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * toMonoBitmap of a raw capture, decoded and converted a slice at a time with a pause between slices, so the app
 * (taps, the cart, other requests) keeps running while a kitchen ticket is prepared.
 */
export async function toMonoBitmapInSteps(data: string, width: number, decodeBase64: (b64: string) => Uint8Array): Promise<MonoBitmap> {
  const bar = data.indexOf('|');
  const m = /^(\d+):(\d+)$/.exec(data.slice(0, bar));
  if (bar < 0 || !m) throw new Error('Unexpected capture format');
  const srcWidth = Number(m[1]);
  const srcHeight = Number(m[2]);
  const w = Math.max(8, Math.floor(width / 8) * 8);
  const bits = new Uint8Array((w / 8) * srcHeight);
  const ROWS = 64;
  const rowChars = (srcWidth * 4 * ROWS * 4) / 3; // base64 of ROWS rows: a multiple of 4 characters (3 bytes each)
  const step = Math.floor(rowChars / 4) * 4;
  let y = 0;
  let carry = new Uint8Array(0);
  for (let at = bar + 1; at < data.length; at += step) {
    const chunk = decodeBase64(data.slice(at, Math.min(at + step, data.length)));
    const pixels = carry.length ? concat(carry, chunk) : chunk;
    const rows = Math.min(srcHeight - y, Math.floor(pixels.length / (srcWidth * 4)));
    if (rows > 0) monoRowsAt(pixels, srcWidth, w, rows, bits, y);
    carry = pixels.slice(rows * srcWidth * 4);
    y += rows;
    await pause();
  }
  return { width: w, height: srcHeight, bits };
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/** `rows` rows starting at pixels[0] are rows y.. of the picture. */
function monoRowsAt(pixels: Uint8Array, srcWidth: number, w: number, rows: number, bits: Uint8Array, y: number) {
  const rowBytes = w / 8;
  monoRows(pixels, srcWidth, w, 0, rows, bits.subarray(y * rowBytes, (y + rows) * rowBytes));
}

/** Splits a view-shot raw capture with result "base64": an ASCII "width:height|" header, then base64 pixels. */
export function parseRawCapture(data: string, decodeBase64: (b64: string) => Uint8Array): { width: number; height: number; pixels: Uint8Array } {
  const bar = data.indexOf('|');
  const m = /^(\d+):(\d+)$/.exec(data.slice(0, bar));
  if (bar < 0 || !m) throw new Error('Unexpected capture format');
  return { width: Number(m[1]), height: Number(m[2]), pixels: decodeBase64(data.slice(bar + 1)) };
}

/** No black dot at all: a page captured before it was drawn (a real printout always has some text). */
export function isBlank(b: MonoBitmap): boolean {
  for (let i = 0; i < b.bits.length; i++) if (b.bits[i] !== 0) return false;
  return true;
}
