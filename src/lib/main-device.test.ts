import { getConnection, saveConnection } from './connection';
import { changeMainAddress, checkMainDevice, isSameMainDevice, type AddressChangeDeps } from './main-device';
import { SyncEngine } from './offline/engine';
import { dish, FakeServer } from './offline/fake-server';
import { MemoryStore } from './offline/memory-store';
import type { NewCommand } from './offline/types';
import { PAIR_HEADER, type Pairing } from './pairing';

// jest puts this above the imports
const mockSaved = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItem: (k: string) => mockSaved.get(k) ?? null,
  setItem: (k: string, v: string) => void mockSaved.set(k, v),
}));

const OLD: Pairing = { url: 'http://10.1.100.5:8787', code: 'ABCD2345' };
const NEW_URL = 'http://10.1.110.7:8787';

/** A main device answering at one address with one pairing code, as local/lan-handler.ts does. */
const mainDeviceAt = (url: string, code: string) =>
  (async (target: string, init: { headers: Record<string, string> }) => {
    if (!target.startsWith(`${url}/`)) throw new Error('Failed to connect');
    if (init.headers[PAIR_HEADER] !== code) return { status: 403, json: async () => ({ success: false }) };
    return { status: 200, json: async () => ({ success: true, result: true }) };
  }) as unknown as typeof fetch;

const add = (id: string, lineId: string): NewCommand => ({
  id,
  userId: 'u1',
  kind: 'addLine',
  tableId: 't1',
  createdAt: 1,
  payload: { lineId, product: dish('v1'), qty: 2, options: [], note: '', warehouseId: 'w1', capEnabled: false },
});

function deps(code = OLD.code, url = NEW_URL) {
  const release = jest.fn();
  const d = {
    check: (p: Pairing) => checkMainDevice(p, mainDeviceAt(url, code)),
    release,
    hold: jest.fn(async (): Promise<() => void> => release),
    save: jest.fn(),
  };
  return d satisfies AddressChangeDeps & { release: unknown };
}

describe("the main device's address changes", () => {
  it('saves only the new address: the pairing code stays, and it is still there after a restart', async () => {
    saveConnection({ kind: 'main', ...OLD });
    const d = { ...deps(), save: (p: Pairing) => saveConnection({ kind: 'main', ...p }) };
    expect(await changeMainAddress(OLD, '10.1.110.7', d)).toBe('ok');
    expect(getConnection()).toEqual({ kind: 'main', url: NEW_URL, code: OLD.code });
    jest.isolateModules(() => {
      const again = jest.requireActual<typeof import('./connection')>('./connection');
      expect(again.getConnection()).toEqual({ kind: 'main', url: NEW_URL, code: OLD.code });
    });
  });

  it('saves nothing when the address is wrong, unchanged, silent, or another main device', async () => {
    const cases: [string, ReturnType<typeof deps>, string][] = [
      ['not an address/x', deps(), 'badAddress'],
      ['10.1.100.5', deps(), 'sameAddress'],
      ['10.1.110.8', deps(), 'unreachable'],
      ['10.1.110.7', deps('WXYZ6789'), 'wrongCode'],
    ];
    for (const [typed, d, result] of cases) {
      expect(await changeMainAddress(OLD, typed, d)).toBe(result);
      expect(d.hold).not.toHaveBeenCalled();
      expect(d.save).not.toHaveBeenCalled();
    }
  });

  it('sends again when the address could not be saved', async () => {
    const d = deps();
    d.save.mockImplementation(() => {
      throw new Error('storage full');
    });
    await expect(changeMainAddress(OLD, NEW_URL, d)).rejects.toThrow('storage full');
    expect(d.release).toHaveBeenCalledTimes(1);
  });

  it('a scanned QR code with the same pairing code is the same main device', () => {
    expect(isSameMainDevice(OLD, { url: NEW_URL, code: OLD.code })).toBe(true);
    expect(isSameMainDevice(OLD, { url: OLD.url, code: 'WXYZ6789' })).toBe(false);
  });
});

describe('changes not sent yet', () => {
  it('made while the old address was dead, they reach the main device at the new one, once', async () => {
    const store = new MemoryStore();
    const oldAddress = new FakeServer();
    oldAddress.online = false;
    const before = new SyncEngine(oldAddress.api, store);
    before.setUser('u1');
    before.setOnline(false);
    await before.enqueue(add('c1', 'L1'));
    const d = { ...deps(), hold: () => before.hold() };
    expect(await changeMainAddress(OLD, NEW_URL, d)).toBe('ok');
    expect(await store.outboxList()).toHaveLength(1);

    const newAddress = new FakeServer();
    const after = new SyncEngine(newAddress.api, store);
    after.setUser('u1');
    await after.refresh();
    expect(after.getState().pending).toBe(1);
    await after.flush();
    expect(newAddress.summary()).toEqual(['v1×2(2/0)']);
    expect(await store.outboxList()).toHaveLength(0);
  });

  it('hold waits for the change being sent, sends no more, and keeps the rest and new ones', async () => {
    const store = new MemoryStore();
    const server = new FakeServer();
    const engine = new SyncEngine(server.api, store);
    engine.setUser('u1');
    engine.setOnline(false);
    await engine.enqueue(add('c1', 'L1'));
    await engine.enqueue(add('c2', 'L2'));
    // the first change stays "being sent" until the test lets it go
    let letGo = () => undefined as void;
    const gate = new Promise<void>((r) => (letGo = r));
    const table = server.api.table;
    let first = true;
    server.api.table = async (id) => {
      if (first) {
        first = false;
        await gate;
      }
      return table(id);
    };
    void engine.flush();
    await new Promise((r) => setTimeout(r, 10));
    let held = false;
    const holding = engine.hold().then((release) => {
      held = true;
      return release;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(held).toBe(false);
    letGo();
    const release = await holding;
    expect((await store.outboxList()).map((c) => c.id)).toEqual(['c2']);

    const online = jest.fn(async () => undefined);
    expect(await engine.run(add('c3', 'L3'), online)).toBe('queued');
    expect(online).not.toHaveBeenCalled();
    expect((await store.outboxList()).map((c) => c.id)).toEqual(['c2', 'c3']);

    release();
    await engine.flush();
    expect(await store.outboxList()).toHaveLength(0);
  });
});
