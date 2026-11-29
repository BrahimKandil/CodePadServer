import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import zlib from 'node:zlib';
import {
  buildJsBootstrap,
  buildPythonBootstrap,
  encodeSource,
  jsModuleMap,
  jsRequires,
  pythonImports,
  pythonModules,
  rewriteJsRequires,
  usedJsLibs,
  usedPythonLibs,
} from '../src/services/libInject.js';

// The bootstrap leans on Node's own require() for zlib and module.builtinModules,
// which the sandbox has and an ESM test file does not, so it is handed in.
const nodeRequire = createRequire(import.meta.url);

const PY = [
  { path: 'demo/__init__.py', text: 'from .core import run\nVALUE = 3\n' },
  { path: 'demo/core.py', text: 'def run():\n    return 7\n' },
];

const JS = [
  { path: 'chalk/package.json', text: '{"name":"chalk","main":"src/index.js"}' },
  { path: 'chalk/src/index.js', text: "module.exports = { red: (s) => 'RED:' + require('./level').wrap(s) };" },
  { path: 'chalk/src/level.js', text: 'module.exports = { wrap: (s) => "<" + s + ">" };' },
  { path: 'color-name/package.json', text: '{"name":"color-name","main":"index.js"}' },
  { path: 'color-name/index.js', text: 'module.exports = { red: "#f00" };' },
];

test('a Python package keeps its package/module distinction', () => {
  const { byName, topLevels } = pythonModules([...PY, { path: 'six.py', text: 'A = 1' },
    { path: 'demo/data.json', text: '{}' }]);
  assert.deepEqual([...byName.keys()].sort(), ['demo', 'demo.core', 'six']);
  assert.equal(byName.get('demo')[0], true, 'demo/__init__.py is a package');
  assert.equal(byName.get('demo.core')[0], false);
  assert.deepEqual([...topLevels].sort(), ['demo', 'six']);
});

test('sources travel compressed and come back byte for byte', () => {
  const packed = encodeSource(PY[0].text);
  assert.ok(packed.length < PY[0].text.length * 4, 'base64 of a deflate must not exceed the raw text');
  assert.equal(zlib.inflateSync(Buffer.from(packed, 'base64')).toString('utf8'), PY[0].text);
});

test('the generated Python importer really imports the package', { skip: pythonMissing() && 'no python on PATH' }, () => {
  const code = `${buildPythonBootstrap(PY)}
import demo, demo.core
print(demo.run(), demo.VALUE, demo.core.run(), demo.__file__.replace("\\\\", "/"))
`;
  const run = spawnSync(process.env.PYTHON || 'python', ['-c', code], { encoding: 'utf8' });
  assert.equal(run.status, 0, `python said: ${run.stderr}`);
  assert.equal(run.stdout.trim(), '7 3 7 demo/__init__.py');
});

test('a Run reads the import lines the way Python writes them', () => {
  const seen = pythonImports([
    'import demo',
    'import six, demo as d',
    '    import os.path',
    'from demo.core import run',
    'from colorama import init, Fore  # demo is only a word here',
    '',
  ].join('\n'));
  assert.deepEqual([...seen].sort(), ['colorama', 'demo', 'os', 'six']);
  assert.deepEqual([...jsRequires("require('chalk'); require(\"./x\"); require('@s/p/y')")].sort(),
    ['@s/p', 'chalk'], 'a relative require names a project file, not a package');
});

test('only the rows the code imports are pasted into the Run', () => {
  const rows = [{ name: 'demo', files: PY }, { name: 'six', files: [{ path: 'six.py', text: 'A = 1' }] }];
  assert.deepEqual(usedPythonLibs('import demo\nprint(1)', rows).map((r) => r.name), ['demo']);
  assert.deepEqual(usedPythonLibs('from demo.core import run', rows).map((r) => r.name), ['demo']);
  assert.deepEqual(usedPythonLibs('import six, demo', rows).map((r) => r.name), ['demo', 'six']);
  // A word that merely contains the name is not an import.
  assert.deepEqual(usedPythonLibs('# demo is great\ndemomodule = 1', rows), []);
  assert.deepEqual(usedPythonLibs('import demoism', rows), [], 'demoism must not pull in demo');
});

