import { fillRows, toColumns } from './menu-columns';

jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn(async () => undefined) }));

describe('menu items per row', () => {
  it('reads the saved choice, 4 by default', () => {
    expect(toColumns('4')).toBe(4);
    expect(toColumns('2')).toBe(2);
    expect(toColumns(null)).toBe(4);
    expect(toColumns('7')).toBe(4);
  });
  it('fills the last row so a lone dish keeps its size', () => {
    expect(fillRows(['a', 'b', 'c'], 2)).toEqual(['a', 'b', 'c', null]);
    expect(fillRows(['a', 'b', 'c'], 4)).toEqual(['a', 'b', 'c', null]);
    expect(fillRows(['a', 'b', 'c', 'd', 'e'], 4)).toEqual(['a', 'b', 'c', 'd', 'e', null, null, null]);
    expect(fillRows(['a', 'b'], 2)).toEqual(['a', 'b']);
    expect(fillRows([], 4)).toEqual([]);
  });
});
