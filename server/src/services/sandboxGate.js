// Judge0 CE is a shared, keyless, rate-limited service: it refuses (429) or
// drops runs when too many submissions arrive at once, and the whole class
// shares that ceiling. So the server owns the one place that decides when a
// submission may leave, instead of letting every request fire blindly.
import { config } from '../config.js';

export class SandboxBusy extends Error {}
export class SandboxQueueFull extends Error {}
export class SandboxWaitTimeout extends Error {}
export class SandboxRejected extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const abortError = () => Object.assign(new Error('Aborted'), { name: 'AbortError' });

export function createGate(options = {}) {
  const o = {
    maxInflight: options.maxInflight ?? config.sandbox.maxInflight,
    maxQueue: options.maxQueue ?? config.sandbox.maxQueue,
    perUserRunning: options.perUserRunning ?? config.sandbox.perUserRunning,
    maxWaitMs: options.maxWaitMs ?? config.sandbox.maxWaitMs,
    retryAttempts: options.retryAttempts ?? config.sandbox.retryAttempts,
    retryBaseMs: options.retryBaseMs ?? config.sandbox.retryBaseMs,
    sleep: options.sleep || sleep,
  };

  let inflight = 0;
  let lastServed = null;
  const active = new Map(); // userId -> submissions in flight
  const queue = []; // { userId, settle, timer, signal }
  const counted = { served: 0, retried: 0, refused: 0, cancelled: 0, timedOut: 0 };

  const runningFor = (userId) => active.get(userId) || 0;

  function drop(task, err) {
    const at = queue.indexOf(task);
    if (at < 0) return false;
    queue.splice(at, 1);
    clearTimeout(task.timer);
    task.signal?.removeEventListener?.('abort', task.onAbort);
    task.settle.reject(err);
    return true;
  }

  // Round-robin over *students*, not over queued tasks: one person's five Runs
  // and another's single one must not line up in one queue. Within one student
  // the order stays FIFO. A per-user cap is a hard cap — an idle slot is
  // cheaper than a class where one keyboard holds the whole sandbox.
  function pick() {
    if (queue.length === 0) return -1;
    const users = [];
    for (const t of queue) if (!users.includes(t.userId)) users.push(t.userId);
    const since = users.indexOf(lastServed);
    for (let k = 0; k < users.length; k++) {
      const userId = users[(since + 1 + k) % users.length];
      if (runningFor(userId) >= o.perUserRunning) continue;
      return queue.findIndex((t) => t.userId === userId);
    }
    return -1;
  }

  function pump() {
    while (inflight < o.maxInflight && queue.length > 0) {
      const at = pick();
      if (at < 0) return;
      const task = queue.splice(at, 1)[0];
      clearTimeout(task.timer);
      task.signal?.removeEventListener?.('abort', task.onAbort);
      if (task.signal?.aborted) {
        counted.cancelled++;
        task.settle.reject(abortError());
        continue;
      }
      lastServed = task.userId;
      inflight++;
      active.set(task.userId, runningFor(task.userId) + 1);
      task.settle.resolve();
    }
  }

  function release(userId) {
    inflight--;
    const left = runningFor(userId) - 1;
    if (left > 0) active.set(userId, left);
    else active.delete(userId);
    pump();
  }

  function acquire(userId, { signal, waited = o.maxWaitMs }) {
    if (signal?.aborted) return Promise.reject(abortError());
    if (queue.length >= o.maxQueue) {
      counted.refused++;
      return Promise.reject(new SandboxQueueFull());
    }
    return new Promise((resolve, reject) => {
      const task = { userId, settle: { resolve, reject }, signal };
      task.onAbort = () => {
        if (drop(task, abortError())) counted.cancelled++;
      };
      signal?.addEventListener?.('abort', task.onAbort);
      task.timer = setTimeout(() => {
        if (drop(task, new SandboxWaitTimeout())) counted.timedOut++;
      }, waited);
      queue.push(task);
      pump();
    });
  }

  /**
   * Runs `fn` with at most `maxInflight` submissions alive. A student who
   * navigates away aborts the signal, and a queued-but-never-started wait ends
   * in SandboxWaitTimeout, so a request can hang forever neither on the sandbox
   * nor on a jammed queue.
   */
  async function run(userId, fn, { signal, waited } = {}) {
    for (let attempt = 0; ; attempt++) {
      await acquire(userId, { signal, waited });
      let err = null;
      let out;
      try {
        out = await fn();
      } catch (e) {
        err = e;
      }
      release(userId);
      if (!err) {
        counted.served++;
        return out;
      }
      if (err instanceof SandboxBusy && attempt < o.retryAttempts) {
        counted.retried++;
        await o.sleep(o.retryBaseMs * 2 ** attempt);
        continue;
      }
      if (err instanceof SandboxBusy) {
        throw new SandboxRejected('The sandbox refused this run after several attempts. Try again in a moment.');
      }
      throw err;
    }
  }

  return {
    run,
    stats: () => ({
      inflight,
      queued: queue.length,
      maxInflight: o.maxInflight,
      ...counted,
    }),
  };
}

export const sandboxGate = createGate();