test('the JS importer resolves relative, bare and json requires', () => {
  const body = `${buildJsBootstrap(JS)}
const out = {};
out.red = __cpRequire(__filename, "chalk").red("go");
out.dep = __cpRequire(__filename, "color-name").red;
out.sub = __cpRequire(__filename, "chalk/src/level.js").wrap("x");
out.json = __cpRequire(__filename, "chalk/package.json").name;
return out;
`;
  const run = new Function('require', '__filename', body);
  const out = run(nodeRequire, 'main.js');
  assert.deepEqual(out, { red: 'RED:<go>', dep: '#f00', sub: '<x>', json: 'chalk' });
});

test('the plain code a student writes runs once its requires are rewritten', () => {
  // The route hands the sandbox the bootstrap followed by the student's own
  // require() calls, so this is the whole path in one piece.
  const names = new Set([...jsModuleMap(JS).topLevels]);
  const student = [
    "const chalk = require('chalk');",
    "const colour = require('color-name');",
    "const untouched = require('node:assert');",
    'return chalk.red("go") + colour.red + (typeof untouched) + (typeof require);',
  ].join('\n');
  const run = new Function('require', '__filename',
    `${buildJsBootstrap(JS)}${rewriteJsRequires(student, names)}`);
  assert.equal(run(nodeRequire, 'main.js'), 'RED:<go>#f00functionfunction');
});

test('a missing package fails with the sentence that tells the student what to do', () => {
  const body = `${buildJsBootstrap(JS)}\ntry { __cpRequire(__filename, "lodash") } catch (e) { return e.message }`;
  const message = new Function('require', '__filename', body)(nodeRequire, 'main.js');
  assert.match(message, /"lodash" is not installed\. Run !install lodash/);
});

test('each package keeps its own folder so two cannot overwrite each other', () => {
  const { main, topLevels } = jsModuleMap(JS);
  assert.equal(main.chalk, 'chalk/src/index.js');
  assert.equal(main['color-name'], 'color-name/index.js');
  assert.deepEqual([...topLevels].sort(), ['chalk', 'color-name']);
});

test('only the requires naming an installed package are rewritten', () => {
  const source = [
    "const c = require('chalk');",
    'const f = require("fs");',
    "const l = require('lodash');",
    "const r = require('./reader');",
    "const s = require('@scope/tool');",
  ].join('\n');
  const out = rewriteJsRequires(source, new Set(['chalk', '@scope/tool']));
  assert.match(out, /__cpRequire\(typeof __filename === "string" \? __filename : "main\.js", 'chalk'\)/, out);
  assert.match(out, /,\s*'@scope\/tool'\)/, out);
  assert.ok(out.includes("require('lodash')"), 'a name that is not installed keeps its own error');
  assert.ok(out.includes("require(\"fs\")"), 'builtins are left to Node');
  assert.ok(out.includes("require('./reader')"), 'project files are left to Node');
});

test('a JS Run injects the row that owns the required name', () => {
  const rows = [{ name: 'chalk', files: JS.slice(0, 3) }, { name: 'color-name', files: JS.slice(3) }];
  assert.deepEqual(usedJsLibs("require('chalk')", rows).map((r) => r.name), ['chalk']);
  // color-name is chalk's dependency and lives inside the same row, so requiring
  // it directly only finds a row once that row is installed on its own.
  assert.deepEqual(usedJsLibs("require('color-name')", rows).map((r) => r.name), ['color-name']);
  assert.deepEqual(usedJsLibs('const x = 1', rows), []);
});

function pythonMissing() {
  const probe = spawnSync(process.env.PYTHON || 'python', ['--version'], { encoding: 'utf8' });
  return probe.error !== null && probe.error !== undefined;
}
