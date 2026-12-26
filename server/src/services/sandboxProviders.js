// Keyless execution roundtable: tries each configured provider in order
// (default: Wandbox -> Godbolt -> Judge0 CE), puts failing providers in a
// short cooldown so students do not wait on a dead sandbox, and returns the
// same { stdout, stderr, exit_code } shape regardless of which backend ran.
import { config } from '../config.js';
import { SandboxBusy, SandboxRejected } from './sandboxGate.js';

const ANSI_RE = /\u001b\[[0-9;]*[A-Za-z]/g;
const stripAnsi = (text) => String(text || '').replace(ANSI_RE, '');

const WANDBOX_COMPILERS = {
  python: 'cpython-3.13.18',
  javascript: 'nodejs-20.17.0',
  java: 'openjdk-jdk-21+35',
  c: 'gcc-13.2.0-c',
  cpp: 'gcc-13.2.0',
};

// Godbolt only ships V8 (no Node.js globals like console.log/require), so
// JavaScript is intentionally omitted here and handled by Wandbox or Judge0.
const GODBOLT_COMPILERS = {
  python: 'python313',
  java: 'java2600',
  c: 'cg132',
  cpp: 'g132',
};

const JUDGE0_LANGS = {
  python: 71,
  java: 62,
  cpp: 54,
  c: 50,
  javascript: 63,
};

function combineSignal(outer, timeoutMs) {
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  if (outer?.aborted) {
    controller.abort();
  } else {
    outer?.addEventListener?.('abort', onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      outer?.removeEventListener?.('abort', onOuterAbort);
    },
  };
}

function makeProviderError(message, transient = true) {
  const err = new Error(message);
  err.transient = transient;
  return err;
}

const joinLines = (arr) =>
  Array.isArray(arr) ? arr.map((x) => stripAnsi(x?.text ?? '')).join('\n') : '';

async function runWandbox({ language, source, stdin, signal, fetchFn, urls }) {
  const compiler = WANDBOX_COMPILERS[language];
  if (!compiler) return null;

  // Wandbox saves Java submissions as prog.java, so `public class Main` fails
  // javac unless the top-level `public` modifier is dropped for this runner.
  const code = language === 'java'
    ? source.replace(
      /^([ \t]*)public([ \t]+(?:final[ \t]+|abstract[ \t]+|strictfp[ \t]+)*(?:class|interface|enum|record)[ \t]+)/gm,
      '$1$2',
    )
    : source;

  const r = await fetchFn(`${urls.wandbox}/compile.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      compiler,
      code,
      ...(stdin !== undefined ? { stdin } : {}),
    }),
    signal,
  });
  if (r.status === 429 || r.status >= 500) {
    throw makeProviderError(`wandbox returned ${r.status}`, true);
  }
  if (!r.ok) throw makeProviderError(`wandbox returned ${r.status}`, false);

  const data = await r.json();
  const stdout = String(data.program_output ?? '');
  const stderr = [data.compiler_error, data.program_error]
    .filter((s) => typeof s === 'string' && s.length > 0)
    .join('\n');
  const parsedStatus = data.status !== undefined && data.status !== '' ? Number(data.status) : NaN;
  const exit_code = Number.isFinite(parsedStatus) ? parsedStatus : (data.signal ? 1 : 0);
  return { stdout, stderr, exit_code };
}

async function runGodbolt({ language, source, stdin, signal, fetchFn, urls }) {
  const compiler = GODBOLT_COMPILERS[language];
  if (!compiler) return null;

  const r = await fetchFn(`${urls.godbolt}/api/compiler/${compiler}/compile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      source,
      options: {
        compilerOptions: { executorRequest: true },
        executeParameters: { args: [], stdin: stdin ?? '' },
      },
    }),
    signal,
  });
  if (r.status === 429 || r.status >= 500) {
    throw makeProviderError(`godbolt returned ${r.status}`, true);
  }
  if (!r.ok) throw makeProviderError(`godbolt returned ${r.status}`, false);

  const data = await r.json();
  const buildFailed = data.didExecute === false && data.buildResult && data.buildResult.code !== 0;
  const stdout = joinLines(data.stdout);
  const stderrParts = [];
  if (buildFailed) {
    const compileErr = joinLines(data.buildResult.stderr);
    if (compileErr) stderrParts.push(compileErr);
  }
  const runErr = joinLines(data.stderr);
  if (runErr) stderrParts.push(runErr);
  const exit_code = buildFailed ? (data.buildResult.code ?? 1) : (data.code ?? 0);
  return { stdout, stderr: stderrParts.join('\n'), exit_code };
}

