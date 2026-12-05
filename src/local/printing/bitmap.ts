/** A 1-bit picture for the printer, as kh-pos's escpos.ts takes it (core/lib/printing/escpos.ts MonoBitmap). */
export interface MonoBitmap {
  /** Width in dots; a multiple of 8. */
  width: number;
  height: number;
  /** 1 bit per dot, 1 = black, rows of width/8 bytes, most significant bit first. */
  bits: Uint8Array;
}

/** Light grey and lighter print as white; anything darker as black (kh-pos render.ts uses the same level). */
export const THRESHOLD = 170;

/**
 * Turns a react-native-view-shot "raw" capture (4 bytes a pixel) into the printer's 1-bit picture, `width` dots
 * wide (a multiple of 8; extra pixels on the right are cut, missing ones are white). A pixel is black when its
 * darkest byte is under the threshold: that holds for ARGB and RGBA alike, as the page is opaque white.
 */
export function toMonoBitmap(pixels: Uint8Array, srcWidth: number, srcHeight: number, width: number): MonoBitmap {
  const w = Math.max(8, Math.floor(width / 8) * 8);
  const rowBytes = w / 8;
  const bits = new Uint8Array(rowBytes * srcHeight);
  for (let y = 0; y < srcHeight; y++) {
    for (let x = 0; x < Math.min(w, srcWidth); x++) {
      const i = (y * srcWidth + x) * 4;
      const darkest = Math.min(pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!);
      if (darkest < THRESHOLD) bits[y * rowBytes + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
  return { width: w, height: srcHeight, bits };
}

/** Splits a view-shot raw capture with result "base64": an ASCII "width:height|" header, then base64 pixels. */
export function parseRawCapture(data: string, decodeBase64: (b64: string) => Uint8Array): { width: number; height: number; pixels: Uint8Array } {
  const bar = data.indexOf('|');
  const m = /^(\d+):(\d+)$/.exec(data.slice(0, bar));
  if (bar < 0 || !m) throw new Error('Unexpected capture format');
  return { width: Number(m[1]), height: Number(m[2]), pixels: decodeBase64(data.slice(bar + 1)) };
}
