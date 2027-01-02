/**
 * The shop's main device as another device sees it: whether it answers, and moving to its new address when the router
 * gave it another one. No React Native, so it is tested in Node.
 */
import { normalizeAddress, PAIR_HEADER, type Pairing } from './pairing';

export type MainDeviceCheck = 'ok' | 'unreachable' | 'wrongCode';

/** Asks a main device at `p.url` whether it is there and takes this pairing code. */
export async function checkMainDevice(p: Pairing, fetchFn: typeof fetch = fetch, timeoutMs = 6_000): Promise<MainDeviceCheck> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(`${p.url}/api/user/has-user`, { headers: { [PAIR_HEADER]: p.code }, signal: controller.signal });
    if (res.status === 403) return 'wrongCode';
    const json = (await res.json().catch(() => null)) as { success?: boolean } | null;
    return json?.success ? 'ok' : 'unreachable';
  } catch {
    return 'unreachable';
  } finally {
    clearTimeout(timer);
  }
}

/** The same main device at another address: each one makes its own random pairing code. */
export const isSameMainDevice = (a: Pairing, b: Pairing): boolean => a.code === b.code;

export type AddressChange = 'ok' | 'badAddress' | 'sameAddress' | 'unreachable' | 'wrongCode';

export interface AddressChangeDeps {
  check(p: Pairing): Promise<MainDeviceCheck>;
  /** Lets a change being sent finish and sends no more to the old address (SyncEngine.hold). Returns the undo. */
  hold(): Promise<() => void>;
  save(p: Pairing): void;
}

/**
 * Uses the main device at its new address. Only the address changes: the pairing code, the sign-in, the saved copies
 * and the changes not sent yet all stay. The device there must take the pairing code this one already has, so the
 * waiting changes can't go to another shop's main device.
 */
export async function changeMainAddress(current: Pairing, typed: string, deps: AddressChangeDeps): Promise<AddressChange> {
  const url = normalizeAddress(typed);
  if (!url) return 'badAddress';
  if (url === current.url) return 'sameAddress';
  const next = { url, code: current.code };
  const answer = await deps.check(next);
  if (answer !== 'ok') return answer;
  const release = await deps.hold();
  try {
    deps.save(next);
  } catch (e) {
    release();
    throw e;
  }
  return 'ok';
}
