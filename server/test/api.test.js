import test from 'node:test';
import assert from 'node:assert/strict';

/// End-to-end coverage of the HTTP contract on top of MongoDB. This is the file
/// that proves the migration did not change what the Flutter app sees: every
/// response keeps the old row shape (`id` an integer, `created_at` a
/// `YYYY-MM-DD HH:MM:SS` string), because the client casts those fields and a
/// string where it expects an int throws only on the student's phone.
///
/// It runs against its own database (`codepad_api_test`), never the one the app
/// writes to, and it needs the cluster reachable - the server has no local
/// database any more, so neither does the test.
const TEST_DB = 'codepad_api_test';

// `api_admin` has to be an administrator, and login re-derives the role from
// ADMIN_USERNAMES on every sign-in, so the environment has to be set before the
// modules that read it are loaded - hence the dynamic imports below.
process.env.ADMIN_USERNAMES = [process.env.ADMIN_USERNAMES, 'api_admin'].filter(Boolean).join(',');
const { app } = await import('../src/app.js');
const { close, col, connect, nextId, nowStamp } = await import('../src/db.js');
const { ensureSeed: seedDocs } = await import('../src/routes/docs.js');

let server = null;
let base = '';
const state = {};

/// Empties the test database but keeps the collections, so the unique indexes
/// `connect()` created survive: dropping the database would drop them with it,
/// and the duplicate-key paths below are part of what this suite tests.
async function clear() {
  const { COLLECTIONS } = await import('../src/db.js');
  await Promise.all(COLLECTIONS.filter((n) => n !== 'counters').map((n) => col(n).deleteMany({})));
}

