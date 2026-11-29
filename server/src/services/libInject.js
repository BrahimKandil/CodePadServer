import zlib from 'node:zlib';

// Turning a stored package into text the sandbox can actually execute.
//
// Judge0 compiles exactly one source string, so an installed library cannot be
// dropped into a directory: it has to be pasted, and the only paste that keeps
// `import x` and `require('x')` working is a tiny importer written in the target
// language. Each builder here is that importer, as a string.
//
// Sources travel deflate-compressed and base64-encoded because raw text would
// blow past the bundle ceiling exec.js puts on the whole submission: Python and
// JavaScript shrink about 3-4x, and the bootstrap below is the only thing that
// pays the base64 tax.
//
// Stored paths carry their own namespace - `numpy/compat/py3k.py` for Python (the
// import name is the directory), `chalk/source/index.js` for npm (one folder per
// package, because a tarball's `index.js` is not unique).

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function pyModuleName(path) {
  if (!path.endsWith('.py')) return null;
  const segments = path.slice(0, -3).split('/');
  if (segments.some((s) => s === '' || !IDENTIFIER.test(s))) return null;
  if (segments[segments.length - 1] === '__init__') {
    const owner = segments.slice(0, -1);
    return owner.length ? { module: owner.join('.'), isPackage: true } : null;
  }
  return { module: segments.join('.'), isPackage: false };
}

/// Files -> { module: [isPackage, path] } plus every top-level importable name,
/// which is what usage detection looks for.
export function pythonModules(files) {
  const byName = new Map();
  const topLevels = new Set();
  for (const f of files || []) {
    const hit = pyModuleName(String(f.path || ''));
    if (!hit) continue;
    byName.set(hit.module, [hit.isPackage, f.path]);
    topLevels.add(hit.module.split('.')[0]);
  }
  return { byName, topLevels };
}

export function encodeSource(text) {
  return zlib.deflateSync(Buffer.from(String(text), 'utf8')).toString('base64');
}

export function buildPythonBootstrap(files) {
  const { byName } = pythonModules(files);
  if (byName.size === 0) return '';
  const index = [...byName]
    .map(([mod, [isPackage, path]]) =>
      `    ${literal(mod)}: [${isPackage ? 'True' : 'False'}, ${literal(path)}],`)
    .join('\n');
  const sources = [...byName.values()]
    .map(([, path]) => `    ${literal(path)}: ${literal(sourceText(files, path))},`)
    .join('\n');

  return [
    '# ---- CodePad: installed libraries ----',
    // Every name here is single-underscore on purpose: Python mangles any
    // identifier that starts with two, so a __CP_INDEX read from inside a class
    // would look for _CP_Loader__CP_INDEX and fail.
    'import sys as _cp_sys, base64 as _cp_b64, zlib as _cp_zlib, importlib.machinery as _cp_mach',
    `_CP_INDEX = {\n${index}\n}`,
    `_CP_SOURCES = {\n${sources}\n}`,
    'class _CP_Loader:',
    '    def create_module(self, spec):',
    '        return None',
    '    def exec_module(self, module):',
    '        hit = _CP_INDEX[module.__name__]',
    '        code = _cp_zlib.decompress(_cp_b64.b64decode(_CP_SOURCES[hit[1]])).decode("utf-8")',
    '        exec(compile(code, hit[1], "exec"), module.__dict__)',
    'class _CP_Finder:',
    '    def find_spec(self, name, path=None, target=None):',
    '        hit = _CP_INDEX.get(name)',
    '        if hit is None:',
    '            return None',
    '        spec = _cp_mach.ModuleSpec(name, _CP_Loader(), is_package=hit[0])',
    // Without has_location the import system drops spec.origin, and a package
    // that looks for a data file next to itself would find no __file__.
    '        spec.has_location = True',
    '        spec.origin = hit[1]',
    '        if hit[0]:',
    '            spec.submodule_search_locations = [hit[1].rsplit("/", 1)[0]]',
    '        return spec',
    'if not any(type(f).__name__ == "_CP_Finder" for f in _cp_sys.meta_path):',
    '    _cp_sys.meta_path.insert(0, _CP_Finder())',
    '# ---- end of installed libraries ----',
    '',
  ].join('\n');
}