async function runJudge0({ language, source, stdin, signal, fetchFn, urls }) {
  const language_id = JUDGE0_LANGS[language];
  if (!language_id) return null;

  const r = await fetchFn(`${urls.judge0}/submissions?base64_encoded=false&wait=true`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      language_id,
      source_code: source,
      ...(stdin !== undefined ? { stdin } : {}),
    }),
    signal,
  });
  if (r.status === 429 || r.status >= 500) {
    throw makeProviderError(`judge0 returned ${r.status}`, true);
  }
  if (!r.ok) throw makeProviderError(`judge0 returned ${r.status}`, false);

  const data = await r.json();
  const stdout = data.stdout ?? '';
  const stderr = [data.compile_output, data.stderr].filter(Boolean).join('\n');
  const exit_code = data.status?.id === 3 ? 0 : (data.status?.id ?? 1);
  return { stdout, stderr, exit_code };
}

const ADAPTERS = {
  wandbox: runWandbox,
  godbolt: runGodbolt,
  judge0: runJudge0,
};

export function createRoundtable(options = {}) {
  const order = (options.providers ?? config.exec.providers)
    .map((name) => String(name).trim().toLowerCase())
    .filter((name) => name in ADAPTERS);
  const urls = {
    wandbox: (options.wandboxUrl ?? config.wandboxUrl).replace(/\/+$/, ''),
    godbolt: (options.godboltUrl ?? config.godboltUrl).replace(/\/+$/, ''),
    judge0: (options.judge0Url ?? config.judge0Url).replace(/\/+$/, ''),
  };
  const timeoutMs = options.timeoutMs ?? config.exec.providerTimeoutMs;
  const cooldownMs = options.cooldownMs ?? config.exec.cooldownMs;
  const fetchFn = options.fetch ?? fetch;
  const now = options.now ?? (() => Date.now());

  const state = new Map(order.map((name) => [name, {
    name,
    ok: 0,
    fail: 0,
    skipped: 0,
    cooldownUntil: 0,
    lastError: null,
  }]));

  function orderedCandidates() {
    const t = now();
    const healthy = [];
    const cooling = [];
    for (const name of order) {
      const s = state.get(name);
      if (s.cooldownUntil <= t) healthy.push(name);
      else cooling.push(name);
    }
    // If every provider is cooling down, still probe them in order of soonest
    // recovery so a class is never stuck waiting for a timer to expire.
    cooling.sort((a, b) => state.get(a).cooldownUntil - state.get(b).cooldownUntil);
    return [...healthy, ...cooling];
  }

  async function execute({ language, source, stdin, signal }) {
    const candidates = orderedCandidates();
    if (candidates.length === 0) {
      throw new SandboxRejected('No execution providers are configured.');
    }

    const errors = [];
    let sawTransient = false;
    let triedAny = false;

    for (const name of candidates) {
      if (signal?.aborted) {
        const abort = new Error('Aborted');
        abort.name = 'AbortError';
        throw abort;
      }

      const stat = state.get(name);
      const adapter = ADAPTERS[name];
      const linked = combineSignal(signal, timeoutMs);
      try {
        const result = await adapter({
          language,
          source,
          stdin,
          signal: linked.signal,
          fetchFn,
          urls,
        });
        if (result === null) {
          stat.skipped++;
          continue;
        }
        triedAny = true;
        stat.ok++;
        stat.cooldownUntil = 0;
        stat.lastError = null;
        return { ...result, provider: name };
      } catch (err) {
        if (signal?.aborted && !linked.didTimeout()) {
          throw err;
        }
        triedAny = true;
        const msg = linked.didTimeout()
          ? `${name} timed out after ${timeoutMs} ms`
          : (err?.message || `${name} unreachable`);
        stat.fail++;
        stat.lastError = msg;
        if (err?.transient !== false) {
          sawTransient = true;
          stat.cooldownUntil = now() + cooldownMs;
        }
        errors.push(msg);
      } finally {
        linked.cleanup();
      }
    }

    if (!triedAny) {
      throw new SandboxRejected(`No configured provider supports language: ${language}`);
    }
    if (sawTransient) throw new SandboxBusy();
    throw new SandboxRejected(errors.join('; ') || 'All execution providers rejected the run.');
  }

  return {
    execute,
    providers: () => [...order],
    stats: () => {
      const t = now();
      return order.map((name) => {
        const s = state.get(name);
        return {
          name: s.name,
          ok: s.ok,
          fail: s.fail,
          skipped: s.skipped,
          healthy: s.cooldownUntil <= t,
          cooldownRemainingMs: Math.max(0, s.cooldownUntil - t),
          lastError: s.lastError,
        };
      });
    },
  };
}

export const roundtable = createRoundtable();