async function http(method, path, { token, body, timeoutMs = 60_000, headers = {} } = {}) {
  const res = await fetch(base + path, {
    method,
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch((e) => (e?.name === 'TimeoutError' ? null : Promise.reject(e)));
  if (!res) return { status: 'timeout', json: null };
  let json = null;
  try { json = await res.json(); } catch { /* 204 and non-JSON answers */ }
  return { status: res.status, json };
}

test('the HTTP API on MongoDB', async (t) => {
  t.after(async () => {
    if (server) await new Promise((done) => server.close(done));
    if (base) await clear();
    await close();
  });

  await t.test('the server boots against the cluster and seeds the documentation', async () => {
    await connect({ database: TEST_DB });
    // A run that died before its own cleanup would otherwise leave the accounts
    // this suite registers, and registration would answer 409.
    await clear();
    await seedDocs();
    server = app.listen(0);
    await new Promise((done) => server.once('listening', done));
    base = `http://127.0.0.1:${server.address().port}`;
    const health = await http('GET', '/health');
    assert.equal(health.json.status, 'ok');
  });

  await t.test('registering hands back a token whose id is the numeric one', async () => {
    const r = await http('POST', '/api/auth/register', {
      body: { username: 'api_admin', email: 'api_admin@x.tn', password: 'secret123' },
    });
    assert.equal(r.status, 201);
    assert.ok(Number.isInteger(r.json.user.id), `user.id was ${JSON.stringify(r.json.user)}`);
    assert.ok(r.json.token);
    state.adminId = r.json.user.id;

    // The id travels inside the token, so every `sub`-based route depends on it.
    const me = await http('GET', '/api/auth/me', { token: r.json.token });
    assert.equal(me.status, 200);
    assert.equal(me.json.user.id, r.json.user.id);
    assert.equal(me.json.user.password_hash, undefined, 'the hash must never leave the server');

    // `api_admin` is named in ADMIN_USERNAMES above, so login is what promotes it.
    state.adminId = r.json.user.id;
    state.adminToken = (await http('POST', '/api/auth/login', {
      body: { username: 'api_admin', password: 'secret123' },
    })).json.token;
    assert.equal((await http('GET', '/api/auth/me', { token: state.adminToken })).json.user.role, 'admin',
      'the environment list is what decides the role, on every sign-in');
  });

  await t.test('account endpoints keep their old answers', async () => {
    const stu = await http('POST', '/api/auth/register', {
      body: { username: 'api_stu', email: 'api_stu@x.tn', password: 'secret123' },
    });
    state.stuToken = stu.json.token;
    state.stuId = stu.json.user.id;
    assert.equal(stu.json.user.role, 'student');

    assert.equal((await http('POST', '/api/auth/register', {
      body: { username: 'api_stu', email: 'other@x.tn', password: 'secret123' },
    })).status, 409);
    assert.equal((await http('POST', '/api/auth/register', {
      body: { username: 'api_short', email: 'short@x.tn', password: '123' },
    })).status, 400);
    assert.equal((await http('POST', '/api/auth/login', {
      body: { username: 'api_stu', password: 'nope' },
    })).status, 401);
    const byEmail = await http('POST', '/api/auth/login', {
      body: { username: 'api_stu@x.tn', password: 'secret123' },
    });
    assert.equal(byEmail.status, 200, 'the old route accepted an email in the username field');
    assert.equal((await http('GET', '/api/auth/me')).status, 401);
    assert.equal((await http('POST', '/api/auth/refresh', { token: state.stuToken })).status, 200);

    const patched = await http('PATCH', '/api/auth/me', { token: state.stuToken, body: { email: 'renamed@x.tn' } });
    assert.equal(patched.status, 200);
    assert.equal(patched.json.user.email, 'renamed@x.tn');

    assert.equal((await http('POST', '/api/auth/password', {
      token: state.stuToken, body: { current: 'secret123', next: 'secret456' },
    })).status, 200);
    assert.equal((await http('POST', '/api/auth/login', {
      body: { username: 'api_stu', password: 'secret456' },
    })).status, 200, 'the new hash is the one that answers');
    state.stuToken = (await http('POST', '/api/auth/login', {
      body: { username: 'api_stu', password: 'secret456' },
    })).json.token;
  });

  await t.test('the admin roster aggregates instead of looping over rows', async () => {
    const r = await http('GET', '/api/auth/users', { token: state.adminToken });
    assert.equal(r.status, 200);
    const me = r.json.items.find((u) => u.id === state.adminId);
    assert.ok(me, 'the admin is listed');
    assert.ok(Number.isInteger(me.runs) && Number.isInteger(me.quizzes), 'both counts are numbers');
    assert.equal(me.password_hash, undefined);
    assert.equal((await http('GET', '/api/auth/users', { token: state.stuToken })).status, 403);
  });

  await t.test('roles can be moved by hand, and the last admin cannot be demoted', async () => {
    const up = await http('PATCH', `/api/auth/users/${state.stuId}/role`, {
      token: state.adminToken, body: { role: 'admin' },
    });
    assert.equal(up.status, 200);
    assert.equal(up.json.user.role, 'admin');
    assert.equal((await http('PATCH', `/api/auth/users/${state.stuId}/role`, {
      token: state.adminToken, body: { role: 'student' },
    })).json.user.role, 'student');
    assert.equal((await http('PATCH', `/api/auth/users/${state.adminId}/role`, {
      token: state.adminToken, body: { role: 'student' },
    })).status, 409, 'demoting the only admin would lock everyone out');
  });

  await t.test('a rejected route answers instead of killing the process', async () => {
    // `abc` cannot be an id, so the driver refuses the query inside an async
    // handler. Express 4 does not await handlers, and Node 18 exits on an
    // unhandled rejection: without app.js's guard this request takes the server
    // down with it instead of answering 500.
    const r = await http('PATCH', '/api/auth/users/abc/role', {
      token: state.adminToken, body: { role: 'admin' },
    });
    assert.notEqual(r.status, 'timeout');
    assert.ok(r.status >= 400 && r.status < 600, `status was ${r.status}`);
    const health = await http('GET', '/health');
    assert.equal(health.json.status, 'ok', 'and the server is still alive afterwards');
  });

  await t.test('documentation pages carry their quizzes and no answers', async () => {
    const list = await http('GET', '/api/docs');
    assert.equal(list.status, 200);
    assert.ok(list.json.items.length >= 6, 'the seed is readable');
    assert.equal(list.json.items[0].body, undefined, 'the list stays light');

    const slug = list.json.items.find((d) => d.language === 'sql').slug;
    const doc = await http('GET', `/api/docs/${slug}`, { token: state.stuToken });
    assert.ok(doc.json.body.length > 20);
    assert.ok(doc.json.quizzes.length > 0);
    assert.ok(doc.json.quizzes.every((q) => q.answer_index === undefined), 'the answer never ships');
    assert.ok(doc.json.quizzes.every((q) => Array.isArray(q.options)), 'options are a real array');
    state.quizSlug = slug;
    state.quizCount = doc.json.quizzes.length;

    assert.equal((await http('GET', '/api/docs?q=python')).json.items.length > 0, true);
    assert.equal((await http('GET', '/api/docs/does-not-exist')).status, 404);
  });

  await t.test('quiz attempts are stored and read back as progress', async () => {
    const submit = await http('POST', `/api/docs/${state.quizSlug}/quiz/submit`, {
      token: state.stuToken, body: { answers: Array(state.quizCount).fill(0) },
    });
    assert.equal(submit.status, 200);
    assert.equal(submit.json.total, state.quizCount);
    const again = await http('GET', `/api/docs/${state.quizSlug}`, { token: state.stuToken });
    assert.equal(again.json.progress.attempts, 1);
    assert.ok(Number.isInteger(again.json.progress.best));
    // Someone else's attempt must not show up here.
    const other = await http('GET', `/api/docs/${state.quizSlug}`, { token: state.adminToken });
    assert.equal(other.json.progress, null);
  });

  await t.test('only an admin writes documentation', async () => {
    const created = await http('POST', '/api/docs', {
      token: state.adminToken,
      body: { slug: 'api-doc', language: 'python', title: 'Api doc', body: 'text' },
    });
    assert.equal(created.status, 201);
    assert.equal((await http('POST', '/api/docs', {
      token: state.adminToken,
      body: { slug: 'api-doc', language: 'python', title: 'Api doc', body: 'text' },
    })).status, 409);
    assert.equal((await http('POST', '/api/docs', {
      token: state.stuToken,
      body: { slug: 'nope', language: 'python', title: 'x', body: 'y' },
    })).status, 403);
  });

  await t.test('the forum list counts replies and votes in one pass', async () => {
    const thread = await http('POST', '/api/forum/threads', {
      token: state.stuToken, body: { title: 'Api thread', body: 'stored in mongo?' },
    });
    assert.equal(thread.status, 201);
    assert.ok(Number.isInteger(thread.json.id), 'the id is the numeric one');
    state.threadId = thread.json.id;

    assert.equal((await http('POST', '/api/forum/threads', {
      token: state.stuToken, body: { title: 'x', body: '' },
    })).status, 400);

    const reply = await http('POST', `/api/forum/threads/${state.threadId}/replies`, {
      token: state.adminToken, body: { body: 'yes' },
    });
    assert.equal(reply.status, 201);

    const list = await http('GET', '/api/forum/threads');
    const row = list.json.items.find((x) => x.id === state.threadId);
    assert.equal(row.reply_count, 1, 'the COUNT subquery still arrives');
    assert.equal(row.score, 0, 'a thread with no votes scores 0, not null');
    assert.equal(row.author, 'api_stu', 'the author name is joined');
    assert.ok(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.created_at), row.created_at);
    assert.ok((await http('GET', '/api/forum/threads?q=Api')).json.items.some((x) => x.id === state.threadId));

    const detail = await http('GET', `/api/forum/threads/${state.threadId}`);
    assert.equal(detail.json.thread.score, 0);
    assert.equal(detail.json.replies.length, 1);
    assert.equal(detail.json.replies[0].author, 'api_admin');
    assert.equal(detail.json.replies[0].body, 'yes');

    assert.equal((await http('GET', '/api/forum/threads/abc')).status, 404, 'a non-numeric id is a 404, not a crash');
  });

  await t.test('votes are one row per account and thread', async () => {
    const up = await http('POST', `/api/forum/threads/${state.threadId}/vote`, {
      token: state.adminToken, body: { value: 1 },
    });
    assert.equal(up.json.score, 1);
    assert.equal((await http('POST', `/api/forum/threads/${state.threadId}/vote`, {
      token: state.adminToken, body: { value: 1 },
    })).json.score, 1, 'voting twice is still one vote');
    assert.equal((await http('POST', `/api/forum/threads/${state.threadId}/vote`, {
      token: state.adminToken, body: { value: -1 },
    })).json.score, -1, 'and switching sides replaces it');
    assert.equal((await http('POST', `/api/forum/threads/${state.threadId}/vote`, {
      token: state.stuToken, body: { value: 1 },
    })).json.score, 0, 'two accounts add up');
    assert.equal((await http('POST', `/api/forum/threads/${state.threadId}/vote`, {
      token: state.stuToken, body: { value: 5 },
    })).status, 400);
    assert.equal(await col('votes').countDocuments({ thread_id: state.threadId }), 2);
  });

  await t.test('deleting a thread takes its replies and votes with it', async () => {
    assert.equal((await http('DELETE', `/api/forum/threads/${state.threadId}`, { token: state.stuToken })).status, 204);
    assert.equal((await http('GET', `/api/forum/threads/${state.threadId}`)).status, 404);
    assert.equal(await col('replies').countDocuments({ thread_id: state.threadId }), 0);
    assert.equal(await col('votes').countDocuments({ thread_id: state.threadId }), 0);
  });

  await t.test('a project is one document with its tree inside', async () => {
    const push = await http('POST', '/api/projects', {
      token: state.stuToken,
      body: {
        name: 'api-project',
        folders: ['src'],
        files: [
          { path: 'src/main.py', language: 'python', content: 'print("hi")', stdin: '' },
          { path: 'index.html', language: 'html', content: '<h1>hi</h1>', stdin: '' },
        ],
      },
    });
    const pid = push.json?.project?.id ?? push.json?.id;
    assert.equal(push.status, 201);
    assert.ok(Number.isInteger(pid), JSON.stringify(push.json));

    const list = await http('GET', '/api/projects', { token: state.stuToken });
    const row = list.json.items.find((p) => p.id === pid);
    assert.ok(row.file_count === 2 || row.files === 2, 'the list counts files instead of sending them');
    assert.equal(row.name, 'api-project');

    const detail = await http('GET', `/api/projects/${pid}`, { token: state.stuToken });
    assert.deepEqual(detail.json.files.map((f) => f.path), ['index.html', 'src/main.py'], 'sorted by path, as before');
    assert.equal(detail.json.files[0]._id, undefined, 'an embedded file has no id of its own');

    assert.equal((await http('GET', `/api/projects/${pid}`, { token: state.adminToken })).status, 404,
      "someone else's project is not there");

    const put = await http('PUT', `/api/projects/${pid}`, {
      token: state.stuToken,
      body: { name: 'api-project', files: [{ path: 'a.py', language: 'python', content: 'x=1', stdin: '' }], folders: [] },
    });
    assert.equal(put.status, 200);
    const after = await http('GET', `/api/projects/${pid}`, { token: state.stuToken });
    assert.deepEqual(after.json.files.map((f) => f.path), ['a.py'], 'the tree is replaced, not appended to');

    assert.equal((await http('POST', '/api/projects', {
      token: state.stuToken,
      body: { name: 'bad', files: [{ path: '../escape.py', language: 'python', content: 'x', stdin: '' }] },
    })).status >= 400, true);
    assert.equal((await http('DELETE', `/api/projects/${pid}`, { token: state.stuToken })).status >= 200, true);
    assert.equal((await http('GET', `/api/projects/${pid}`, { token: state.stuToken })).status, 404);
  });

  await t.test('libraries keep their lease, budget and refusals', async () => {
    const empty = await http('GET', '/api/libs', { token: state.stuToken });
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.json.items, []);
    assert.ok(Number.isInteger(empty.json.budget.packages));

    // The refusal the student sees for numpy is a contract, not an accident.
    assert.equal((await http('POST', '/api/libs', {
      token: state.stuToken, body: { name: 'numpy', language: 'python' },
    })).status, 422);

    const local = await http('POST', '/api/libs', {
      token: state.stuToken,
      body: { language: 'cpp', name: 'tinyjson', files: [{ path: 'tiny_json.hpp', content: '#pragma once\ninline int a(){return 7;}\n' }] },
    });
    assert.equal(local.status, 201);
    assert.equal(local.json.version, 'local');
    const held = await http('GET', '/api/libs?language=cpp', { token: state.stuToken });
    assert.deepEqual(held.json.items.map((l) => l.name), ['tinyjson']);
    assert.ok(held.json.items[0].expires_at > nowStamp(), 'the lease is in the future');
    assert.equal((await http('POST', '/api/libs/tinyjson/renew?language=cpp', { token: state.stuToken })).status, 200);
    assert.equal((await http('DELETE', '/api/libs/tinyjson?language=cpp', { token: state.stuToken })).status, 200);
    assert.deepEqual((await http('GET', '/api/libs?language=cpp', { token: state.stuToken })).json.items, []);
    assert.equal((await http('DELETE', '/api/libs/tinyjson?language=cpp', { token: state.stuToken })).status, 404);
  });

  await t.test('the run history reads the executions collection', async () => {
    const before = await http('GET', '/api/exec/history', { token: state.stuToken });
    assert.equal(before.status, 200);
    assert.deepEqual(before.json.items, []);

    // The sandbox itself is written after the upstream answers, and ce.judge0.com
    // is a shared free service: the row is inserted here so the read path is
    // tested without depending on whether the sandbox is having a good hour.
    const id = await nextId('executions');
    await col('executions').insertOne({
      _id: id, user_id: state.stuId, language: 'python', filename: 'main.py',
      exit_code: 0, created_at: nowStamp(),
    });
    const after = await http('GET', '/api/exec/history', { token: state.stuToken });
    assert.equal(after.json.items.length, 1);
    assert.equal(after.json.items[0].id, id);
    assert.equal(after.json.items[0].language, 'python');
    assert.equal(after.json.items[0].source, undefined, 'the source stays out of the list');
    assert.ok(Number.isInteger(after.json.items[0].exit_code));
    assert.equal((await http('GET', '/api/exec/history', { token: state.adminToken })).json.items.length, 0,
      'a student sees only their own runs');
    const queue = await http('GET', '/api/exec/queue', { token: state.stuToken });
    assert.equal(queue.status, 200);
    assert.ok(Number.isInteger(queue.json.inflight ?? 0), JSON.stringify(queue.json));
  });

  await t.test('a real run either executes or answers with an error, and never hangs', async () => {
    const r = await http('POST', '/api/exec', {
      token: state.stuToken, body: { language: 'python', source: 'print(2+2)', stdin: '' }, timeoutMs: 25_000,
    });
    if (r.status === 'timeout') {
      t.diagnostic('ce.judge0.com did not answer within 25 s - the sandbox is shared and busy, not the server');
      return;
    }
    if (r.status === 200) {
      assert.equal(String(r.json.stdout).trim(), '4');
      return;
    }
    // A shared free sandbox answers 429/502 when it is full; what matters here is
    // that it answers with JSON instead of a hang or an HTML error page.
    assert.ok(r.status >= 400 && r.status < 600, `sandbox refusal came back as ${r.status}`);
    assert.ok(typeof r.json.error === 'string', 'and it is still a readable error for the app');
  });

  await t.test('sharing a file invites by name or email and hands over read access', async () => {
    const other = await http('POST', '/api/auth/register', {
      body: { username: 'api_other', email: 'api_other@x.tn', password: 'secret123' },
    });
    state.otherToken = other.json.token;
    state.otherId = other.json.user.id;

    const push = await http('POST', '/api/projects', {
      token: state.stuToken,
      body: {
        name: 'shared-tree',
        folders: [],
        files: [{ path: 'src/main.py', language: 'python', content: 'print("shared")', stdin: '' }],
      },
    });
    assert.equal(push.status, 201);
    state.shareProject = push.json.id;
    const path = 'src/main.py';
    const open = (token) => http('GET',
      `/api/shares/file?project_id=${state.shareProject}&path=${encodeURIComponent(path)}`, { token });
    const invite = (token, to) => http('POST', '/api/shares', {
      token, body: { project_id: state.shareProject, path, to },
    });

    // The popup needs a list to pick from, and that list is the one place an
    // address could leak, so it ships a hint rather than the mail.
    const lookup = await http('GET', '/api/auth/lookup?q=adm', { token: state.stuToken });
    assert.equal(lookup.status, 200);
    const hit = lookup.json.items.find((u) => u.username === 'api_admin');
    assert.ok(hit, 'an account is findable by name');
    assert.equal(hit.email, undefined, 'the address itself never leaves the server');
    assert.notEqual(hit.hint, 'api_admin@x.tn');
    assert.ok(hit.hint.includes('@'), `the hint is still recognisable: ${hit.hint}`);
    assert.deepEqual((await http('GET', '/api/auth/lookup?q=a', { token: state.stuToken })).json.items, [],
      'one keystroke is not a search');

    assert.equal((await invite(state.stuToken, 'api_stu')).status, 400, 'you already own the file');
    assert.equal((await invite(state.stuToken, 'ghost')).status, 404,
      'an address with no account here has nowhere to be delivered');
    assert.equal((await invite(state.otherToken, 'api_admin')).status, 404,
      "a file that is not yours cannot be shared, and its existence is not confirmed");
    assert.equal((await http('POST', '/api/shares', {
      token: state.stuToken, body: { project_id: state.shareProject, path: 'gone.py', to: 'api_admin' },
    })).status, 404, 'a path that is not in the tree');

    const invited = await invite(state.stuToken, 'API_ADMIN@X.TN');
    assert.equal(invited.status, 201, 'matched on the email, whatever the case');
    state.shareId = invited.json.id;

    const inbox = await http('GET', '/api/shares/inbox', { token: state.adminToken });
    assert.equal(inbox.json.unread, 1, 'the unanswered invitation is the notification');
    const shot = inbox.json.items.find((i) => i.id === state.shareId);
    assert.equal(shot.project_name, 'shared-tree');
    assert.equal(shot.owner.username, 'api_stu');
    assert.equal(shot.available, true);
    assert.equal((await open(state.adminToken)).status, 404, 'invited is not yet accepted');

    const accept = await http('POST', `/api/shares/${state.shareId}/answer`, {
      token: state.adminToken, body: { accept: true },
    });
    assert.equal(accept.json.status, 'accepted');
    const read = await open(state.adminToken);
    assert.equal(read.status, 200);
    assert.equal(read.json.role, 'reader');
    assert.equal(read.json.content, 'print("shared")');
    assert.equal(read.json.readers, undefined, 'the roster of readers is the owner view only');
    assert.equal((await open(state.otherToken)).status, 404, 'a stranger is not invited');
    assert.equal((await http('PUT', `/api/projects/${state.shareProject}`, {
      token: state.adminToken, body: { name: 'shared-tree', files: [], folders: [] },
    })).status, 404, 'a reader cannot rewrite the tree');
    const again = await invite(state.stuToken, 'api_admin');
    assert.equal(again.json.note, 'already a reader', 're-inviting is not an error');

    const note = await http('POST', '/api/shares/file/comments', {
      token: state.adminToken, body: { project_id: state.shareProject, path, line: 1, body: 'why print?' },
    });
    assert.equal(note.status, 201);
    assert.equal(note.json.author, 'api_admin', 'the owner needs to know who wrote it');
    state.commentId = note.json.id;
    assert.equal((await http('POST', '/api/shares/file/comments', {
      token: state.otherToken, body: { project_id: state.shareProject, path, body: 'nope' },
    })).status, 404);
    assert.equal((await http('POST', '/api/shares/file/comments', {
      token: state.adminToken, body: { project_id: state.shareProject, path, body: '   ' },
    })).status, 400);

    const ownerView = await open(state.stuToken);
    assert.equal(ownerView.json.role, 'owner');
    assert.equal(ownerView.json.comments.length, 1);
    assert.equal(ownerView.json.comments[0].author, 'api_admin');
    assert.deepEqual(ownerView.json.readers, [{ id: state.shareId, username: 'api_admin', status: 'accepted' }]);
    const sent = await http('GET', '/api/shares/sent', { token: state.stuToken });
    assert.equal(sent.json.items.find((s) => s.id === state.shareId).comments, 1);

    assert.equal((await http('PATCH', `/api/shares/file/comments/${state.commentId}`, {
      token: state.otherToken, body: { resolved: true },
    })).status, 403, 'a stranger does not close someone else\'s thread');
    const resolved = await http('PATCH', `/api/shares/file/comments/${state.commentId}`, {
      token: state.stuToken, body: { resolved: true },
    });
    assert.equal(resolved.json.resolved, true, 'the file owner may');

    assert.equal((await http('DELETE', `/api/shares/${state.shareId}`, { token: state.adminToken })).status, 404,
      'only the owner revokes');
    assert.equal((await http('DELETE', `/api/shares/${state.shareId}`, { token: state.stuToken })).status, 204);
    assert.equal((await open(state.adminToken)).status, 404, 'and revoking takes the file back');

    // A declined invitation is a closed door, not a pending one.
    const decline = await invite(state.stuToken, 'api_other');
    await http('POST', `/api/shares/${decline.json.id}/answer`, { token: state.otherToken, body: { accept: false } });
    assert.equal((await open(state.otherToken)).status, 404);
    const declined = (await http('GET', '/api/shares/inbox', { token: state.otherToken })).json.items
      .find((i) => i.id === decline.json.id);
    assert.equal(declined.status, 'declined');
    const rearmed = await invite(state.stuToken, 'api_other');
    assert.equal(rearmed.json.note, 'invitation sent again');

    // The bell counts what can still be answered: when the owner deletes the file
    // behind an invitation, the row stays listed but stops asking for attention.
    assert.equal((await http('PUT', `/api/projects/${state.shareProject}`, {
      token: state.stuToken, body: { name: 'shared-tree', files: [], folders: [] },
    })).status, 200);
    const staleInbox = (await http('GET', '/api/shares/inbox', { token: state.otherToken })).json;
    assert.equal(staleInbox.items.find((i) => i.id === rearmed.json.id).available, false,
      'the lost file is still announced');
    assert.equal(staleInbox.unread, 0, 'but an answerable no more is not a notification');

    // Deleting the project must not leave a dead id in either collection.
    assert.equal((await http('DELETE', `/api/projects/${state.shareProject}`, { token: state.stuToken })).json.deleted,
      state.shareProject);
    assert.equal(await col('shares').countDocuments({ project_id: state.shareProject }), 0);
    assert.equal(await col('comments').countDocuments({ project_id: state.shareProject }), 0);
  });

  await t.test('the admin page is served by the backend, next to the api it calls', async () => {
    const res = await fetch(`${base}/admin`, { signal: AbortSignal.timeout(30_000) });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.ok(html.includes('CodePad'), 'the markup ships with the server, not with a build');
    assert.ok(html.includes('/api/admin/overview'), 'and it calls the same origin it came from');
    assert.equal((await http('GET', '/api/admin/overview')).status, 401);
    assert.equal((await http('GET', '/api/admin/overview', { token: state.stuToken })).status, 403,
      'a student token cannot read a single row of it');
  });

  await t.test('the overview counts once and names the runs it lists', async () => {
    const push = await http('POST', '/api/projects', {
      token: state.stuToken,
      body: {
        name: 'admin-seen',
        folders: [],
        files: [
          { path: 'a.py', language: 'python', content: 'x=1', stdin: '' },
          { path: 'b.py', language: 'python', content: 'y=2', stdin: '' },
        ],
      },
    });
    state.adminProject = push.json.id;

    const r = await http('GET', '/api/admin/overview', { token: state.adminToken });
    assert.equal(r.status, 200);
    assert.ok(r.json.counts.users >= 3, JSON.stringify(r.json.counts));
    assert.equal(r.json.counts.admins, 1);
    assert.ok(r.json.counts.files >= 2, 'files are summed inside the cluster');
    assert.ok(r.json.counts.readers_active >= 0);
    assert.ok(r.json.recent_runs.every((x) => typeof x.author === 'string'), 'a run names its student');
    assert.ok(r.json.new_accounts.every((u) => u.password_hash === undefined && Number.isInteger(u.id)));
    assert.ok(Number.isInteger(r.json.queue.maxInflight), 'the sandbox queue is reported too');
  });

  await t.test('a role only lasts as long as the database says it does', async () => {
    // The token is a copy of the role taken when it was signed. A week is a long
    // time, so the admin surface re-reads it: this is the difference between a
    // demotion meaning "you lose the powers" and meaning "you lose them on
    // Monday". The student routes keep trusting the token, and pay nothing.
    await http('PATCH', `/api/auth/users/${state.stuId}/role`, {
      token: state.adminToken, body: { role: 'admin' },
    });
    // Signing in re-derives the role from ADMIN_USERNAMES, so the way an account
    // holds an admin claim is a refresh: that route re-signs from the database.
    const promoted = await http('POST', '/api/auth/refresh', { token: state.stuToken });
    assert.equal(promoted.json.user.role, 'admin');
    const stale = promoted.json.token;
    assert.equal((await http('GET', '/api/admin/overview', { token: stale })).status, 200,
      'while the account is an admin, the page opens');

    await http('PATCH', `/api/auth/users/${state.stuId}/role`, {
      token: state.adminToken, body: { role: 'student' },
    });
    assert.equal((await http('GET', '/api/admin/overview', { token: stale })).status, 403,
      'the same token, signed minutes ago, no longer reaches another account');
    assert.equal((await http('GET', '/api/auth/users', { token: stale })).status, 403);
    assert.equal((await http('PUT', '/api/docs/sql', { token: stale, body: { title: 'hijacked' } })).status, 403);
    assert.equal((await http('GET', '/api/exec/history', { token: state.stuToken })).status, 200,
      'and the student routes still work for them');
  });

  await t.test('an admin reads one account and can hand out a new password', async () => {
    const d = await http('GET', `/api/admin/users/${state.stuId}`, { token: state.adminToken });
    assert.equal(d.status, 200);
    assert.equal(d.json.user.password_hash, undefined);
    assert.equal(d.json.user.username, 'api_stu');
    assert.ok(d.json.projects.some((p) => p.id === state.adminProject));
    assert.equal(d.json.counts.files, 2);
    assert.ok(d.json.counts.runs >= 1, 'the runs counted are not capped by the 15 listed');
    assert.ok(Array.isArray(d.json.shared_by_them));

    assert.equal((await http('GET', `/api/admin/users/${state.stuId}`, { token: state.stuToken })).status, 403);
    assert.equal((await http('GET', '/api/admin/users/999999', { token: state.adminToken })).status, 404);
    assert.equal((await http('POST', `/api/admin/users/${state.stuId}/password`, {
      token: state.adminToken, body: { password: '12' },
    })).status, 400);
    assert.equal((await http('POST', '/api/admin/users/999999/password', {
      token: state.adminToken, body: { password: 'resetpass' },
    })).status, 404);
    const reset = await http('POST', `/api/admin/users/${state.stuId}/password`, {
      token: state.adminToken, body: { password: 'resetpass' },
    });
    assert.equal(reset.json.ok, true);
    const back = await http('POST', '/api/auth/login', { body: { username: 'api_stu', password: 'resetpass' } });
    assert.equal(back.status, 200);
    assert.equal((await http('POST', '/api/auth/login', {
      body: { username: 'api_stu', password: 'secret456' },
    })).status, 401, 'the old password is gone, and the admin page never learned it');
    state.stuToken = back.json.token;
  });

  await t.test('an admin edits documentation, and the answers travel only to them', async () => {
    const created = await http('POST', '/api/docs', {
      token: state.adminToken,
      body: { slug: 'admin-doc', language: 'python', title: 'Admin doc', body: 'first text' },
    });
    assert.equal(created.status, 201);
    state.adminDocId = (await col('docs').findOne({ slug: 'admin-doc' }))._id;

    const put = await http('PUT', '/api/docs/admin-doc', {
      token: state.adminToken,
      body: { title: 'Renamed', quizzes: [{ question: '2+2?', options: ['3', '4'], answer_index: 1 }] },
    });
    assert.equal(put.status, 200);
    assert.deepEqual(put.json.changed.sort(), ['quizzes', 'title']);

    const publicView = await http('GET', '/api/docs/admin-doc');
    assert.equal(publicView.json.title, 'Renamed');
    assert.equal(publicView.json.quizzes[0].answer_index, undefined, 'the learner still gets no answer');
    const full = await http('GET', '/api/docs/admin-doc/full', { token: state.adminToken });
    assert.equal(full.json.quizzes[0].answer_index, 1, 'the editor has to see it to keep it');
    assert.equal((await http('GET', '/api/docs/admin-doc/full', { token: state.stuToken })).status, 403);
    assert.equal((await http('PUT', '/api/docs/admin-doc', {
      token: state.stuToken, body: { title: 'nope' },
    })).status, 403);
    assert.equal((await http('PUT', '/api/docs/admin-doc', { token: state.adminToken, body: {} })).status, 400);
    assert.equal((await http('PUT', '/api/docs/admin-doc', {
      token: state.adminToken, body: { quizzes: [{ question: 'x', options: ['a'], answer_index: 0 }] },
    })).status, 400, 'one option is not a question');
    assert.equal((await http('PUT', '/api/docs/admin-doc', {
      token: state.adminToken, body: { quizzes: [{ question: 'x', options: ['a', 'b'], answer_index: 5 }] },
    })).status, 400, 'the answer has to point inside its options');

    const tried = await http('POST', '/api/docs/admin-doc/quiz/submit', {
      token: state.stuToken, body: { answers: [1] },
    });
    assert.equal(tried.json.score, 1);
    assert.equal((await http('DELETE', '/api/docs/admin-doc', { token: state.stuToken })).status, 403);
    assert.equal((await http('DELETE', '/api/docs/admin-doc', { token: state.adminToken })).status, 204);
    assert.equal((await http('GET', '/api/docs/admin-doc')).status, 404);
    assert.equal(await col('quiz_attempts').countDocuments({ doc_id: state.adminDocId }), 0,
      'the tries on a deleted page go with it');
  });

  await t.test('moderation reaches a thread and a reply the caller did not write', async () => {
    const thread = await http('POST', '/api/forum/threads', {
      token: state.stuToken, body: { title: 'Need help', body: 'my run hangs', tags: 'python' },
    });
    const reply = await http('POST', `/api/forum/threads/${thread.json.id}/replies`, {
      token: state.otherToken, body: { body: 'same here' },
    });
    assert.equal((await http('PATCH', `/api/forum/threads/${thread.json.id}`, {
      token: state.otherToken, body: { title: 'hijacked' },
    })).status, 403, 'a stranger cannot retitle someone else question');
    const edit = await http('PATCH', `/api/forum/threads/${thread.json.id}`, {
      token: state.adminToken, body: { title: 'Need help with a hanging run', tags: 'python,runs' },
    });
    assert.equal(edit.status, 200);
    const read = await http('GET', `/api/forum/threads/${thread.json.id}`);
    assert.equal(read.json.thread.title, 'Need help with a hanging run');
    assert.ok(read.json.thread.edited_at, 'the edit is stamped, not hidden');
    assert.equal((await http('PATCH', '/api/forum/threads/abc', {
      token: state.adminToken, body: { title: 'x' },
    })).status, 404, 'a non-numeric id answers instead of reaching the driver');
    assert.equal((await http('PATCH', `/api/forum/threads/${thread.json.id}`, {
      token: state.adminToken, body: {},
    })).status, 400);

    assert.equal((await http('DELETE', `/api/forum/replies/${reply.json.id}`, { token: state.adminToken })).status, 204);
    assert.equal((await http('GET', `/api/forum/threads/${thread.json.id}`)).json.replies.length, 0);
    assert.equal((await http('DELETE', '/api/forum/replies/999999', { token: state.adminToken })).status, 404);
    assert.equal((await http('DELETE', `/api/forum/threads/${thread.json.id}`, { token: state.adminToken })).status, 204);
  });

  await t.test('every project is visible to an admin and an account deletion leaves nothing behind', async () => {
    const list = await http('GET', '/api/admin/projects', { token: state.adminToken });
    const seen = list.json.items.find((p) => p.id === state.adminProject);
    assert.equal(seen.owner, 'api_stu', 'the list says whose it is');
    assert.equal(seen.files, 2);
    assert.equal(seen.name, 'admin-seen');

    const one = await http('GET', `/api/admin/projects/${state.adminProject}`, { token: state.adminToken });
    assert.equal(one.json.owner.username, 'api_stu');
    assert.deepEqual(one.json.files.map((f) => f.path), ['a.py', 'b.py']);
    assert.equal(one.json.files[0].content, 'x=1', 'the tree itself, which the student list never sends');
    assert.equal((await http('GET', '/api/admin/projects/999999', { token: state.adminToken })).status, 404);
    assert.equal((await http('DELETE', '/api/admin/projects/999999', { token: state.adminToken })).status, 404);

    // api_other owns a project and has handed a reading invitation to api_stu.
    const own = await http('POST', '/api/projects', {
      token: state.otherToken,
      body: { name: 'to-vanish', folders: [], files: [{ path: 'v.py', language: 'python', content: 'v=1', stdin: '' }] },
    });
    const inv = await http('POST', '/api/shares', {
      token: state.otherToken, body: { project_id: own.json.id, path: 'v.py', to: 'api_stu' },
    });
    assert.equal(inv.status, 201);

    assert.equal((await http('DELETE', `/api/admin/users/${state.adminId}`, { token: state.adminToken })).status, 400,
      'an admin cannot delete the account they are signed in with');
    const gone = await http('DELETE', `/api/admin/users/${state.otherId}`, { token: state.adminToken });
    assert.equal(gone.json.deleted, state.otherId);
    assert.equal((await http('GET', `/api/admin/users/${state.otherId}`, { token: state.adminToken })).status, 404);
    assert.equal(await col('projects').countDocuments({ owner_id: state.otherId }), 0);
    assert.equal(await col('shares').countDocuments({ project_id: own.json.id }), 0);
    assert.equal((await http('GET', '/api/shares/inbox', { token: state.stuToken })).json.items.length, 0,
      'the phantom invitation disappeared with the account that sent it');
    assert.equal((await http('POST', '/api/auth/login', {
      body: { username: 'api_other', password: 'secret123' },
    })).status, 401);
  });

  // The assistant is a proxy for one key, so the contract worth proving is the door
  // and the meter: who may ask, what a refusal costs, and that no question text is
  // kept. The answer parsing lives in `ai.test.js`, against a scripted Google.
  await t.test('the assistant is metered per account and never stores the question', async () => {
    const { config } = await import('../src/config.js');
    assert.equal((await http('GET', '/api/ai/status')).status, 401);

    const status = await http('GET', '/api/ai/status', { token: state.stuToken });
    assert.equal(status.status, 200);
    assert.equal(typeof status.json.enabled, 'boolean');
    assert.equal(status.json.per_hour, config.ai.perHour);
    assert.deepEqual(status.json.kinds, ['explain', 'fix', 'hint', 'question']);
    assert.equal(status.json.left, config.ai.perHour, 'a fresh hour starts with the whole budget');

    // No key on this server is an answer of its own, and it is not paid for.
    const key = config.ai.key;
    config.ai.key = '';
    const off = await http('POST', '/api/ai/answer', { token: state.stuToken, body: { question: 'why?' } });
    assert.equal(off.status, 503);
    assert.match(off.json.error, /GEMINI_API_KEY/);
    assert.equal(await col('ai_calls').countDocuments({ user_id: state.stuId }), 0);
    assert.equal((await http('GET', '/api/ai/models', { token: state.stuToken })).status, 503);
    config.ai.key = key;

    const shape = await http('POST', '/api/ai/answer', { token: state.stuToken, body: { question: 7 } });
    assert.equal(shape.status, 400);
    assert.equal(shape.json.error, 'question must be text');

    // A spent hour is refused before anything is dialed, whoever holds the key.
    const stamp = nowStamp();
    const rows = [];
    for (let i = 0; i < config.ai.perHour; i += 1) {
      rows.push({ _id: await nextId('ai_calls'), user_id: state.stuId, created_at: stamp, ok: true });
    }
    await col('ai_calls').insertMany(rows);
    const spent = await http('POST', '/api/ai/answer', { token: state.stuToken, body: { question: 'and now?' } });
    assert.equal(spent.status, 429);
    assert.match(spent.json.error, new RegExp(`${config.ai.perHour} questions an hour`));
    assert.equal((await http('GET', '/api/ai/status', { token: state.stuToken })).json.left, 0);
    assert.equal(await col('ai_calls').countDocuments({ user_id: state.stuId }), config.ai.perHour,
      'a refused turn does not add to the meter');

    // The meter is per account, so the rows written above belong to one id only -
    // and they are removed again, because another case reads `left` as a fresh hour.
    const mine = await col('ai_calls').countDocuments({ user_id: state.otherId });
    assert.equal(mine, 0, "a spent hour is never somebody else's");
    await col('ai_calls').deleteMany({ user_id: state.stuId });
  });

  // The QCM generator is the same proxy behind a stricter door, so the contract
  // worth proving over HTTP is who may ask and what it costs. The JSON parsing is
  // proven in `ai.test.js`, against a scripted Google.
  await t.test('the QCM generator is admin-only and pays from the same hour', async () => {
    const { config } = await import('../src/config.js');
    assert.equal((await http('POST', '/api/ai/qcm', { body: { text: 'x'.repeat(80) } })).status, 401);
    assert.equal((await http('POST', '/api/ai/qcm', {
      token: state.stuToken, body: { text: 'x'.repeat(80) },
    })).status, 403, 'a student cannot spend the school key writing exams');

    const shape = await http('POST', '/api/ai/qcm', { token: state.adminToken, body: { text: 7 } });
    assert.equal(shape.status, 400);
    assert.equal(shape.json.error, 'text must be a string');

    // No key is an answer of its own, it is not metered, and it arrives before the
    // material is ever read.
    const key = config.ai.key;
    config.ai.key = '';
    const off = await http('POST', '/api/ai/qcm', { token: state.adminToken, body: { text: 'a lesson '.repeat(10) } });
    assert.equal(off.status, 503);
    assert.match(off.json.error, /GEMINI_API_KEY/);
    assert.equal(await col('ai_calls').countDocuments({ user_id: state.adminId }), 0);
    config.ai.key = key;

    // One budget, two routes: a teacher who asked fifteen questions of the assistant
    // has no quiz either, and the refusal is answered before the key is dialed.
    const stamp = nowStamp();
    const rows = [];
    for (let i = 0; i < config.ai.perHour; i += 1) {
      rows.push({ _id: await nextId('ai_calls'), user_id: state.adminId, created_at: stamp, ok: true });
    }
    await col('ai_calls').insertMany(rows);
    const spent = await http('POST', '/api/ai/qcm', { token: state.adminToken, body: { text: 'a lesson '.repeat(10) } });
    assert.equal(spent.status, 429);
    assert.match(spent.json.error, new RegExp(`${config.ai.perHour} questions an hour`));
    assert.equal(await col('ai_calls').countDocuments({ user_id: state.adminId }), config.ai.perHour,
      'a refused quiz generation is free');
    await col('ai_calls').deleteMany({ user_id: state.adminId });

    // The admin page sizes its file box from these two numbers, so they are part of
    // the answer and not of a second request.
    const status = await http('GET', '/api/ai/status', { token: state.adminToken });
    assert.deepEqual(status.json.quiz, {
      max_chars: config.ai.maxRagChars, max_questions: config.ai.maxQuizQuestions,
    });
  });

  // The git routes hold no collection and never dial github in this suite, so what
  // is checked here is the door: who may ask, and what an answer may contain. The
  // requests that would reach github live in `git.test.js`, against a fake one.
  await t.test('the git routes are mounted behind their own credential', async () => {
    const before = await col('projects').countDocuments({ owner_id: state.stuId });
    assert.equal((await http('GET', '/api/git/repos')).status, 401);
    assert.equal((await http('GET', '/api/git/repos', { token: state.stuToken })).status, 400,
      'a CodePad session is not a github token');

    const bad = await http('POST', '/api/git/push', {
      token: state.stuToken,
      headers: { 'x-github-token': 'ghp_notreallyatoken' },
      body: { repo: 'not a repo', files: [{ path: 'a.py', content: 'x' }] },
    });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error, 'give a repository as owner/name');
    assert.ok(!JSON.stringify(bad.json).includes('ghp_notreallyatoken'),
      'an answer must never hand the caller their own credential back');

    // The git surface owns no table, so a refused call cannot have written to one:
    // the caller's rows are untouched and the account holds no copy of the token.
    const { COLLECTIONS } = await import('../src/db.js');
    assert.ok(COLLECTIONS.every((n) => !n.startsWith('git')), COLLECTIONS.join(','));
    assert.equal(await col('projects').countDocuments({ owner_id: state.stuId }), before,
      'a push that was refused locally changed nothing on the account');
    assert.ok(!JSON.stringify(await col('users').findOne({ _id: state.stuId })).includes('ghp_notreallyatoken'),
      'the token is not kept on the account that used it');
  });

  await t.test('an unknown path is the same JSON 404 as before', async () => {
    const r = await http('GET', '/api/nope');
    assert.equal(r.status, 404);
    assert.equal(r.json.error, 'Not found');
  });
});