const JS_EXT = /\.(js|cjs|json)$/;

/// npm-style file list -> the module map, the package entry points read out of
/// each package.json, and the bare names a require can use.
export function jsModuleMap(files) {
  const src = {};
  const main = {};
  const topLevels = new Set();
  for (const f of files || []) {
    const path = String(f.path || '');
    if (!JS_EXT.test(path) || path.split('/').some((s) => s === '' || s === '.' || s === '..')) continue;
    src[path] = f.text;
    // Paths are namespaced by package, so the first segment is a bare require
    // name even when a tarball ships no package.json to read an entry point from.
    topLevels.add(path.split('/')[0]);
  }
  for (const [path, text] of Object.entries(src)) {
    if (!path.endsWith('package.json')) continue;
    const dir = path.slice(0, -'package.json'.length).replace(/\/$/, '');
    if (!dir) continue;
    let meta = null;
    try { meta = JSON.parse(text); } catch { meta = null; }
    topLevels.add(dir.split('/')[0]);
    const wanted = String(meta?.main || 'index.js').replace(/^\.\//, '') || 'index.js';
    const candidates = [`${dir}/${wanted}`, `${dir}/${wanted}.js`, `${dir}/${wanted.replace(/\.cjs$/, '')}.js`,
      `${dir}/${wanted}/index.js`, `${dir}/index.js`];
    const hit = candidates.find((c) => Object.prototype.hasOwnProperty.call(src, c));
    if (hit) main[dir] = hit;
  }
  return { src, main, topLevels };
}

export function jsTopLevels(files) {
  return jsModuleMap(files).topLevels;
}

export function buildJsBootstrap(files) {
  const { src, main } = jsModuleMap(files);
  const paths = Object.keys(src);
  if (paths.length === 0) return '';
  const packed = paths
    .map((p) => `    ${literal(p)}: ${literal(encodeSource(src[p]))},`)
    .join('\n');
  const mains = Object.keys(main)
    .map((k) => `    ${literal(k)}: ${literal(main[k])},`)
    .join('\n');

  return [
    '// ---- CodePad: installed libraries ----',
    'const __cpZlib = require("zlib");',
    `const __cpSrc = {\n${packed}\n};`,
    `const __cpMain = {\n${mains}\n};`,
    'const __cpCache = Object.create(null);',
    'const __cpHas = Object.prototype.hasOwnProperty;',
    'const __cpBuiltin = new Set(require("module").builtinModules);',
    'function __cpRead(p) {',
    '  return __cpZlib.inflateSync(Buffer.from(__cpSrc[p], "base64")).toString("utf8");',
    '}',
    'function __cpTry(p) {',
    '  for (const c of [p, p + ".js", p + ".cjs", p + ".json", p + "/index.js"]) {',
    '    if (__cpHas.call(__cpSrc, c)) return c;',
    '  }',
    '  return null;',
    '}',
    'function __cpJoin(from, spec) {',
    '  const segs = from.split("/").slice(0, -1);',
    '  for (const s of spec.split("/")) {',
    '    if (s === "..") segs.pop();',
    '    else if (s !== "." && s !== "") segs.push(s);',
    '  }',
    '  return segs.join("/");',
    '}',
    'function __cpLoad(p) {',
    '  if (__cpCache[p]) return __cpCache[p].exports;',
    '  const mod = { exports: {} };',
    '  __cpCache[p] = mod;',
    '  if (p.endsWith(".json")) {',
    '    mod.exports = JSON.parse(__cpRead(p));',
    '    return mod.exports;',
    '  }',
    '  const run = new Function("module", "exports", "require", "__filename", "__dirname", __cpRead(p));',
    '  run(mod, mod.exports, (s) => __cpRequire(p, s), p, p.slice(0, p.lastIndexOf("/")) || ".");',
    '  return mod.exports;',
    '}',
    'function __cpRequire(from, spec) {',
    '  if (spec.charCodeAt(0) === 46) {',
    '    const hit = __cpTry(__cpJoin(from, spec));',
    '    if (hit === null) {',
    '      throw new Error(\'codepad: "\' + spec + \'" is not in the project. Add the file, or !install the package that ships it.\');',
    '    }',
    '    return __cpLoad(hit);',
    '  }',
    '  const bare = spec.replace(/^node:/, "");',
    '  if (__cpBuiltin.has(bare)) return require(bare);',
    '  if (__cpHas.call(__cpMain, spec)) return __cpLoad(__cpMain[spec]);',
    '  const hit = __cpTry(spec);',
    '  if (hit !== null) return __cpLoad(hit);',
    '  if (spec.endsWith(".node")) {',
    '    throw new Error(\'codepad: "\' + spec + \'" is a compiled addon; only JavaScript sources can be installed.\');',
    '  }',
    '  throw new Error(\'codepad: "\' + spec + \'" is not installed. Run !install \' + spec + \' first, or put the file in your project.\');',
    '}',
    '// ---- end of installed libraries ----',
    '',
  ].join('\n');
}

const REQUIRE_CALL = /require\(\s*(['"])((?:@[\w.-]+\/)?[\w./-]+)\1\s*\)/g;
// The sandbox file is main.js, so __filename exists there; a test that evaluates
// the bootstrap as a function body does not have it, hence the fallback.
const CALL = '__cpRequire(typeof __filename === "string" ? __filename : "main.js",';

/// Only the requires naming an installed package are rewritten, so everything
/// else still reaches the real Node resolver and fails there honestly.
export function rewriteJsRequires(source, topLevels) {
  const names = topLevels || new Set();
  return String(source).replace(REQUIRE_CALL, (whole, quote, spec) => {
    const base = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
    if (!names.has(base)) return whole;
    return `${CALL} ${quote}${spec}${quote})`;
  });
}

const IMPORT_LINE = /^[ \t]*(import|from)[ \t]+([^\n#;]+)/gm;
const REQUIRE_RE = /require\(\s*['"]([\w./@-]+)['"]\s*\)/g;

/// Every root module name an `import` line asks for: `import a, b as c` names two,
/// `from a.b import c` names one, and a line comment names nothing.
export function pythonImports(source) {
  const names = new Set();
  for (const [, kind, rest] of String(source || '').matchAll(IMPORT_LINE)) {
    const list = (kind === 'from' ? rest.split(/\s+import\s+/)[0] : rest).split(',');
    for (const part of list) {
      const root = part.trim().split(/[\s.]+/)[0];
      if (root && /^[A-Za-z_]\w*$/.test(root)) names.add(root);
    }
  }
  return names;
}

/// The bare specifiers a JS file asks for, scoped packages included. Relative
/// paths are left out: they name a file of the project, never an installed
/// package, so they must not decide what gets pasted into the Run.
export function jsRequires(source) {
  const names = new Set();
  for (const [, spec] of String(source || '').matchAll(REQUIRE_RE)) {
    if (spec.startsWith('.')) continue;
    names.add(spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0]);
  }
  return names;
}

/// Which installed rows the code really asks for. Injecting all five on every Run
/// would spend the bundle ceiling on imports nobody wrote. A row is used as soon
/// as one of its package names appears, dependencies included: they ride along.
export function usedPythonLibs(source, rows) {
  const seen = pythonImports(source);
  return rows.filter((r) => [...pythonModules(r.files).topLevels].some((n) => seen.has(n)));
}

export function usedJsLibs(source, rows) {
  const seen = jsRequires(source);
  return rows.filter((r) => [...jsModuleMap(r.files).topLevels].some((n) => seen.has(n)));
}

function sourceText(files, path) {
  return encodeSource(files.find((f) => f.path === path)?.text ?? '');
}

function literal(value) {
  return JSON.stringify(String(value));
}
