import { parseRawCapture, toMonoBitmap } from './bitmap';

const px = (...rgba: number[][]) => new Uint8Array(rgba.flat());
const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const GREY = [200, 200, 200, 255];

describe('printer picture', () => {
  it('prints dark pixels black and light ones white, 8 dots a byte', () => {
    // one row, 8 pixels: B W B W G W W B
    const b = toMonoBitmap(px(BLACK, WHITE, BLACK, WHITE, GREY, WHITE, WHITE, BLACK), 8, 1, 8);
    expect(b).toEqual({ width: 8, height: 1, bits: new Uint8Array([0b10100001]) });
  });
  it('rounds the width down to whole bytes and keeps every row', () => {
    const b = toMonoBitmap(px(...Array(10 * 2).fill(BLACK)), 10, 2, 10);
    expect(b.width).toBe(8);
    expect(Array.from(b.bits)).toEqual([0xff, 0xff]);
  });
  it('reads the capture header', () => {
    const r = parseRawCapture('2:1|AAAA', () => new Uint8Array([1, 2, 3]));
    expect(r).toEqual({ width: 2, height: 1, pixels: new Uint8Array([1, 2, 3]) });
    expect(() => parseRawCapture('nonsense', () => new Uint8Array())).toThrow();
  });
});
