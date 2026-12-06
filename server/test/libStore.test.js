import test from 'node:test';
import assert from 'node:assert/strict';
import { col, close, connect, nextId, nowStamp } from '../src/db.js';
import { createLibStore } from '../src/services/libStore.js';
import { tarGz, zip } from './archiveFixtures.js';

const WHEEL = 'https://files.pythonhosted.org/packages/demo-1.0-py3-none-any.whl';
const TARBALL = 'https://registry.npmjs.org/chalk/-/chalk-1.0.0.tgz';
const NAME_TARBALL = 'https://registry.npmjs.org/color-name/-/color-name-1.0.0.tgz';

/// The store writes, so these tests run against their own database - never the
/// one the app uses. It is the same Atlas cluster, which means `npm test` needs
/// the network: unavoidable now that the server has no local database at all.
/// Every test gets a fresh account id, so the per-account quotas (five packages,
/// ten installs an hour) start from zero without clearing anything mid-run.
const TEST_DB = 'codepad_test';
let connected = false;

function json(body) {
  return { ok: true, status: 200, arrayBuffer: async () => Buffer.from(JSON.stringify(body), 'utf8') };
}

function bytes(buf) {
  return { ok: true, status: 200, arrayBuffer: async () => buf };
}

function pyWheel(members, top = 'demo') {
  return zip([
    { name: `demo-1.0.dist-info/top_level.txt`, text: `${top}\n` },
    { name: 'demo-1.0.dist-info/METADATA', text: 'Name: demo\nVersion: 1.0\n' },
    ...members.map((m) => ({ name: m.name, text: m.text, deflate: true })),
  ]);
}

function jsTarball(members) {
  return tarGz(members.map((m) => ({ name: `package/${m.name}`, text: m.text })));
}

/// A stand-in for PyPI and npm: the store asks for URLs, this answers, and every
/// URL it was asked for is recorded so a test can prove the allowlist held.
async function setup({ routes = {}, limits = {} } = {}) {
  if (!connected) {
    await connect({ database: TEST_DB });
    connected = true;
  }
  const user = await nextId('users');
  const calls = [];

  // Longest key wins: a tarball URL contains the package name that identifies its
  // own metadata route, and the more specific answer is the one being asked for.
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length);
  const fetchImpl = async (url) => {
    calls.push(url);
    for (const match of keys) {
      if (url.includes(match)) {
        const body = typeof routes[match] === 'function' ? routes[match](url) : routes[match];
        return body instanceof Buffer ? bytes(body) : json(body);
      }
    }
    return { ok: false, status: 404, arrayBuffer: async () => Buffer.from('{}') };
  };
  const store = createLibStore({ fetchImpl, limits });
  const held = async (userId = user) => {
    const rows = await col('user_libs').find({ user_id: userId }).toArray();
    // `files` is a real array in a document, not a JSON string in a column.
    return rows.map((r) => ({ ...r, id: r._id }));
  };
  return { user, calls, store, held };
}

const pyDemo = (members = [
  { name: 'demo/__init__.py', text: 'from .core import run\n' },
  { name: 'demo/core.py', text: 'def run():\n    return 7\n' },
], requires = []) => ({
  routes: {
    'pypi.org/pypi/demo/json': { info: { name: 'demo', version: '1.0', requires_dist: requires },
      urls: [{ filename: 'demo-1.0-py3-none-any.whl', url: WHEEL }] },
    [WHEEL]: pyWheel(members),
  },
});

