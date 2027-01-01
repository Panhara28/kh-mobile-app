import { ApiError } from './api';
import { CHANGES_PATH, startLiveSync } from './live-sync';

function harness(answers: (string | Error)[]) {
  const calls: string[] = [];
  let next: (() => void) | null = null;
  let changes = 0;
  const api = {
    call: async (_m: string, path: string) => {
      calls.push(path);
      const a = answers.shift();
      if (a instanceof Error) throw a;
      return { success: true, result: a };
    },
  };
  const stop = startLiveSync({ api: api as never, onChange: () => changes++, setTimer: (fn) => (next = fn), clearTimer: () => (next = null) });
  const tick = async () => {
    await new Promise((r) => setTimeout(r, 0));
    const fn = next;
    next = null;
    fn?.();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { calls, changes: () => changes, tick, stop, scheduled: () => next !== null };
}

it('reloads only when the counter moves, and keeps checking', async () => {
  // the first check runs at the start, then one per tick
  const h = harness(['b:0', 'b:0', 'b:2', 'b:2']);
  await h.tick();
  expect(h.changes()).toBe(0);
  await h.tick();
  expect(h.changes()).toBe(1);
  await h.tick();
  expect(h.changes()).toBe(1);
  expect(h.calls.every((p) => p === CHANGES_PATH)).toBe(true);
  h.stop();
});

it('a restarted main device (new boot) counts as a change', async () => {
  const h = harness(['a:7', 'z:0']);
  await h.tick();
  expect(h.changes()).toBe(1);
  h.stop();
});

it('an unreachable main device is tried again; a kh-pos-v2 server (no counter) stops the checks', async () => {
  const h = harness([new ApiError('network'), 'b:1', 'b:1']);
  await h.tick();
  expect(h.scheduled()).toBe(true);
  const server = harness([new ApiError('server', 404, 'Not found')]);
  await new Promise((r) => setTimeout(r, 0));
  expect(server.scheduled()).toBe(false);
  h.stop();
  server.stop();
});
