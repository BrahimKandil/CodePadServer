import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import express from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../src/config.js';
import { GitError, createGitHub, repoName } from '../src/services/github.js';

const TOKEN = 'ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

/// A scripted api.github.com: it answers the handful of routes the client can
/// build, records every call, and refuses anything else with a 404, so a test that
/// dials an unexpected path fails instead of inventing an answer for it.
///
/// `npm test` must not need a GitHub account, and it certainly must not need a
/// token: nothing here reaches the network, and the recorded URLs are what proves
/// the host pinning and the "a token never becomes part of a URL" claim.
function fakeGitHub(over = {}) {
  const state = {
    repo: { full_name: 'amine/td3', default_branch: 'main', private: false,
      permissions: { pull: true, push: true, admin: false }, ...over.repo },
    refs: over.refs ?? {},
    commits: { 'c-old': { sha: 'c-old', tree: { sha: 't-old' } }, ...over.commits },
    trees: { main: over.tree ?? { tree: [], truncated: false }, ...over.trees },
    blobs: over.blobs ?? {},
    refStatus: over.refStatus ?? 200,
    createdTrees: [],
    createdCommits: [],
    refPatches: [],
    refCreates: [],
    ...over.state,
  };
  const calls = [];

  const fetchImpl = async (url, init = {}) => {
    const where = new URL(url);
    const path = where.pathname;
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method || 'GET', path, url, headers: init.headers, body });
    const answer = (status, payload) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => payload,
      text: async () => JSON.stringify(payload),
    });

    if (path === '/user/repos') return answer(200, state.repoList ?? [state.repo]);
    if (path === '/repos/amine/td3') return answer(200, state.repo);
    if (path === '/repos/amine/td3/branches') return answer(200, [{ name: 'main', commit: { sha: 'c-old' } }]);
    const ref = /^\/repos\/amine\/td3\/git\/ref\/heads\/(.+)$/.exec(path);
    if (ref) {
      const found = state.refs[decodeURIComponent(ref[1])];
      return found ? answer(200, found) : answer(404, { message: 'Not Found' });
    }
    const commit = /^\/repos\/amine\/td3\/git\/commits\/([^.]+)$/.exec(path);
    if (commit && init.method === 'GET') {
      const found = state.commits[commit[1]];
      return found ? answer(200, found) : answer(404, { message: 'Not Found' });
    }
    if (path === '/repos/amine/td3/git/trees' && init.method === 'POST') {
      state.createdTrees.push(body);
      return answer(201, { sha: 't-new', truncated: !!state.truncatedTree });
    }
    if (path === '/repos/amine/td3/git/commits' && init.method === 'POST') {
      state.createdCommits.push(body);
      return answer(201, { sha: 'c-new', html_url: 'https://github.com/amine/td3/commit/c-new' });
    }
    const patch = /^\/repos\/amine\/td3\/git\/refs\/heads\/(.+)$/.exec(path);
    if (patch && init.method === 'PATCH') {
      state.refPatches.push({ branch: decodeURIComponent(patch[1]), ...body });
      if (state.refStatus !== 200) return answer(state.refStatus, { message: 'Update is not a fast forward' });
      return answer(200, { ref: `refs/heads/${patch[1]}`, object: { sha: body.sha } });
    }
    if (path === '/repos/amine/td3/git/refs' && init.method === 'POST') {
      state.refCreates.push(body);
      return answer(201, { ref: body.ref, object: { sha: body.sha } });
    }
    const tree = /^\/repos\/amine\/td3\/git\/trees\/(.+)$/.exec(path);
    if (tree && init.method === 'GET') {
      const found = state.trees[decodeURIComponent(tree[1])];
      return found ? answer(200, found) : answer(404, { message: 'Not Found' });
    }
    const blob = /^\/repos\/amine\/td3\/git\/blobs\/([^.]+)$/.exec(path);
    if (blob && init.method === 'GET') {
      const found = state.blobs[blob[1]];
      return found ? answer(200, found) : answer(404, { message: 'Not Found' });
    }
    return answer(404, { message: `no fake answer for ${init.method} ${path}` });
  };

  return { state, calls, fetchImpl };
}

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const blob = (text) => ({ encoding: 'base64', content: b64(text) });

