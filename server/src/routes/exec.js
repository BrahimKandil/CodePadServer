import { Router } from 'express';
import { col, nextId, nowStamp, rows } from '../db.js';
import { config } from '../config.js';
import { requireAuth } from '../middleware/auth.js';
import { libStore } from '../services/libStore.js';
import {
  buildJsBootstrap,
  buildPythonBootstrap,
  jsTopLevels,
  usedJsLibs,
  usedPythonLibs,
  rewriteJsRequires,
} from '../services/libInject.js';
import {
  sandboxGate,
  SandboxBusy,
  SandboxQueueFull,
  SandboxWaitTimeout,
  SandboxRejected,
} from '../services/sandboxGate.js';

const router = Router();

// Judge0 CE language ids (public, keyless). Piston can be swapped via config.
const LANGS = {
  python: { id: 71, file: 'main.py' },
  java: { id: 62, file: 'Main.java' },
  cpp: { id: 54, file: 'main.cpp' },
  c: { id: 50, file: 'main.c' },
  javascript: { id: 63, file: 'main.js' },
};

// Module name from a filename: strip path and the final extension.
function moduleName(filename) {
  const base = String(filename || '').split(/[\\/]/).pop();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

// Judge0 runs a single source file, so for a multi-file Python project we
// register each sibling module in sys.modules before running the entry file.
// That makes `from main2 import Book` / `import main2` resolve with no rewrite.
function buildPythonBundle(entrySource, siblings) {
  const mods = (siblings || [])
    .filter((f) => f && typeof f.content === 'string' && f.content.length > 0)
    .map((f) => ({ name: moduleName(f.name), b64: Buffer.from(f.content, 'utf8').toString('base64') }));
  if (mods.length === 0) return entrySource;
  const list = mods.map((m) => `(${JSON.stringify(m.name)}, ${JSON.stringify(m.b64)})`).join(', ');
  return [
    'import sys as __sys, types as __types, base64 as __b64',
    `__cp_modules = [${list}]`,
    'for __n, __b in __cp_modules:',
    '    __m = __types.ModuleType(__n); __m.__name__ = __n; __m.__file__ = __n + ".py"; __sys.modules[__n] = __m',
    'for __n, __b in __cp_modules:',
    '    exec(compile(__b64.b64decode(__b).decode("utf-8"), __n + ".py", "exec"), __sys.modules[__n].__dict__)',
    '',
    '# ---- entry file ----',
    entrySource,
  ].join('\n');
}

// Java compiles a whole project into one file. Imports must sit above the
// first type declaration, so every file's imports are collected and put back
// at the top, and only the entry keeps a public top-level type (the runner
// starts the class named after Main.java).
function buildJavaBundle(entrySource, siblings) {
  const mods = (siblings || []).filter(
    (f) => f && typeof f.content === 'string' && f.content.trim().length > 0 && /\.java$/i.test(f.name),
  );
  if (mods.length === 0) return entrySource;

  const imports = new Set();
  const strip = (src) => {
    let out = src.replace(/^[ \t]*package[ \t]+[\w.]+[ \t]*;[ \t]*$/gm, '');
    out = out.replace(/^[ \t]*import[ \t]+[\w.*]+[ \t]*;[ \t]*$/gm, (line) => {
      imports.add(line.trim());
      return '';
    });
    return out;
  };

  const entry = strip(entrySource);
  const bodies = mods.map((f) => {
    const src = strip(f.content).replace(
      /^([ \t]*)public([ \t]+(?:final[ \t]+|abstract[ \t]+|strictfp[ \t]+)*(?:class|interface|enum|record)[ \t]+)/gm,
      '$1$2',
    );
    return `// ---- ${f.name} ----\n${src.trim()}`;
  });
  return [[...imports].join('\n'), entry.trim(), ...bodies].filter((s) => s.trim()).join('\n\n');
}

// The public sandbox compiles exactly one translation unit and ignores the
// extra files a submission carries, so a local header is pasted in where it
// is included and the remaining sources are appended to the unit.
function buildNativeBundle(entrySource, siblings) {
  const mods = (siblings || []).filter(
    (f) => f && typeof f.content === 'string' && f.content.length > 0,
  );
  if (mods.length === 0) return entrySource;
  const byName = new Map(mods.map((f) => [String(f.name).split(/[\\/]/).pop(), f.content]));
  // One translation unit, so a header included from two files is pasted once:
  // `#pragma once` and include guards cannot protect text that lives in the
  // same file, and a duplicated definition would fail the compile.
  const emitted = new Set();

  const inlineIncludes = (src, depth = 0) => {
    if (depth > 6) return src;
    return src.replace(/^[ \t]*#[ \t]*include[ \t]*"([^"]+)"[ \t]*$/gm, (line, ref) => {
      const key = String(ref).split(/[\\/]/).pop();
      if (emitted.has(key)) return `// ${ref} is already pasted above`;
      const content = byName.get(key);
      if (!content) return line;
      emitted.add(key);
      const body = content.replace(/^[ \t]*#[ \t]*pragma[ \t]+once[ \t]*$/gm, '');
      return `// ---- ${ref} ----\n${inlineIncludes(body, depth + 1)}`;
    });
  };

  const isHeader = (name) => /\.(h|hh|hpp|hxx)$/i.test(name);
  const sources = mods.filter((f) => !isHeader(f.name));
  const parts = [inlineIncludes(entrySource)];
  for (const f of sources) {
    parts.push(`// ---- ${f.name} ----\n${inlineIncludes(f.content)}`);
  }
  return parts.join('\n');
}

/// What an installed library really is: text pasted into the one submission the
/// sandbox accepts, and only for the account that installed it. Python and
/// JavaScript get an importer (a sys.meta_path finder, a require shim) so the
/// student writes a normal `import x` / `require('x')`; Java and C/C++ libraries
/// are their own .java/.h sources, so they enter as siblings and the bundlers
/// above already know what to do with them.
async function applyLibraries(userId, language, entrySource, bundle) {
  const libs = await libStore.active(userId, language);
  if (libs.length === 0) return { source: entrySource, bundle, used: [] };

  if (language === 'python') {
    const used = usedPythonLibs(entrySource, libs);
    if (used.length === 0) return { source: entrySource, bundle, used: [] };
    return {
      source: buildPythonBootstrap(used.flatMap((l) => l.files)) + entrySource,
      bundle,
      used: used.map((l) => l.name),
    };
  }
  if (language === 'javascript') {
    const used = usedJsLibs(entrySource, libs);
    if (used.length === 0) return { source: entrySource, bundle, used: [] };
    const files = used.flatMap((l) => l.files);
    const names = new Set();
    for (const l of used) for (const n of jsTopLevels(l.files)) names.add(n);
    return {
      source: buildJsBootstrap(files) + rewriteJsRequires(entrySource, names),
      bundle,
      used: used.map((l) => l.name),
    };
  }
  // java / c / cpp: a library row is a folder of sources, and every row of that
  // language goes in - they are small, and a header can be included by a file
  // the bundler only sees later.
  const extra = libs.flatMap((l) => l.files.map((f) => ({ name: f.path, content: f.text })));
  if (extra.length === 0) return { source: entrySource, bundle, used: [] };
  return { source: entrySource, bundle: [...bundle, ...extra], used: libs.map((l) => l.name) };
}

router.post('/', requireAuth, async (req, res) => {
  const { language, filename, source, files, stdin: stdinBody } = req.body || {};
  if (language === 'html') {
    return res.status(400).json({ error: 'html runs client-side (WebView/iframe), not via the sandbox' });
  }
  const lang = LANGS[language];
  if (!lang) return res.status(400).json({ error: `unsupported language: ${language}` });
  if (typeof source !== 'string' || source.length === 0) {
    return res.status(400).json({ error: 'source is required' });
  }
  if (source.length > 100_000) return res.status(400).json({ error: 'source too large' });

  const bundle = Array.isArray(files) ? files : [];
  const withLibs = await applyLibraries(req.user.sub, language, source, bundle);
  if (withLibs.used.length > 0) await libStore.touch(req.user.sub, language, withLibs.used);

  let finalSource = withLibs.source;
  const siblings = withLibs.bundle;
  if (siblings.length > 0) {
    if (language === 'python') finalSource = buildPythonBundle(finalSource, siblings);
    else if (language === 'java') finalSource = buildJavaBundle(finalSource, siblings);
    else if (language === 'cpp' || language === 'c') finalSource = buildNativeBundle(finalSource, siblings);
  }
  if (finalSource.length > 300_000) {
    const hint = withLibs.used.length > 0
      ? ` - the installed libraries (${withLibs.used.join(', ')}) count towards this ceiling too`
      : '';
    return res.status(400).json({ error: `project too large${hint}` });
  }

  // Programs that read from the keyboard are half of what a learner writes,
  // and the sandbox closes stdin at once without this field, which surfaces as
  // an EOFError the student cannot explain.
  const stdin = typeof stdinBody === 'string' && stdinBody.length > 0
    ? stdinBody.slice(0, 50_000)
    : undefined;

  // The student may close the tab while the run waits for a slot; without this
  // the sandbox would still pay for a result nobody reads.
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  const submit = () =>
    fetch(`${config.judge0Url}/submissions?base64_encoded=false&wait=true`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        language_id: lang.id,
        source_code: finalSource,
        ...(stdin !== undefined ? { stdin } : {}),
      }),
      signal: controller.signal,
    }).then(async (r) => {
      // 429 and 5xx are the sandbox saying "not right now", which the gate
      // answers by waiting and retrying instead of failing the run.
      if (r.status === 429 || r.status >= 500) throw new SandboxBusy();
      if (!r.ok) throw new SandboxRejected(`sandbox returned ${r.status}`);
      return r.json();
    });

  let data;
  try {
    data = await sandboxGate.run(req.user.sub, submit, { signal: controller.signal });
  } catch (err) {
    if (err?.name === 'AbortError') return;
    if (err instanceof SandboxRejected) return res.status(502).json({ error: err.message });
    if (err instanceof SandboxBusy) {
      return res.status(502).json({ error: 'The sandbox is busy and refused the run. Try again in a moment.' });
    }
    if (err instanceof SandboxQueueFull) {
      return res.status(503).json({ error: 'Too many runs are waiting already. Try again in a moment.' });
    }
    if (err instanceof SandboxWaitTimeout) {
      return res.status(504).json({ error: 'The sandbox stayed saturated too long. Your run was not sent. Try again.' });
    }
    return res.status(502).json({ error: 'sandbox unreachable' });
  }

  try {
    const stdout = data.stdout ?? '';
    const stderr = [data.compile_output, data.stderr].filter(Boolean).join('\n');
    const exit_code = data.status?.id === 3 ? 0 : (data.status?.id ?? 1);

    // `id` (from nextId) and `created_at` are what GET /history returns, so both
    // are set explicitly here: the numeric id the client casts and the same
    // `YYYY-MM-DD HH:MM:SS` string the old DEFAULT datetime('now') produced.
    await col('executions').insertOne({
      _id: await nextId('executions'),
      user_id: req.user.sub,
      language,
      filename: filename || lang.file,
      source,
      stdout,
      stderr,
      exit_code,
      created_at: nowStamp(),
    });

    res.json({ stdout, stderr, exit_code, ...(withLibs.used.length > 0 ? { libs: withLibs.used } : {}) });
  } catch {
    return res.status(502).json({ error: 'sandbox returned an unreadable result' });
  }
});

// Lets the app (and a demo) see what the queue is doing instead of guessing
// from a slow Run.
router.get('/queue', requireAuth, (req, res) => {
  res.json(sandboxGate.stats());
});

router.get('/history', requireAuth, async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 20, 100);
  const items = rows(await col('executions')
    .find({ user_id: req.user.sub }, { projection: { language: 1, filename: 1, exit_code: 1, created_at: 1 } })
    .sort({ _id: -1 })
    .limit(limit)
    .toArray());
  res.json({ items });
});

export default router;
