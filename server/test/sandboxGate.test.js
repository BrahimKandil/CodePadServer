import test from 'node:test';
import assert from 'node:assert/strict';
import { createGate, SandboxBusy, SandboxQueueFull, SandboxWaitTimeout, SandboxRejected } from '../src/services/sandboxGate.js';

const noSleep = () => Promise.resolve();
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};
const makeGate = (over = {}) =>
  createGate({ maxInflight: 2, maxQueue: 12, perUserRunning: 1, maxWaitMs: 250, retryAttempts: 2, retryBaseMs: 1, sleep: noSleep, ...over });

test('never keeps more sandbox submissions alive than the ceiling', async () => {
  const gate = makeGate();
  let live = 0;
  let peak = 0;
  const jobs = Array.from({ length: 10 }, (_, i) =>
    gate.run(`user${i}`, async () => {
      live++;
      peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 5));
      live--;
      return i;
    }));
  const out = await Promise.all(jobs);
  assert.equal(out.length, 10);
  assert.equal(peak, 2, `peak concurrency was ${peak}`);
});

test('a burst from one student cannot starve another', async () => {
  const gate = makeGate({ maxInflight: 1, perUserRunning: 1 });
  const order = [];
  const hold = deferred();
  const first = gate.run('spammeur', async () => { order.push('spammeur#1'); return hold.promise; });
  // Three queued runs from the same user arrive before the single other student.
  const burst = [1, 2, 3].map((n) => gate.run('spammeur', async () => { order.push(`spammeur#${n + 1}`); }));
  const other = gate.run('calme', async () => { order.push('calme'); });
  await new Promise((r) => setTimeout(r, 5));
  hold.resolve();
  await Promise.all([first, ...burst, other]);
  assert.deepEqual(order.slice(0, 2), ['spammeur#1', 'calme'], `order was ${order.join(', ')}`);
});

test('one student never occupies two slots at once', async () => {
  const gate = makeGate({ maxInflight: 4, perUserRunning: 1 });
  let live = 0;
  let peak = 0;
  await Promise.all(Array.from({ length: 5 }, () =>
    gate.run('solo', async () => {
      live++;
      peak = Math.max(peak, live);
      await new Promise((r) => setTimeout(r, 4));
      live--;
    })));
  assert.equal(peak, 1, `solo user held ${peak} slots`);
});

test('a busy sandbox is retried and the run still succeeds', async () => {
  const gate = makeGate();
  let calls = 0;
  const out = await gate.run('u1', async () => {
    calls++;
    if (calls < 3) throw new SandboxBusy();
    return 'done';
  });
  assert.equal(out, 'done');
  assert.equal(calls, 3);
  assert.equal(gate.stats().retried, 2);
});

test('giving up on a busy sandbox reports refusal, not a crash', async () => {
  const gate = makeGate({ retryAttempts: 1 });
  await assert.rejects(
    gate.run('u1', async () => { throw new SandboxBusy(); }),
    (e) => e instanceof SandboxRejected,
  );
});

test('a run that never gets a slot times out instead of hanging', async () => {
  const gate = makeGate({ maxInflight: 1, maxWaitMs: 15 });
  const hold = deferred();
  const busy = gate.run('u1', () => hold.promise);
  await assert.rejects(
    gate.run('u2', async () => 'never', { waited: 15 }),
    (e) => e instanceof SandboxWaitTimeout,
  );
  hold.resolve();
  await busy;
});

test('a full queue refuses new work rather than growing forever', async () => {
  const gate = makeGate({ maxInflight: 1, maxQueue: 2 });
  const hold = deferred();
  const busy = gate.run('u1', () => hold.promise);
  const queued = [gate.run('u2', async () => {}), gate.run('u3', async () => {})];
  await assert.rejects(gate.run('u4', async () => {}), (e) => e instanceof SandboxQueueFull);
  hold.resolve();
  await Promise.all([busy, ...queued]);
});

test('a student who leaves does not consume a submission', async () => {
  const gate = makeGate({ maxInflight: 1 });
  const hold = deferred();
  const running = gate.run('u1', () => hold.promise);
  const controller = new AbortController();
  let ran = false;
  const waiting = gate.run('u2', async () => { ran = true; }, { signal: controller.signal, waited: 5000 });
  await new Promise((r) => setTimeout(r, 5));
  controller.abort();
  await assert.rejects(waiting, (e) => e.name === 'AbortError');
  hold.resolve();
  await running;
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(ran, false, 'the cancelled run reached the sandbox');
  assert.equal(gate.stats().queued, 0);
});

test('the queue counter returns to zero once everybody is served', async () => {
  const gate = makeGate();
  await Promise.all([1, 2, 3, 4].map((n) => gate.run(`u${n}`, async () => n)));
  const s = gate.stats();
  assert.equal(s.inflight, 0);
  assert.equal(s.queued, 0);
  assert.equal(s.served, 4);
});