test('the github client builds one commit out of a whole tree', async (t) => {
  await t.test('a push to an existing branch is six calls and never forces', () => {
    const gh = fakeGitHub({ refs: { main: { object: { sha: 'c-old' } } } });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    return client.push(TOKEN, {
      repo: 'https://github.com/amine/td3.git',
      files: [{ path: 'main.py', content: 'print(1)\n' }, { path: 'src/util.py', content: 'X = 2\n' }],
    }).then((out) => {
      assert.deepEqual(gh.calls.map((c) => `${c.method} ${c.path}`), [
        'GET /repos/amine/td3',
        'GET /repos/amine/td3/git/ref/heads/main',
        'GET /repos/amine/td3/git/commits/c-old',
        'POST /repos/amine/td3/git/trees',
        'POST /repos/amine/td3/git/commits',
        'PATCH /repos/amine/td3/git/refs/heads/main',
      ]);
      assert.equal(gh.state.createdTrees[0].base_tree, 't-old', 'the commit builds on the tip');
      assert.deepEqual(gh.state.createdTrees[0].tree.map((e) => e.path), ['main.py', 'src/util.py']);
      assert.equal(gh.state.createdCommits[0].parents[0], 'c-old');
      assert.equal(gh.state.refPatches[0].force, false, 'a push may not rewrite history');
      assert.equal(gh.state.refPatches[0].branch, 'main');
      assert.equal(out.commit, 'c-new');
      assert.equal(out.branch, 'main');
      assert.equal(out.created_branch, false);
      assert.equal(out.files, 2);
      assert.equal(out.url, 'https://github.com/amine/td3/commit/c-new');
    });
  });

  await t.test('every host dialed is api.github.com and the token stays in a header', async () => {
    const gh = fakeGitHub({ refs: { main: { object: { sha: 'c-old' } } } });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    await client.push(TOKEN, { repo: 'amine/td3', files: [{ path: 'a.py', content: 'x' }] });
    for (const call of gh.calls) {
      assert.equal(new URL(call.url).hostname, 'api.github.com');
      assert.ok(!call.url.includes(TOKEN), 'a token in a URL would land in every access log');
      assert.ok(!JSON.stringify(call.body ?? {}).includes(TOKEN));
      assert.equal(call.headers.authorization, `Bearer ${TOKEN}`);
    }
  });

  await t.test('the first push to a branch that does not exist creates it', async () => {
    const gh = fakeGitHub({ refs: {} });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    const out = await client.push(TOKEN, { repo: 'amine/td3', branch: 'rendered/exercice', files: [{ path: 'a.py', content: 'x' }] });
    // A slash in a branch name is kept as a separator: `%2F` would miss the ref route.
    assert.equal(gh.calls[1].path, '/repos/amine/td3/git/ref/heads/rendered/exercice');
    assert.deepEqual(gh.state.createdCommits[0].parents, [], 'a first commit has no parent');
    assert.deepEqual(gh.state.refCreates, [{ ref: 'refs/heads/rendered/exercice', sha: 'c-new' }]);
    assert.equal(gh.state.refPatches.length, 0, 'nothing to fast-forward yet');
    assert.equal(out.created_branch, true);
  });

  await t.test('a folder is applied to every path, and a climbing path is refused whole', async () => {
    const gh = fakeGitHub({ refs: { main: { object: { sha: 'c-old' } } } });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    await client.push(TOKEN, {
      repo: 'amine/td3', dir: 'td3',
      files: [{ path: 'main.py', content: 'x' }, { path: 'src/util.py', content: 'y' }],
    });
    assert.deepEqual(gh.state.createdTrees[0].tree.map((e) => e.path),
      ['td3/main.py', 'td3/src/util.py']);

    const strict = fakeGitHub({ refs: { main: { object: { sha: 'c-old' } } } });
    const client2 = createGitHub({ fetchImpl: strict.fetchImpl });
    await assert.rejects(
      client2.push(TOKEN, { repo: 'amine/td3', files: [{ path: 'main.py', content: 'x' }, { path: '../out.py', content: 'y' }] }),
      (err) => err.status === 400 && /inside the project/.test(err.message),
    );
    assert.deepEqual(strict.state.createdTrees, [], 'one bad path stops the whole push instead of dropping a file');
  });

  await t.test('a folder name that is not a folder is refused before anything is sent', async () => {
    const gh = fakeGitHub();
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    await assert.rejects(
      client.push(TOKEN, { repo: 'amine/td3', dir: '../../etc', files: [{ path: 'a.py', content: 'x' }] }),
      (err) => err instanceof GitError && err.status === 400,
    );
    assert.deepEqual(gh.calls, [], 'refused on the way in, so github was never dialed');
  });

  await t.test('a read-only token stops before the tree is built', async () => {
    const gh = fakeGitHub({ repo: { permissions: { pull: true, push: false } } });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    await assert.rejects(client.push(TOKEN, { repo: 'amine/td3', files: [{ path: 'a.py', content: 'x' }] }),
      (err) => err.status === 403 && /cannot write/.test(err.message));
    assert.deepEqual(gh.state.createdTrees, []);
  });

  await t.test('a branch that moved underneath us comes back as a refusal to overwrite', async () => {
    const gh = fakeGitHub({ refs: { main: { object: { sha: 'c-old' } } }, refStatus: 409 });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    await assert.rejects(client.push(TOKEN, { repo: 'amine/td3', files: [{ path: 'a.py', content: 'x' }] }),
      (err) => err.status === 409 && /push again/.test(err.message));
  });

  await t.test('the budgets are measured before the request, not refused by github', async () => {
    const gh = fakeGitHub();
    const client = createGitHub({ fetchImpl: gh.fetchImpl, limits: { maxPushFiles: 2, maxPushChars: 20 } });
    const many = [{ path: 'a.py', content: 'x' }, { path: 'b.py', content: 'y' }, { path: 'c.py', content: 'z' }];
    await assert.rejects(client.push(TOKEN, { repo: 'amine/td3', files: many }),
      (err) => err.status === 413 && /too many files/.test(err.message));
    await assert.rejects(
      client.push(TOKEN, { repo: 'amine/td3', files: [{ path: 'a.py', content: 'x'.repeat(25) }] }),
      (err) => err.status === 413 && /too large/.test(err.message),
    );
    await assert.rejects(client.push(TOKEN, { repo: 'amine/td3', files: [] }),
      (err) => err.status === 400 && /no files to push/.test(err.message));
    assert.deepEqual(gh.calls, []);
  });

  await t.test('github trimming the file list is an error, not a partial success', async () => {
    const gh = fakeGitHub({ refs: { main: { object: { sha: 'c-old' } } }, state: { truncatedTree: true } });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    await assert.rejects(client.push(TOKEN, { repo: 'amine/td3', files: [{ path: 'a.py', content: 'x' }] }),
      (err) => err.status === 413 && /cut the file list short/.test(err.message));
    assert.deepEqual(gh.state.createdCommits, [], 'no commit is built out of a half tree');
  });

  await t.test('statuses the student has to act on keep their meaning', async () => {
    const cases = [
      [401, 401, /does not accept that token/],
      [403, 429, /limiting that token/],
      [302, 502, /not forwarded to another host/],
      [422, 502, /github refused/],
    ];
    for (const [status, want, message] of cases) {
      const gh = fakeGitHub({ repo: {}, refs: {} });
      gh.fetchImpl = async () => ({
        ok: status >= 200 && status < 300,
        status,
        json: async () => { throw new Error('unreadable'); },
        text: async () => JSON.stringify({ message: 'Unprocessable Entity' }),
      });
      const client = createGitHub({ fetchImpl: gh.fetchImpl });
      await assert.rejects(client.listRepos(TOKEN), (err) => err.status === want && message.test(err.message),
        `github ${status}`);
    }
  });

  await t.test('a repository name is a name and nothing else', () => {
    assert.equal(repoName('https://github.com/amine/td3.git'), 'amine/td3');
    assert.equal(repoName('  amine/td3  '), 'amine/td3');
    for (const bad of ['', 'amine', 'amine/td3/extra', 'https://evil.test/amine/td3', 'am/ne/td3', '..//x', 'a/b?c=1']) {
      assert.throws(() => repoName(bad), (err) => err instanceof GitError && err.status === 400, bad);
    }
  });
});

