import { isBlank, parseRawCapture, toMonoBitmap, toMonoBitmapInSteps } from './bitmap';
import { Buffer } from 'buffer';

const px = (...rgba: number[][]) => new Uint8Array(rgba.flat());
const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const GREY = [200, 200, 200, 255]; // a smoothed text edge: prints black
const NEAR_WHITE = [230, 230, 230, 255];

describe('printer picture', () => {
  it('prints dark pixels black and light ones white, 8 dots a byte', () => {
    // one row, 8 pixels: B W B W G N W B
    const b = toMonoBitmap(px(BLACK, WHITE, BLACK, WHITE, GREY, NEAR_WHITE, WHITE, BLACK), 8, 1, 8);
    expect(b).toEqual({ width: 8, height: 1, bits: new Uint8Array([0b10101001]) });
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

describe('isBlank', () => {
  it('is blank with no black dot, not with one', () => {
    expect(isBlank({ width: 8, height: 2, bits: new Uint8Array([0, 0]) })).toBe(true);
    expect(isBlank({ width: 8, height: 2, bits: new Uint8Array([0, 0x10]) })).toBe(false);
  });
});

describe('toMonoBitmapInSteps', () => {
  it('gives the same picture as toMonoBitmap, done a slice at a time', async () => {
    const w = 37;
    const h = 211;
    const pixels = new Uint8Array(w * h * 4).map((_, i) => ((i * 7919) % 251 < 60 ? 20 : 255));
    const data = `${w}:${h}|${Buffer.from(pixels).toString('base64')}`;
    const decode = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'));
    const once = toMonoBitmap(parseRawCapture(data, decode).pixels, w, h, 32);
    const steps = await toMonoBitmapInSteps(data, 32, decode);
    expect(steps.width).toBe(once.width);
    expect(steps.height).toBe(once.height);
    expect(Array.from(steps.bits)).toEqual(Array.from(once.bits));
  });
});
