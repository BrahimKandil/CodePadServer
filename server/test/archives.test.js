import test from 'node:test';
import assert from 'node:assert/strict';
import { readTarGz, readZip } from '../src/services/archives.js';
import { tarGz, zip } from './archiveFixtures.js';

const texts = (entries) => Object.fromEntries(entries.map((e) => [e.name, e.data.toString('utf8')]));

test('readZip reads a stored entry back unchanged', () => {
  const buf = zip([{ name: 'pkg/__init__.py', text: 'VALUE = 1\n', deflate: false }]);
  assert.deepEqual(texts(readZip(buf)), { 'pkg/__init__.py': 'VALUE = 1\n' });
});

test('readZip inflates a deflated entry and mixes both methods', () => {
  const long = 'from typing import Any\n'.repeat(400);
  const buf = zip([
    { name: 'pkg/big.py', text: long, deflate: true },
    { name: 'pkg/small.py', text: 'X = 2\n', deflate: false },
  ]);
  const out = texts(readZip(buf));
  assert.equal(out['pkg/big.py'], long);
  assert.equal(out['pkg/small.py'], 'X = 2\n');
  // A deflated member is genuinely smaller on disk, or the sizes were copied wrong.
  assert.ok(buf.length < long.length, 'fixture should actually compress');
});

test('readZip skips directory entries', () => {
  const buf = zip([{ name: 'pkg/', text: '', deflate: false }, { name: 'pkg/a.py', text: 'A=1', deflate: true }]);
  assert.deepEqual(texts(readZip(buf)), { 'pkg/a.py': 'A=1' });
});

test('readZip trusts the central directory over a zeroed local header', () => {
  // A streaming writer leaves the local sizes at 0 and only the central
  // directory knows the truth; reading the local header would return empty data.
  const buf = zip([{ name: 'pkg/a.py', text: 'PRINT = "hello"', deflate: true }]);
  buf.writeUInt32LE(0, 18); // compressed size in the local header
  buf.writeUInt32LE(0, 22); // uncompressed size
  assert.deepEqual(texts(readZip(buf)), { 'pkg/a.py': 'PRINT = "hello"' });
});

test('readZip rejects bytes that are not a zip', () => {
  assert.throws(() => readZip(Buffer.from('this is not an archive at all')), /not a zip/);
});

test('readTarGz reads npm package files', () => {
  const buf = tarGz([
    { name: 'package/package.json', text: '{"name":"chalk","main":"source/index.js"}' },
    { name: 'package/source/index.js', text: 'module.exports = 42;' },
    { name: 'package/readme.md', text: '# chalk' },
  ]);
  const out = texts(readTarGz(buf));
  assert.equal(out['package/source/index.js'], 'module.exports = 42;');
  assert.equal(out['package/package.json'], '{"name":"chalk","main":"source/index.js"}');
});

test('readTarGz follows a GNU long name onto the next entry', () => {
  const deep = `package/lib/${'nested/'.repeat(12)}actually-very-long-name.js`;
  const buf = tarGz([{ name: deep, text: 'module.exports = "deep";' }]);
  const out = texts(readTarGz(buf));
  assert.equal(out[deep], 'module.exports = "deep";');
});

test('readTarGz ignores directories and pads every member', () => {
  const buf = tarGz([
    { name: 'package/dir/', text: '', type: '5' },
    { name: 'package/a.js', text: 'x' },
  ]);
  const out = texts(readTarGz(buf));
  assert.deepEqual(Object.keys(out), ['package/a.js']);
});