test('the github client reads a repository back as a project', async (t) => {
  const tree = {
    truncated: false,
    tree: [
      { path: 'main.py', type: 'blob', sha: 'b-py', size: 40, mode: '100644' },
      { path: 'utils/helpers.py', type: 'blob', sha: 'b-help', size: 30, mode: '100644' },
      { path: 'Main.java', type: 'blob', sha: 'b-java', size: 60, mode: '100644' },
      { path: 'vec.h', type: 'blob', sha: 'b-h', size: 20, mode: '100644' },
      { path: 'README.md', type: 'blob', sha: 'b-md', size: 900, mode: '100644' },
      { path: 'logo.png', type: 'blob', sha: 'b-png', size: 90_000, mode: '100644' },
      { path: 'huge.py', type: 'blob', sha: 'b-huge', size: 500_000, mode: '100644' },
      { path: 'dir', type: 'tree', sha: 't-dir', size: 0 },
    ],
  };
  const blobs = {
    'b-py': blob('print("hi")\n'),
    'b-help': blob('HELP = 1\n'),
    'b-java': blob('class Main {}\n'),
    'b-h': blob('#pragma once\n'),
  };

  await t.test('only the languages the editor opens come back, and the rest is explained', async () => {
    const gh = fakeGitHub({ trees: { main: tree }, blobs });
    const client = createGitHub({ fetchImpl: gh.fetchImpl, limits: { maxFileChars: 100_000, maxImportChars: 10_000, maxImportFiles: 20 } });
    const out = await client.readRepo(TOKEN, { repo: 'amine/td3' });
    assert.deepEqual(out.files.map((f) => [f.path, f.language]), [
      ['Main.java', 'java'], ['main.py', 'python'], ['utils/helpers.py', 'python'], ['vec.h', 'cpp'],
    ], 'paths sort, and a .h lands in C++ exactly as the app maps it');
    assert.deepEqual(out.files[1].content, 'print("hi")\n', 'base64 comes back as text');
    assert.deepEqual(out.skipped, [
      { path: 'README.md', reason: 'not a language CodePad opens' },
      { path: 'huge.py', reason: 'bigger than 100 kB' },
      { path: 'logo.png', reason: 'not a language CodePad opens' },
    ], 'paths arrive sorted, so the explanation reads like the tree');
    assert.equal(out.branch, 'main', 'no branch typed means the default one');
    assert.equal(out.name, 'td3');
    assert.equal(gh.state.refPatches.length + gh.state.refCreates.length, 0, 'reading cannot write');
    assert.ok(gh.calls.every((c) => c.method === 'GET'));
  });

  await t.test('the import budget decides what is fetched, and says so', async () => {
    const gh = fakeGitHub({ trees: { main: tree }, blobs });
    const client = createGitHub({ fetchImpl: gh.fetchImpl, limits: { maxFileChars: 100_000, maxImportChars: 10_000, maxImportFiles: 2 } });
    const out = await client.readRepo(TOKEN, { repo: 'amine/td3' });
    assert.deepEqual(out.files.map((f) => f.path), ['Main.java', 'main.py']);
    assert.deepEqual(out.skipped.filter((s) => /first 2 files/.test(s.reason)).map((s) => s.path),
      ['utils/helpers.py', 'vec.h']);
    // The two dropped files were never downloaded: the size came with the tree.
    assert.deepEqual(gh.calls.filter((c) => c.path.startsWith('/repos/amine/td3/git/blobs')).map((c) => c.path),
      ['/repos/amine/td3/git/blobs/b-java', '/repos/amine/td3/git/blobs/b-py']);
  });

  await t.test('binary content and a trimmed tree are reported, not hidden', async () => {
    const gh = fakeGitHub({
      trees: { main: { truncated: true, tree: [{ path: 'a.py', type: 'blob', sha: 'b-bin', size: 10 }] } },
      blobs: { 'b-bin': { encoding: 'base64', content: b64('ok\u0000no') } },
    });
    const client = createGitHub({ fetchImpl: gh.fetchImpl, limits: { maxFileChars: 100_000, maxImportChars: 10_000, maxImportFiles: 20 } });
    const out = await client.readRepo(TOKEN, { repo: 'amine/td3' });
    assert.deepEqual(out.files, []);
    assert.deepEqual(out.skipped, [{ path: 'a.py', reason: 'binary content' }]);
    assert.equal(out.truncated, true, 'github cut the list short, so the import is partial');
  });

  await t.test('an empty repository is a 404 that does not pretend to be a network failure', async () => {
    const gh = fakeGitHub({ trees: {}, repo: { default_branch: null } });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    await assert.rejects(client.readRepo(TOKEN, { repo: 'amine/td3' }),
      (err) => err.status === 404 && /no branch to read/.test(err.message));
  });

  await t.test('a branch with no commits is its own answer', async () => {
    const gh = fakeGitHub({ trees: {} });
    const client = createGitHub({ fetchImpl: gh.fetchImpl });
    await assert.rejects(client.readRepo(TOKEN, { repo: 'amine/td3', branch: 'sprint-2' }),
      (err) => err.status === 404 && /no commits yet/.test(err.message));
  });

  await t.test('a traversal in a repository path cannot climb out of the project', async () => {
    const gh = fakeGitHub({
      trees: { main: { tree: [{ path: 'a/../../b.py', type: 'blob', sha: 'b', size: 3 }], truncated: false } },
      blobs: { b: blob('x\n') },
    });
    const client = createGitHub({ fetchImpl: gh.fetchImpl, limits: { maxFileChars: 100_000 } });
    const out = await client.readRepo(TOKEN, { repo: 'amine/td3' });
    assert.deepEqual(out.files, [], 'it is not imported under a invented name either');
    assert.deepEqual(out.skipped, [{ path: 'a/../../b.py', reason: 'a path no repository should have' }]);
  });
});