// Node 18.13 never runs a top-level `after` hook (the file would pass and then
// hang with the Atlas pool open), so the suite lives in one parent test whose own
// after hook closes the connection.
test('the library store against MongoDB', async (t) => {
  t.after(async () => {
    if (!connected) return;
    await Promise.all([col('user_libs').deleteMany({}), col('lib_installs').deleteMany({})]);
    await close();
  });

  await t.test('a pure-Python wheel is stored as the source it ships', async () => {
    const { store, user, held } = await setup(pyDemo([
      { name: 'demo/__init__.py', text: 'from .core import run\n' },
      { name: 'demo/core.py', text: 'def run():\n    return 7\n' },
      { name: 'demo/tests/test_core.py', text: 'assert False\n' },
      { name: 'demo/typing.pyi', text: 'def run() -> int: ...\n' },
    ]));
    const info = await store.install(user, { language: 'python', name: 'demo' });
    assert.equal(info.name, 'demo');
    assert.equal(info.version, '1.0');
    const [row] = await held();
    assert.deepEqual(row.files.map((f) => f.path).sort(), ['demo/__init__.py', 'demo/core.py']);
    assert.deepEqual((await store.list(user, 'python')).items[0].importable, ['demo']);
    // A test suite and a stub file are not importable Python the student can run.
    const packed = JSON.stringify(row.files);
    assert.ok(!packed.includes('test_core'));
    assert.ok(!packed.includes('.pyi'));
    });

  await t.test('the lease is 2 h of no Run, and a Run that uses it pushes it out', async () => {
    const { store, user, held } = await setup(pyDemo());
    await store.install(user, { language: 'python', name: 'demo' });
    const fresh = (await held())[0].expires_at;
    const minutes = Math.round((Date.parse(`${fresh.replace(' ', 'T')}Z`) - Date.now()) / 60000);
    assert.ok(minutes >= 119 && minutes <= 121, `lease was ${minutes} min`);

    // The old SQL used datetime('now', '-1 minute'); the stamp is the same string.
    await col('user_libs').updateMany({ user_id: user },
      { $set: { expires_at: nowStamp(new Date(Date.now() - 60_000)) } });
    assert.deepEqual(await store.active(user, 'python'), [], 'an expired library must not be pasted into a Run');
    assert.equal(await store.touch(user, 'python', ['demo']), 0, 'and it cannot be revived by that Run either');
    assert.equal(await col('user_libs').countDocuments({ user_id: user }), 0, 'prune removed the row');

    await store.install(user, { language: 'python', name: 'demo' });
    await store.touch(user, 'python', ['demo']);
    const again = (await held())[0];
    assert.ok(again.last_used_at, 'using it stamps the clock');
    });

  await t.test('a package with only platform wheels is refused, not half-installed', async () => {
    const { store, user } = await setup({
      routes: {
        'pypi.org/pypi/numpy/json': {
          info: { name: 'numpy', version: '2.1.0', requires_dist: [] },
          urls: [{ filename: 'numpy-2.1.0-cp311-cp311-manylinux_x86_64.whl', url: 'https://files.pythonhosted.org/a.whl' }],
        },
      },
    });
    await assert.rejects(store.install(user, { language: 'python', name: 'numpy' }),
      (err) => err.status === 422 && /numpy ships only wheels built for one platform/.test(err.message));
    });

  await t.test('a wheel carrying a .so is refused before anything is stored', async () => {
    const { store, user, held } = await setup({
      routes: {
        'pypi.org/pypi/demo/json': { info: { name: 'demo', version: '1.0', requires_dist: [] },
          urls: [{ filename: 'demo-1.0-py3-none-any.whl', url: WHEEL }] },
        [WHEEL]: pyWheel([
          { name: 'demo/__init__.py', text: 'from .fast import go\n' },
          { name: 'demo/fast.so', text: 'binary' },
        ]),
      },
    });
    await assert.rejects(store.install(user, { language: 'python', name: 'demo' }),
      (err) => err.status === 422 && /\.so/.test(err.message));
    assert.equal((await held()).length, 0);
    });

  await t.test('the stdlib is not installable, and neither is a name that is not a name', async () => {
    const { store, calls, user } = await setup({ routes: {} });
    await assert.rejects(store.install(user, { language: 'python', name: 'json' }),
      (err) => /standard library/.test(err.message));
    await assert.rejects(store.install(user, { language: 'python', name: '../../etc/passwd' }),
      (err) => /valid PyPI package name/.test(err.message));
    assert.deepEqual(calls, [], 'nothing is fetched for a name that was never legal');
    });

  await t.test('marker-gated dependencies are left alone and the tree stays bounded', async () => {
    const routes = {
      'pypi.org/pypi/app/json': {
        info: { name: 'app', version: '1.0', requires_dist: [
          'helper', 'only-on-windows ; platform_system == "Windows"', 'optional_thing ; extra == "dev"',
        ] },
        urls: [{ filename: 'app-1.0-py3-none-any.whl', url: 'https://files.pythonhosted.org/app.whl' }],
      },
      'files.pythonhosted.org/app.whl': pyWheel([{ name: 'app/__init__.py', text: 'import helper\n' }], 'app'),
      'pypi.org/pypi/helper/json': {
        info: { name: 'helper', version: '0.2', requires_dist: [] },
        urls: [{ filename: 'helper-0.2-py3-none-any.whl', url: 'https://files.pythonhosted.org/helper.whl' }],
      },
      'files.pythonhosted.org/helper.whl': pyWheel([{ name: 'helper.py', text: 'A = 1\n' }], 'helper'),
    };
    const { store, calls, user } = await setup({ routes });
    const info = await store.install(user, { language: 'python', name: 'app' });
    assert.deepEqual(info.packages, ['app 1.0', 'helper 0.2']);
    assert.ok(!calls.some((u) => u.includes('only-on-windows') || u.includes('optional_thing')));
    const [first] = await store.active(user, 'python');
    assert.deepEqual(first.files.map((f) => f.path).sort(), ['app/__init__.py', 'helper.py']);

    // A dependency chain longer than the ceiling is refused instead of truncated,
    // because a silently missing module is a Run that fails for no visible reason.
    const deep = await setup({ limits: { maxDeps: 2 }, routes: {
      'pypi.org/pypi/app/json': {
        info: { name: 'app', version: '1.0', requires_dist: ['helper', 'extra-one', 'extra-two'] },
        urls: [{ filename: 'app-1.0-py3-none-any.whl', url: 'https://files.pythonhosted.org/app.whl' }],
      },
      'files.pythonhosted.org/app.whl': pyWheel([{ name: 'app/__init__.py', text: 'x = 1\n' }], 'app'),
      'pypi.org/pypi/helper/json': { info: { name: 'helper', version: '1', requires_dist: [] },
        urls: [{ filename: 'helper-1-py3-none-any.whl', url: 'https://files.pythonhosted.org/helper.whl' }] },
      'files.pythonhosted.org/helper.whl': pyWheel([{ name: 'helper.py', text: 'A=1\n' }], 'helper'),
      'pypi.org/pypi/extra-one/json': { info: { name: 'extra-one', version: '1', requires_dist: [] },
        urls: [{ filename: 'extra_one-1-py3-none-any.whl', url: 'https://files.pythonhosted.org/one.whl' }] },
      'files.pythonhosted.org/one.whl': pyWheel([{ name: 'one.py', text: 'A=1\n' }], 'one'),
      'pypi.org/pypi/extra-two/json': { info: { name: 'extra-two', version: '1', requires_dist: [] },
        urls: [{ filename: 'extra_two-1-py3-none-any.whl', url: 'https://files.pythonhosted.org/two.whl' }] },
      'files.pythonhosted.org/two.whl': pyWheel([{ name: 'two.py', text: 'A=1\n' }], 'two'),
    } });
    await assert.rejects(deep.store.install(deep.user, { language: 'python', name: 'app' }),
      (err) => err.status === 422 && /more than 2 packages/.test(err.message));
    });

  await t.test('only the package hosts CodePad knows are ever dialed', async () => {
    const { store, calls, user } = await setup({
      routes: {
        'pypi.org/pypi/demo/json': { info: { name: 'demo', version: '1.0', requires_dist: [] },
          urls: [{ filename: 'demo-1.0-py3-none-any.whl', url: 'https://pypi.org.evil.test/demo.whl' }] },
      },
    });
    await assert.rejects(store.install(user, { language: 'python', name: 'demo' }),
      (err) => err.status === 403);
    assert.deepEqual(calls, ['https://pypi.org/pypi/demo/json'], 'the wheel URL from the response was not trusted');
    });

  await t.test('an install that would not fit in a submission is refused with the number', async () => {
    const { store, user } = await setup({
      limits: { maxCostPerPackage: 60 },
      ...pyDemo([
        { name: 'demo/__init__.py', text: 'X = "this text is longer than forty characters on purpose"' },
      ]),
    });
    await assert.rejects(store.install(user, { language: 'python', name: 'demo' }),
      (err) => err.status === 413 && /characters/.test(err.message));
    });

  await t.test('five libraries is the ceiling for one account and one hour', async () => {
    const { store, user } = await setup({ limits: { maxInstallsPerHour: 50 } });
    const source = (name) => ({ language: 'java', name, files: [{ path: `${name}.java`, content: 'class A {}' }] });
    for (const n of ['aa', 'bb', 'cc', 'dd', 'ee']) await store.install(user, source(n));
    await assert.rejects(store.install(user, source('ff')), (err) => err.status === 409 && /ceiling/.test(err.message));
    // Re-installing something you already hold does not cost a slot.
    const again = await store.install(user, source('aa'));
    assert.equal(again.name, 'aa');

    const tight = await setup({ limits: { maxInstallsPerHour: 2, maxPerUser: 50 } });
    await tight.store.install(tight.user, source('xx'));
    await tight.store.install(tight.user, source('yy'));
    await assert.rejects(tight.store.install(tight.user, source('zz')), (err) => err.status === 429);
    });

  await t.test('a Java or C++ library is the sources themselves, never a jar', async () => {
    const { store, user, held } = await setup({ routes: {} });
    const info = await store.install(user, {
      language: 'cpp',
      name: 'tinyjson',
      files: [{ path: 'tiny_json.hpp', content: '#pragma once\ninline int answer() { return 7; }\n' }],
    });
    assert.equal(info.version, 'local');
    assert.equal((await held())[0].files[0].path, 'tiny_json.hpp');

    await assert.rejects(store.install(user, {
      language: 'java', name: 'gson', files: [{ path: 'gson.jar', content: 'binary' }],
    }), (err) => err.status === 422 && /\.java sources/.test(err.message));

    await assert.rejects(store.install(user, { language: 'java', name: 'gson', files: [] }),
      (err) => /send them in/.test(err.message));
    });

  await t.test('an npm package is stored namespaced so two of them cannot collide', async () => {
    const { store, user, held } = await setup({
      routes: {
        'registry.npmjs.org/chalk': { 'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': { dist: { tarball: TARBALL }, dependencies: { 'color-name': '1.0.0' } } } },
        'registry.npmjs.org/color-name': { 'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': { dist: { tarball: NAME_TARBALL }, dependencies: {} } } },
        [TARBALL]: jsTarball([
          { name: 'package.json', text: '{"name":"chalk","version":"1.0.0","main":"src/index.js"}' },
          { name: 'src/index.js', text: "module.exports = require('./level');" },
          { name: 'src/level.js', text: 'module.exports = "red";' },
          { name: 'index.d.ts', text: 'export const x: number;' },
        ]),
        [NAME_TARBALL]: jsTarball([{ name: 'package.json', text: '{"name":"color-name","main":"index.js"}' },
          { name: 'index.js', text: 'module.exports = {red: "#f00"};' }]),
      },
    });
    const info = await store.install(user, { language: 'javascript', name: 'chalk' });
    assert.equal(info.language, 'javascript');
    const paths = (await held())[0].files.map((f) => f.path);
    // Each package keeps its own folder, and the dependency that lives beside it is
    // fetched too, because a chalk without color-name is a Run that throws.
    assert.ok(paths.includes('chalk/src/level.js'));
    assert.ok(paths.includes('color-name/index.js'));
    assert.ok(!paths.some((p) => p.endsWith('.d.ts')));
    const { items } = await store.list(user, 'javascript');
    assert.deepEqual(items[0].importable.sort(), ['chalk', 'color-name']);
    });

  await t.test('a Node builtin name and an ES module are both refused up front', async () => {
    const { store, calls, user } = await setup({ routes: {} });
    await assert.rejects(store.install(user, { language: 'javascript', name: 'fs' }),
      (err) => /Node builtin/.test(err.message));
    assert.deepEqual(calls, []);

    const esm = await setup({
      routes: {
        'registry.npmjs.org/modern': { 'dist-tags': { latest: '1.0.0' },
          versions: { '1.0.0': { dist: { tarball: TARBALL }, dependencies: {} } } },
        [TARBALL]: jsTarball([{ name: 'package.json', text: '{"name":"modern","type":"module","main":"index.js"}' },
          { name: 'index.js', text: 'export const x = 1;' }]),
      },
    });
    await assert.rejects(esm.store.install(esm.user, { language: 'javascript', name: 'modern' }),
      (err) => err.status === 422 && /ES module/.test(err.message));
    });

  await t.test('one student cannot see, use or delete another student library', async () => {
    const { store, user } = await setup(pyDemo());
    const other = (await setup({ routes: {} })).user;
    await store.install(user, { language: 'python', name: 'demo' });
    assert.equal((await store.list(other, 'python')).items.length, 0);
    assert.deepEqual(await store.active(other, 'python'), []);
    assert.equal(await store.touch(other, 'python', ['demo']), 0);
    await assert.rejects(store.remove(other, 'demo', 'python'), (err) => err.status === 404);
    assert.equal((await store.list(user, 'python')).items.length, 1);
    });

  await t.test('remove and renew keep the lease honest', async () => {
    const { store, user } = await setup(pyDemo());
    await store.install(user, { language: 'python', name: 'demo' });
    const renewed = await store.renew(user, 'demo', 'python');
    assert.equal(renewed.name, 'demo');
    assert.ok(renewed.minutes_left >= 119);
    await store.remove(user, 'demo', 'python');
    assert.deepEqual((await store.list(user, 'python')).items, []);
    await assert.rejects(store.renew(user, 'demo', 'python'), (err) => err.status === 404);
  });
});
