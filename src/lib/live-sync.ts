/**
 * Live sync between the shop's devices: every device (the main one too) asks the main device's change counter
 * (GET /api/local/changes, local/server.ts) every LIVE_SYNC_MS, a tiny answer; when it moved, something was saved
 * (by this device or another one) and the screens read their data again (the sync engine's syncVersion).
 * A kh-pos-v2 server has no counter: the check stops after the first "not found".
 */
import { ApiError, type KhPosApi } from './api';

export const LIVE_SYNC_MS = 2000;
export const CHANGES_PATH = '/api/local/changes';

export interface LiveSyncDeps {
  api: Pick<KhPosApi, 'call'>;
  /** The data changed: reload. */
  onChange: () => void;
  every?: number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

/** Starts checking; returns stop. One check at a time; an unreachable main device is simply tried again. */
export function startLiveSync({ api, onChange, every = LIVE_SYNC_MS, setTimer = setTimeout, clearTimer = (t) => clearTimeout(t as never) }: LiveSyncDeps): () => void {
  let last: string | null = null;
  let stopped = false;
  let timer: unknown = null;

  async function check() {
    try {
      const r = (await api.call('GET', CHANGES_PATH)) as { result?: unknown };
      const token = typeof r?.result === 'string' ? r.result : null;
      if (token !== null && last !== null && token !== last) onChange();
      if (token !== null) last = token;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return; // a kh-pos-v2 server: nothing to watch
    }
    if (!stopped) timer = setTimer(() => void check(), every);
  }

  void check();
  return () => {
    stopped = true;
    if (timer !== null) clearTimer(timer);
  };
}
