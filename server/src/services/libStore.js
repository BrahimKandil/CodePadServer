import { Buffer } from 'node:buffer';
import { config } from '../config.js';
import { db } from '../db.js';
import { readTarGz, readZip } from './archives.js';
import { jsModuleMap, pythonModules, encodeSource } from './libInject.js';

// A "library" in CodePad is text the server fetches, vets and keeps for one
// account for as long as that account keeps using it. It is not an install: the
// sandbox has no network and no disk between runs, so the only thing that can
// travel with a Run is source pasted into the submission.
//
// Everything that could go wrong with that idea is handled here, at the only
// boundary that matters:
//   - only pypi.org / files.pythonhosted.org / registry.npmjs.org are dialed,
//     never a URL a student typed;
//   - a package that needs compiling (.so, .pyd, .node, .jar, .class) is refused
//     instead of installed broken;
//   - the bytes are capped, because exec.js cannot submit more than ~300 000
//     characters and an install that fits while a Run does not is a trap;
//   - one account's package is never another's, and it dies 2 h after the last
//     Run that used it.

export class LibError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'LibError';
    this.status = status;
  }
}

// Anything the injected importer would collide with, or that a package would
// shadow to the detriment of the whole interpreter.
const PY_RESERVED = new Set(`__future__ _ast _asyncio _bisect _blake2 _bootlocale _bz2 _codecs
_collections _contextvars _crypt _csv _ctypes _curses _dbm _decimal _elementtree _functools _hashlib
_heapq _imp _io _json _locale _lsprof _lzma _md5 _multibytecodec _multiprocessing _opcode _pickle
_posixsubprocess _queue _random _sha1 _sha256 _sha3 _sha512 _signal _socket _sqlite3 _sre _ssl _stat
_string _struct _symtable _thread _tracemalloc _typing _uuid _warnings _weakref _weakrefset _zoneinfo
abc aifc antigravity argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii
binhex bisect builtins bz2 calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys
compileall concurrent contextlib contextvars copy copyreg crypt csv ctypes curses dataclasses datetime
dbm decimal difflib dis distutils doctest dummy_threading email encodings ensurepip enum errno
faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass
gettext glob graphlib grp gzip heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword
lib2to3 linecache locale logging lzma mailbox mailcap mar math mimetypes mmap
modulefinder msilib msvcrt multiprocessing netrc numbers operator optparse os ossaudiodev parser pathlib
pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile
pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib
resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site sitecustomize
smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile sre_constants sre_parse ssl stat
statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog tabnanny tarfile
telnetlib tempfile termios test textwrap this threading time timeit tkinter token tokenize tomllib
traceback tracemalloc tty turtle types typing unicodedata unittest urllib uu uuid venv warnings wave
weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo`
  .split(/\s+/)
  .filter(Boolean));

const JS_RESERVED = new Set(`assert async_hooks buffer child_process cluster console constants crypto
dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks
process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util
v8 vm wasi worker_threads zlib`
  .split(/\s+/)
  .filter(Boolean));

// Bootstrap aliases the Python importer itself defines.
const PY_BOOTSTRAP = new Set(['_cp_sys', '_cp_b64', '_cp_zlib', '_cp_mach', '_CP_INDEX', '_CP_SOURCES']);

const PY_NATIVE = /\.(so|pyd|dll|dylib|class|o|a|pyc|jar|zip|tgz|whl)$/i;
const JS_NATIVE = /\.(node|wasm|dll|exe|dylib|so|class|jar)$/i;
const PY_TEXT = /\.py$/;
const JS_TEXT = /\.(js|cjs|json)$/;
const SKIP_DIRS = new Set(['test', 'tests', 'docs', 'doc', 'examples', 'example', 'benchmarks', 'benchmark']);

const PY_NAME = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,62}[A-Za-z0-9])?$/;
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]{0,39}\/)?[a-z0-9-~][a-z0-9-._~]{0,71}$/;
const SAFE_VERSION = /^[A-Za-z0-9][A-Za-z0-9._+!-]{0,31}$/;
const SOURCE_EXT = { java: /\.java$/i, cpp: /\.(hh|hpp|hxx|h)$/i, c: /\.h$/i };