test('the git routes authorise CodePad and the token separately', async (t) => {
  // The router owns no collection, so these cases run on their own express app:
  // `requireAuth` only verifies the JWT, and every assertion below is about what
  // happens **before** a call to github, which is exactly the security surface.
  const { default: gitRouter } = await import('../src/routes/git.js');
  const app = express();
  app.use(express.json());
  app.use('/api/git', gitRouter);
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'boom' });
  });
  const server = app.listen(0);
  await new Promise((done) => server.once('listening', done));
  t.after(() => new Promise((done) => server.close(done)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const student = jwt.sign({ sub: 7, role: 'student' }, config.jwtSecret);

  const hit = async (method, path, { token = student, gh = TOKEN, body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(gh ? { 'x-github-token': gh } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { /* nothing to read */ }
    return { status: res.status, json };
  };

  await t.test('a CodePad session is required before a github token means anything', async () => {
    assert.equal((await hit('GET', '/api/git/repos', { token: '' })).json.error, 'Missing Bearer token');
    assert.equal((await hit('POST', '/api/git/push', { token: '', body: { repo: 'amine/td3', files: [] } })).status, 401);
  });

  await t.test('the token is asked for in its own header, in a shape a header can carry', async () => {
    const missing = await hit('GET', '/api/git/repos', { gh: '' });
    assert.equal(missing.status, 400);
    assert.equal(missing.json.error, 'paste your github token first');

    for (const bad of [`Bearer ${TOKEN}`, 'ghp with spaces', `ghp_${'x'.repeat(300)}`]) {
      const out = await hit('GET', '/api/git/repos', { gh: bad });
      assert.equal(out.status, 400, bad);
      assert.equal(out.json.error, 'that is not a github token');
    }
  });

  await t.test('a repository or a tree that is not shaped right is refused locally', async () => {
    const bad = await hit('POST', '/api/git/push', { body: { repo: 'not a repo', files: [{ path: 'a.py', content: 'x' }] } });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error, 'give a repository as owner/name');

    const noFiles = await hit('POST', '/api/git/push', { body: { repo: 'amine/td3' } });
    assert.equal(noFiles.status, 400);
    assert.equal(noFiles.json.error, 'files must be a list');

    const wrong = await hit('POST', '/api/git/push', { body: { repo: 'amine/td3', files: [{ path: 'a.py' }] } });
    assert.equal(wrong.status, 400);
    assert.equal(wrong.json.error, 'every file needs a path and text content');
  });

  await t.test('an import needs a repository name and answers with an error shape', async () => {
    const out = await hit('POST', '/api/git/import', { body: { repo: 'amine' } });
    assert.equal(out.status, 400);
    assert.equal(out.json.error, 'give a repository as owner/name');
    const branches = await hit('GET', '/api/git/branches', { gh: '' });
    assert.equal(branches.json.error, 'paste your github token first');
  });

  await t.test('a refusal never repeats the credential back to the app', async () => {
    // A folder name the client would reject after the token check: the answer has
    // to stay free of it, and nothing below dials github on purpose.
    const out = await hit('POST', '/api/git/push', {
      body: { repo: 'amine/td3', dir: 'td3/..;x', files: [{ path: 'a.py', content: 'x' }] },
    });
    assert.equal(out.status, 400);
    assert.equal(out.json.error, 'that folder name cannot be used on github');
    assert.ok(!JSON.stringify(out.json).includes(TOKEN), out.json.error);
  });
});
