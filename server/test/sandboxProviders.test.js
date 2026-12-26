import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoundtable } from '../src/services/sandboxProviders.js';
import { SandboxBusy, SandboxRejected } from '../src/services/sandboxGate.js';

const jsonRes = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

test('falls back from failing wandbox to godbolt and normalizes ANSI output', async () => {
  const calls = [];
  const rt = createRoundtable({
    providers: ['wandbox', 'godbolt', 'judge0'],
    fetch: async (url) => {
      calls.push(url);
      if (url.includes('wandbox.org')) return jsonRes({}, 502);
      if (url.includes('godbolt.org')) {
        return jsonRes({
          didExecute: false,
          code: 0,
          stdout: [],
          stderr: [],
          buildResult: {
            code: 1,
            stderr: [{ text: '\u001b[01;31merror:\u001b[m missing semicolon' }],
          },
        });
      }
      throw new Error('should not hit judge0');
    },
  });

  const out = await rt.execute({ language: 'c', source: 'int main() {}' });
  assert.equal(out.provider, 'godbolt');
  assert.equal(out.exit_code, 1);
  assert.equal(out.stderr, 'error: missing semicolon');
  assert.equal(calls.length, 2);
});

test('puts a transiently failing provider in cooldown and skips it first next time', async () => {
  let clock = 1000;
  const calls = [];
  const rt = createRoundtable({
    providers: ['wandbox', 'judge0'],
    cooldownMs: 60_000,
    now: () => clock,
    fetch: async (url) => {
      calls.push(url);
      if (url.includes('wandbox.org')) return jsonRes({}, 503);
      return jsonRes({ stdout: 'ok\n', stderr: '', compile_output: '', status: { id: 3 } });
    },
  });

  const first = await rt.execute({ language: 'python', source: 'print("ok")' });
  assert.equal(first.provider, 'judge0');
  assert.equal(first.stdout, 'ok\n');
  assert.equal(first.exit_code, 0);

  // During cooldown, judge0 is tried first so wandbox isn't waited on again.
  calls.length = 0;
  clock += 1000;
  const second = await rt.execute({ language: 'python', source: 'print("ok")' });
  assert.equal(second.provider, 'judge0');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('ce.judge0.com'));
});

test('skips godbolt for javascript because godbolt only ships v8', async () => {
  const calls = [];
  const rt = createRoundtable({
    providers: ['godbolt', 'wandbox'],
    fetch: async (url) => {
      calls.push(url);
      if (url.includes('wandbox.org')) {
        return jsonRes({ status: '0', program_output: 'hi\n', program_error: '', compiler_error: '' });
      }
      throw new Error('should skip godbolt for javascript');
    },
  });

  const out = await rt.execute({ language: 'javascript', source: 'console.log("hi")' });
  assert.equal(out.provider, 'wandbox');
  assert.equal(out.stdout, 'hi\n');
  assert.equal(calls.length, 1);
  assert.equal(rt.stats().find((s) => s.name === 'godbolt').skipped, 1);
});

test('throws SandboxBusy when all providers fail transiently', async () => {
  const rt = createRoundtable({
    providers: ['wandbox', 'judge0'],
    fetch: async () => jsonRes({}, 502),
  });

  await assert.rejects(
    rt.execute({ language: 'python', source: 'print(1)' }),
    (e) => e instanceof SandboxBusy,
  );
});

test('throws SandboxRejected when all providers return non-transient 400', async () => {
  const rt = createRoundtable({
    providers: ['wandbox'],
    fetch: async () => jsonRes({}, 400),
  });

  await assert.rejects(
    rt.execute({ language: 'python', source: 'print(1)' }),
    (e) => e instanceof SandboxRejected,
  );
});