const canonPy = (name) => String(name).toLowerCase().replace(/[-_.]+/g, '-');

/// What a file list costs inside a submission, since that is the number the
/// ceiling is about: the importer packs each file as deflate + base64.
const packedCost = (files) => files.reduce((sum, f) => sum + encodeSource(f.text).length, 0);

function parseFiles(text) {
  try {
    const value = JSON.parse(text || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/// Paths are only ever replayed into a submission, never written to disk, but a
/// `..` inside an archive would still poison the module map, so it is refused.
function safeRelPath(raw) {
  const path = String(raw || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!path || path.length > 200) return null;
  const segments = path.split('/');
  if (segments.some((s) => s === '' || s === '.' || s === '..')) return null;
  return segments.join('/');
}

function insideIgnoredDir(path) {
  return path.split('/').some((s) => SKIP_DIRS.has(s.toLowerCase()));
}

/// "requests>=2.0, <3 ; python_version >= '3.7'" -> "requests", or null when a
/// marker says the dependency is not needed here. Only marker-free requirements
/// are followed: guessing whether an environment matches a marker is how you end
/// up installing something the student never asked for.
function bareRequires(list) {
  const out = [];
  for (const raw of list || []) {
    if (typeof raw !== 'string') continue;
    const [beforeMarker, marker] = raw.split(';');
    if (marker && /extra\s*==/.test(marker)) continue;
    if (marker) continue;
    const name = String(beforeMarker).trim().match(/^[A-Za-z0-9][A-Za-z0-9._-]*/)?.[0];
    if (name) out.push(name);
  }
  return out;
}

export function createLibStore(options = {}) {
  const db = options.db;
  const fetchImpl = options.fetchImpl || fetch;
  const limits = { ...config.libs, ...(options.limits || {}) };
  const lease = `${limits.idleTtlMinutes} minutes`;

  const getJson = async (url, headers = {}) => {
    const body = await get(url, { ...headers, Accept: 'application/json' });
    try {
      return JSON.parse(body.toString('utf8'));
    } catch {
      throw new LibError(`${new URL(url).hostname} returned something unreadable`, 502);
    }
  };

  /// The allowlist is checked on the parsed host, not on a substring of the URL:
  /// `https://pypi.org.evil.test` must not pass.
  async function get(url, headers = {}) {
    let where;
    try {
      where = new URL(url);
    } catch {
      throw new LibError('not a usable registry URL', 400);
    }
    if (where.protocol !== 'https:' || !limits.hosts.includes(where.hostname)) {
      throw new LibError(`${where.hostname || url} is not a package host CodePad knows`, 403);
    }
    let signal;
    try {
      signal = AbortSignal.timeout(limits.fetchTimeoutMs);
    } catch {
      signal = AbortSignal.abort();
    }
    let res;
    try {
      res = await fetchImpl(url, { headers, signal, redirect: 'follow' });
    } catch (err) {
      if (err?.name === 'TimeoutError') {
        throw new LibError(`${where.hostname} did not answer in ${limits.fetchTimeoutMs} ms`, 504);
      }
      throw new LibError(`cannot reach ${where.hostname} (${err?.message || 'network error'})`, 502);
    }
    if (!res.ok) throw new LibError(`${where.hostname} answered ${res.status}`, res.status === 404 ? 404 : 502);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 8_000_000) throw new LibError('that package is too large to download here', 413);
    return bytes;
  }

  // ---------- python ----------

  function pickUniversalWheel(files, pkg) {
    const wheels = (files || []).filter((f) => String(f.filename || '').endsWith('.whl'));
    const universal = wheels.find((f) => /-py(?:2\.py3|3)-none-any\.whl$/i.test(f.filename));
    if (universal) return universal;
    if (wheels.length > 0) {
      throw new LibError(
        `${pkg} ships only wheels built for one platform, which means compiled parts. ` +
        'The sandbox receives source text only.',
        422,
      );
    }
    throw new LibError(
      `${pkg} publishes no pure-Python wheel, so there is nothing the sandbox can compile from text.`,
      422,
    );
  }

  function wheelFiles(bytes, pkg) {
    const entries = readZip(bytes);
    let topLevel = null;
    for (const entry of entries) {
      const path = safeRelPath(entry.name);
      if (!path) continue;
      if (/\.dist-info\/top_level\.txt$/.test(path)) {
        const text = entry.data.toString('utf8');
        topLevel = new Set(text.split(/\s+/).map((s) => s.replace(/\.py$/, '')).filter(Boolean));
        continue;
      }
      if (PY_NATIVE.test(path)) {
        throw new LibError(
          `${pkg} carries a compiled file (${path.split('/').pop()}), which no source-only run can load`,
          422,
        );
      }
    }
    const out = [];
    for (const entry of entries) {
      const path = safeRelPath(entry.name);
      if (!path || !PY_TEXT.test(path) || path.endsWith('.pyc')) continue;
      if (/\.(dist-info|egg-info|data)\//.test(path) || insideIgnoredDir(path)) continue;
      if (path.endsWith('__main__.py')) continue;
      const root = path.split('/')[0].replace(/\.py$/, '');
      if (topLevel && topLevel.size > 0 && !topLevel.has(root)) continue;
      if (PY_RESERVED.has(root) || PY_BOOTSTRAP.has(root)) {
        throw new LibError(`${pkg} would shadow the Python standard library (${root})`, 422);
      }
      out.push({ path, text: entry.data.toString('utf8') });
    }
    if (out.length === 0) throw new LibError(`${pkg} holds no importable Python source`, 422);
    return out;
  }

  async function gatherPython(name, version, state) {
    const wanted = canonPy(name);
    if (state.visited.has(wanted)) return;
    if (state.packages >= limits.maxDeps) {
      throw new LibError(
        `pulls in more than ${limits.maxDeps} packages through its dependencies. Install them one by one, ` +
        'or copy the few functions you need into your project.',
        422,
      );
    }
    state.visited.add(wanted);
    state.packages += 1;

    const suffix = version ? `/${encodeURIComponent(version)}` : '';
    const meta = await getJson(`https://pypi.org/pypi/${encodeURIComponent(name)}${suffix}/json`);
    const info = meta?.info;
    if (!info?.name) throw new LibError(`no package named ${name} on PyPI`, 404);
    const wheel = pickUniversalWheel(meta.urls, info.name);
    const bytes = await get(wheel.url);
    const files = wheelFiles(bytes, info.name);
    const versionUsed = info.version;
    const deps = bareRequires(info.requires_dist);

    for (const f of files) {
      if (state.files.has(f.path)) continue;
      state.files.set(f.path, f.text);
      state.chars += f.text.length;
      state.cost += encodeSource(f.text).length;
      if (state.cost > limits.maxCostPerPackage) {
        throw new LibError(
          `${info.name} costs ${state.cost.toLocaleString('en-US')} characters of a submission once packed, ` +
          `and one library may cost at most ${limits.maxCostPerPackage.toLocaleString('en-US')}. ` +
          'A Run carries a library as text inside a single source string, so big packages do not fit.',
          413,
        );
      }
    }
    state.names.push(`${info.name} ${versionUsed}`);

    for (const dep of deps) {
      if (PY_RESERVED.has(canonPy(dep).replace(/-/g, '_')) || PY_RESERVED.has(dep)) continue;
      await gatherPython(dep, null, state);
    }
  }

  // ---------- javascript ----------

  function tarballFiles(bytes, pkgName) {
    const out = [];
    for (const entry of readTarGz(bytes)) {
      const raw = safeRelPath(entry.name);
      if (!raw) continue;
      // npm always packs under a `package/` directory.
      const rel = raw.startsWith('package/') ? raw.slice('package/'.length) : null;
      if (!rel) continue;
      const path = `${pkgName}/${rel}`;
      if (JS_NATIVE.test(rel)) {
        throw new LibError(`contains a compiled addon (${rel.split('/').pop()}), which no source-only run can load`, 422);
      }
      if (!JS_TEXT.test(rel) || insideIgnoredDir(path) || rel.endsWith('.map') || rel.endsWith('.d.ts')) continue;
      out.push({ path, text: entry.data.toString('utf8') });
    }
    if (out.length === 0) throw new LibError('the package holds no JavaScript source', 422);
    return out;
  }

  async function gatherJs(name, version, state) {
    if (state.visited.has(name)) return;
    if (state.packages >= limits.maxDeps) {
      throw new LibError(
        `pulls in more than ${limits.maxDeps} packages through its dependencies. Install them one by one, ` +
        'or copy the few functions you need into your project.',
        422,
      );
    }
    state.visited.add(name);
    state.packages += 1;

    const meta = await getJson(
      `https://registry.npmjs.org/${encodeURIComponent(name)}`,
      { Accept: 'application/vnd.npm.install-v1+json' },
    );
    const wanted = version || meta?.['dist-tags']?.latest;
    const release = wanted ? meta?.versions?.[wanted] : null;
    if (!release?.dist?.tarball) {
      throw new LibError(version ? `no version ${version} of ${name} on npm` : `no package named ${name} on npm`, 404);
    }
    const bytes = await get(release.dist.tarball);
    const files = tarballFiles(bytes, name);
    const manifest = files.find((f) => f.path.endsWith('package.json'));
    let json = null;
    try { json = JSON.parse(manifest?.text || 'null'); } catch { json = null; }
    if (json?.type === 'module') {
      throw new LibError(
        `${name} is an ES module, and the sandbox runs your JavaScript as CommonJS. Use require(), ` +
        'or pick a package that ships one file.',
        422,
      );
    }
    const deps = Object.keys(release.dependencies || {});

    for (const f of files) {
      if (state.files.has(f.path)) continue;
      state.files.set(f.path, f.text);
      state.chars += f.text.length;
      state.cost += encodeSource(f.text).length;
      if (state.cost > limits.maxCostPerPackage) {
        throw new LibError(
          `${name} costs ${state.cost.toLocaleString('en-US')} characters of a submission once packed, ` +
          `and one library may cost at most ${limits.maxCostPerPackage.toLocaleString('en-US')}. ` +
          'Pick a smaller package, or copy the functions you need into your project.',
          413,
        );
      }
    }
    state.names.push(`${name} ${wanted}`);

    for (const dep of deps) {
      if (JS_RESERVED.has(dep.replace(/^node:/, ''))) continue;
      await gatherJs(dep, null, state);
    }
  }

  // ---------- student-supplied sources (java, c, cpp) ----------

  function fromSources(language, name, rawFiles) {
    const files = Array.isArray(rawFiles) ? rawFiles : null;
    if (!files || files.length === 0) {
      throw new LibError('a Java or C/C++ library is the .java / .h sources themselves: send them in "files"', 400);
    }
    if (files.length > 40) throw new LibError('that is more than 40 files for one library', 400);
    const ext = SOURCE_EXT[language];
    const out = [];
    let chars = 0;
    for (const f of files) {
      const path = safeRelPath(f?.path);
      if (!path) throw new LibError('every file of a library needs a simple relative path', 400);
      if (!ext.test(path)) {
        throw new LibError(
          language === 'java'
            ? 'a Java library here can only be .java sources - a .jar is compiled bytecode, and the sandbox ignores extra files'
            : 'a C/C++ library here can only be header sources; put a .c/.cpp of yours in the project instead',
          422,
        );
      }
      if (typeof f.content !== 'string' || f.content.length === 0) {
        throw new LibError(`${path} is empty`);
      }
      chars += f.content.length;
      out.push({ path, text: f.content });
    }
    if (packedCost(out) > limits.maxCostPerPackage) {
      throw new LibError(
        `that is over ${limits.maxCostPerPackage.toLocaleString('en-US')} characters of a submission`,
        413,
      );
    }
    return { files: out, chars, cost: packedCost(out), names: [`${name} (your sources)`], version: 'local' };
  }

  // ---------- store ----------

  function prune(userId) {
    db.prepare("DELETE FROM user_libs WHERE user_id = ? AND expires_at <= datetime('now')").run(userId);
    db.prepare("DELETE FROM lib_installs WHERE user_id = ? AND created_at < datetime('now', '-1 day')").run(userId);
  }

  function usedCost(userId, language, exceptName) {
    return rows(userId, language)
      .filter((r) => r.name !== exceptName)
      .reduce((sum, r) => sum + packedCost(parseFiles(r.files)), 0);
  }

  async function install(userId, body = {}) {
    const language = String(body.language || '').toLowerCase();
    if (!['python', 'javascript', 'java', 'cpp', 'c'].includes(language)) {
      throw new LibError(`no library install for ${language || '(empty)'}: html and css do not import anything`);
    }
    const name = String(body.name || '').trim();
    const version = body.version ? String(body.version).trim() : null;
    if (version && !SAFE_VERSION.test(version)) throw new LibError('that version string is not usable');
    if (language === 'python') {
      if (!PY_NAME.test(name)) throw new LibError('not a valid PyPI package name');
      if (PY_RESERVED.has(name.toLowerCase().replace(/[-_.]+/g, '_'))) {
        throw new LibError(`${name} is already in the Python standard library`);
      }
    } else if (language === 'javascript') {
      if (!NPM_NAME.test(name)) throw new LibError('not a valid npm package name');
      if (JS_RESERVED.has(name) || JS_RESERVED.has(name.split('/').pop())) {
        throw new LibError(`${name} is already a Node builtin`);
      }
    } else if (!/^[A-Za-z][A-Za-z0-9_.+-]{0,63}$/.test(name)) {
      throw new LibError('use a short name made of letters, digits, - or _');
    }

    prune(userId);
    const installs = db
      .prepare("SELECT COUNT(*) AS n FROM lib_installs WHERE user_id = ? AND created_at > datetime('now', '-60 minutes')")
      .get(userId).n;
    if (installs >= limits.maxInstallsPerHour) {
      throw new LibError(
        `you already installed ${limits.maxInstallsPerHour} packages in the last hour. ` +
        'A package lives 2 h after the last Run that used it, so this one can wait.',
        429,
      );
    }
    const held = db.prepare('SELECT COUNT(*) AS n FROM user_libs WHERE user_id = ? AND language = ?')
      .get(userId, language).n;
    const replacing = !!db
      .prepare('SELECT id FROM user_libs WHERE user_id = ? AND language = ? AND name = ?')
      .get(userId, language, name);
    if (!replacing && held >= limits.maxPerUser) {
      throw new LibError(
        `${limits.maxPerUser} ${language} libraries is the ceiling for one account. Remove one with ` +
        'DELETE /api/libs/:name, or reuse the one you already have.',
        409,
      );
    }

    let built;
    if (language === 'python') {
      built = await gatherInto((state) => gatherPython(name, version, state), version, name);
    } else if (language === 'javascript') {
      built = await gatherInto((state) => gatherJs(name, version, state), version, name);
    } else {
      built = fromSources(language, name, body.files);
    }

    const room = limits.maxCostPerUser - usedCost(userId, language, name);
    if (built.cost > room) {
      throw new LibError(
        `${built.name} costs ${built.cost.toLocaleString('en-US')} characters of a submission, and this account has ` +
        `${Math.max(room, 0).toLocaleString('en-US')} left of its ${limits.maxCostPerUser.toLocaleString('en-US')} ` +
        `for ${language} libraries. Remove one first.`,
        413,
      );
    }

    db.prepare(`
      INSERT INTO user_libs (user_id, name, version, language, files, bytes, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, datetime('now', ?))
      ON CONFLICT (user_id, name, language) DO UPDATE SET
        version = excluded.version, files = excluded.files, bytes = excluded.bytes,
        installed_at = datetime('now'), last_used_at = datetime('now'), expires_at = excluded.expires_at`)
      .run(userId, name, built.version, language, JSON.stringify(built.files), built.chars, `+${lease}`);
    db.prepare('INSERT INTO lib_installs (user_id, name) VALUES (?, ?)').run(userId, name);

    return {
      name,
      version: built.version,
      language,
      packages: built.names,
      files: built.files.length,
      chars: built.chars,
      cost: built.cost,
      minutes_left: limits.idleTtlMinutes,
      note: 'It exists only for your account, and it disappears 2 h after the last Run that used it.',
    };
  }

  function newState() {
    return { visited: new Set(), files: new Map(), names: [], chars: 0, cost: 0, packages: 0 };
  }

  /// The two registry gatherers fill the same state; this lifts the result out.
  async function gatherInto(run, version, name) {
    const state = newState();
    await run(state);
    return {
      files: [...state.files].map(([path, text]) => ({ path, text })),
      chars: state.chars,
      cost: state.cost,
      names: state.names,
      version: version || state.names[0]?.split(' ')[1] || 'latest',
      name,
    };
  }

  function rows(userId, language) {
    prune(userId);
    const wanted = String(language || '').toLowerCase();
    const where = ['user_id = ?', "expires_at > datetime('now')"];
    const args = [userId];
    if (wanted) {
      where.push('language = ?');
      args.push(wanted);
    }
    return db
      .prepare(`SELECT name, version, language, files, bytes, installed_at, last_used_at, expires_at
                FROM user_libs WHERE ${where.join(' AND ')} ORDER BY name`)
      .all(...args);
  }

  const summarise = (row) => {
    const files = parseFiles(row.files);
    const packages = row.language === 'javascript'
      ? [...jsModuleMap(files).topLevels]
      : [...pythonModules(files).topLevels];
    return {
      name: row.name,
      version: row.version,
      language: row.language,
      files: files.length,
      chars: row.bytes,
      cost: packedCost(files),
      importable: packages,
      installed_at: row.installed_at,
      last_used_at: row.last_used_at,
      expires_at: row.expires_at,
      minutes_left: minutesLeft(row.expires_at),
    };
  };

  function list(userId, language) {
    const items = rows(userId, language).map(summarise);
    return {
      items,
      budget: {
        packages: limits.maxPerUser,
        packed_characters: limits.maxCostPerUser,
        used: items.reduce((s, i) => s + i.cost, 0),
        idle_minutes: limits.idleTtlMinutes,
      },
    };
  }

  function remove(userId, name, language) {
    const wanted = String(language || '').toLowerCase();
    const info = wanted
      ? db.prepare('DELETE FROM user_libs WHERE user_id = ? AND name = ? AND language = ?')
        .run(userId, name, wanted)
      : db.prepare('DELETE FROM user_libs WHERE user_id = ? AND name = ?').run(userId, name);
    if (info.changes === 0) throw new LibError(`you have no library named ${name}`, 404);
    return { removed: name };
  }

  function renew(userId, name, language) {
    prune(userId);
    const info = db.prepare(`
      UPDATE user_libs SET expires_at = datetime('now', ?), last_used_at = datetime('now')
      WHERE user_id = ? AND name = ? AND (? = '' OR language = ?)`)
      .run(`+${lease}`, userId, name, language || '', language || '');
    if (info.changes === 0) throw new LibError(`${name} is not installed (or its 2 h ran out)`, 404);
    return list(userId, language).items.find((i) => i.name === name) || { name, expires_at: null };
  }

  /// The rows a Run may paste in, already grouped by language.
  function active(userId, language) {
    return rows(userId, language).map((row) => ({
      name: row.name,
      language: row.language,
      files: JSON.parse(row.files || '[]'),
    }));
  }

  /// Using a library on a Run pushes its deadline out; that is the whole lease.
  function touch(userId, language, names) {
    if (!names || names.length === 0) return 0;
    const marks = names.map(() => '?').join(', ');
    return db.prepare(`
      UPDATE user_libs SET last_used_at = datetime('now'), expires_at = datetime('now', ?)
      WHERE user_id = ? AND language = ? AND name IN (${marks})`)
      .run(`+${lease}`, userId, language, ...names).changes;
  }

  return { install, list, remove, renew, active, touch, prune };
}

function minutesLeft(expiresAt) {
  if (!expiresAt) return 0;
  const then = Date.parse(`${String(expiresAt).replace(' ', 'T')}Z`);
  if (Number.isNaN(then)) return null;
  return Math.max(0, Math.round((then - Date.now()) / 60000));
}

export const libStore = createLibStore({ db });
