import { CODE_LENGTH, formatCode, newPairingCode, normalizeAddress, pairingFrom, pairingLink, parsePairingLink } from './pairing';

describe('pairing with the main device', () => {
  it('makes codes from letters that cannot be mixed up', () => {
    const code = newPairingCode(new Uint8Array(16).map((_, i) => i * 37));
    expect(code).toHaveLength(CODE_LENGTH);
    expect(code).toMatch(/^[A-HJKMNP-Z2-9]+$/);
    expect(formatCode('ABCD2345')).toBe('ABCD 2345');
  });

  it('reads the address the way staff type it', () => {
    expect(normalizeAddress('192.168.1.20')).toBe('http://192.168.1.20:8787');
    expect(normalizeAddress(' 192.168.1.20:9000/ ')).toBe('http://192.168.1.20:9000');
    expect(normalizeAddress('http://10.0.0.5:8787')).toBe('http://10.0.0.5:8787');
    expect(normalizeAddress('')).toBeNull();
    expect(normalizeAddress('192.168.1.20/api/x')).toBeNull();
  });

  it('accepts the code with spaces, dashes and small letters, but not a wrong length or letter', () => {
    expect(pairingFrom('192.168.1.20', 'abcd-2345')).toEqual({ url: 'http://192.168.1.20:8787', code: 'ABCD2345' });
    expect(pairingFrom('192.168.1.20', 'ABCD234')).toBeNull();
    expect(pairingFrom('192.168.1.20', 'ABCD2340')).toBeNull(); // 0 is never used
    expect(pairingFrom('', 'ABCD2345')).toBeNull();
  });

  it('reads back the QR code it shows, and ignores other QR codes', () => {
    const p = { url: 'http://192.168.1.20:8787', code: 'ABCD2345' };
    expect(parsePairingLink(pairingLink(p))).toEqual(p);
    expect(parsePairingLink('https://example.com/menu?table=1')).toBeNull();
    expect(parsePairingLink('8851234567890')).toBeNull();
  });
});
