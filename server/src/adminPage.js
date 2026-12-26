/// The teacher's page, served by the backend at `GET /admin`.
///
/// Why it is here instead of in the Flutter app: the jury brings a laptop, not an
/// Android build, and `flutter build web` would bake an address into the bundle
/// that dies with the next Wi-Fi. This page is served from the same origin as the
/// API it calls, so it works on `localhost`, on a LAN address and through a tunnel
/// without being rebuilt or configured.
///
/// Two rules the markup keeps to:
/// - the token lives in a variable only, never in localStorage, so a shared
///   library computer does not hand an admin session to the next person;
/// - no user text is ever assigned through `innerHTML`. A student can write a
///   username, a project name and a forum post, and those three land on this page
///   for an administrator to read.
export const adminHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CodePad - administration</title>
<style>
  :root { color-scheme: light; --line: #d9dee7; --ink: #16202e; --dim: #5c6a7d; --accent: #2f6feb; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 "Segoe UI", system-ui, sans-serif; color: var(--ink); background: #f5f7fa; }
  header { background: #fff; border-bottom: 1px solid var(--line); padding: 10px 16px;
           display: flex; gap: 12px; align-items: center; flex-wrap: wrap; }
  h1 { font-size: 16px; margin: 0; letter-spacing: .3px; }
  nav { display: flex; gap: 4px; flex-wrap: wrap; }
  nav button, .btn { border: 1px solid var(--line); background: #fff; padding: 6px 10px; cursor: pointer;
                     border-radius: 6px; font: inherit; color: var(--ink); }
  nav button.on { background: var(--accent); border-color: var(--accent); color: #fff; }
  main { padding: 14px 16px 40px; max-width: 1100px; margin: 0 auto; }
  .cards { display: grid; gap: 8px; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); margin-bottom: 16px; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
  .card b { display: block; font-size: 20px; }
  .card span { color: var(--dim); font-size: 12px; }
  table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid var(--line); }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { font-size: 12px; text-transform: uppercase; letter-spacing: .4px; color: var(--dim); background: #fafbfe; }
  tr.click { cursor: pointer; }
  tr.click:hover td { background: #eef3fb; }
  pre { background: #0f172a; color: #e2e8f0; padding: 10px; overflow: auto; border-radius: 8px;
        font: 12px/1.45 "Cascadia Mono", Consolas, monospace; }
  input, textarea { font: inherit; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; width: 100%; }
  label { display: block; margin: 8px 0 2px; font-size: 12px; color: var(--dim); }
  form { max-width: 720px; background: #fff; border: 1px solid var(--line); border-radius: 8px; padding: 12px; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .err { color: #a4142b; }
  .ok { color: #1a7f37; }
  .dim { color: var(--dim); }
  .pill { border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; font-size: 12px; background: #fff; }
  h2 { font-size: 15px; margin: 18px 0 8px; }
  @media (max-width: 600px) { main { padding: 10px; } th, td { padding: 5px 6px; } }
</style>
</head>
<body>
<header>
  <h1>CodePad / administration</h1>
  <nav id="nav" hidden></nav>
  <span id="who" class="dim"></span>
  <span id="actions" class="row"></span>
</header>
<main id="main"></main>

<script>
var token = '';
var me = null;
var view = 'overview';
var main = document.getElementById('main');

function api(method, path, body) {
  var headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  return fetch(path, {
    method: method,
    headers: headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then(function (res) {
    if (res.status === 204) return {};
    return res.json().catch(function () { return {}; }).then(function (json) {
      if (!res.ok) {
        // An expired token has to send the teacher back to the form, not to a
        // page full of "undefined".
        if (res.status === 401) { signOut(); }
        throw new Error(json && json.error ? json.error : 'HTTP ' + res.status);
      }
      return json;
    });
  });
}

function el(tag, cls, text) {
  var n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = String(text);
  return n;
}

function add(parent) {
  for (var i = 1; i < arguments.length; i++) parent.appendChild(arguments[i]);
  return parent;
}

function table(headers, rows) {
  var t = el('table');
  var head = add(t, document.createElement('tr'));
  headers.forEach(function (h) { add(head, el('th', null, h)); });
  if (rows.length === 0) {
    var cell = add(add(t, el('tr')), el('td', 'dim', 'nothing here yet'));
    cell.colSpan = headers.length;
  }
  rows.forEach(function (r) {
    var tr = add(t, el('tr', r.onClick ? 'click' : null));
    if (r.onClick) tr.addEventListener('click', r.onClick);
    r.cells.forEach(function (c) { add(tr, el('td', c.cls, c.text)); });
  });
  return t;
}

function show(err) {
  var box = el('p', err ? 'err' : 'dim');
  box.textContent = err ? String(err.message || err) : '';
  main.appendChild(box);
}

function card(label, value) {
  return add(el('div', 'card'), el('b', null, value), el('span', null, label));
}

function field(labelText, value, multiline) {
  var wrap = el('div');
  add(wrap, el('label', null, labelText));
  var box = el(multiline ? 'textarea' : 'input');
  box.value = value === undefined || value === null ? '' : String(value);
  if (multiline) box.rows = 8;
  wrap.appendChild(box);
  return { wrap: wrap, box: box };
}

function button(label, fn, kind) {
  var b = el('button', 'btn', label);
  b.addEventListener('click', function () {
    b.disabled = true;
    Promise.resolve().then(fn).catch(show).then(function () { b.disabled = false; });
  });
  if (kind === 'danger') { b.style.color = '#a4142b'; }
  return b;
}

function signOut() {
  token = ''; me = null;
  document.getElementById('nav').hidden = true;
  document.getElementById('who').textContent = '';
  document.getElementById('actions').textContent = '';
  loginForm();
}

function loginForm() {
  main.textContent = '';
  var form = el('form');
  var name = field('username or email', '', false);
  var pass = field('password', '', false);
  pass.box.type = 'password';
  add(form, name.wrap, pass.wrap, el('p', 'dim',
    'Any account can open this page, but every call below is answered with 403 unless that account is an admin.'));
  add(form, button('Sign in', async function () {
    var r = await api('POST', '/api/auth/login', { username: name.box.value.trim(), password: pass.box.value });
    token = r.token; me = r.user;
    if (r.user.role !== 'admin') {
      main.textContent = '';
      add(main, el('p', 'err', 'Signed in as ' + r.user.username + ', which is a student. '
        + 'Add the username to ADMIN_USERNAMES in server/.env and sign in again.'));
      return;
    }
    chrome();
    go('overview');
  }));
  main.appendChild(form);
}

function chrome() {
  var nav = document.getElementById('nav');
  nav.textContent = '';
  nav.hidden = false;
  [['overview', 'Overview'], ['users', 'Accounts'], ['projects', 'Projects'],
   ['docs', 'Documentation'], ['forum', 'Forum']].forEach(function (pair) {
    var b = el('button', null, pair[1]);
    b.dataset.view = pair[0];
    b.addEventListener('click', function () { go(pair[0]); });
    nav.appendChild(b);
  });
  document.getElementById('who').textContent = me.username + ' (admin)';
  var actions = document.getElementById('actions');
  actions.textContent = '';
  actions.appendChild(button('Sign out', function () { signOut(); }));
}

function go(next) {
  view = next;
  Array.prototype.forEach.call(document.getElementById('nav').children, function (b) {
    b.className = b.dataset.view === next ? 'on' : '';
  });
  main.textContent = '';
  var fn = { overview: overview, users: users, projects: projects, docs: docs, forum: forum }[next];
  Promise.resolve().then(fn).catch(show);
}

async function overview() {
  var r = await api('GET', '/api/admin/overview');
  var c = r.counts;
  var cards = add(main, el('div', 'cards'));
  [['accounts', c.users], ['admins', c.admins], ['projects', c.projects], ['files stored', c.files],
   ['runs', c.runs], ['failed runs', c.failed_runs], ['doc pages', c.docs], ['threads', c.threads],
   ['replies', c.replies], ['quiz tries', c.quiz_attempts], ['invitations waiting', c.invitations_waiting],
   ['reader grants', c.readers_active], ['comments', c.comments], ['library leases', c.library_leases],
   ['installs', c.library_installs]].forEach(function (pair) {
    cards.appendChild(card(pair[0], pair[1]));
  });
  var q = r.queue || {};
  add(main, el('p', 'dim', 'Sandbox right now: ' + (q.inflight || 0) + ' running, '
    + (q.queued || 0) + ' waiting, ceiling ' + (q.maxInflight || 0) + '.'));
  add(main, el('h2', null, 'Most used languages'));
  add(main, table(['language', 'runs'], r.languages.map(function (l) {
    return { cells: [{ text: l.language }, { text: l.runs }] };
  })));
  add(main, el('h2', null, 'Last runs'));
  add(main, table(['who', 'language', 'file', 'exit', 'when'], r.recent_runs.map(function (x) {
    return { cells: [{ text: x.author }, { text: x.language }, { text: x.filename },
      { text: x.exit_code, cls: x.exit_code === 0 ? 'ok' : 'err' }, { text: x.created_at }] };
  })));
  add(main, el('h2', null, 'Newest accounts'));
  add(main, table(['username', 'email', 'role', 'created'], r.new_accounts.map(function (u) {
    return { cells: [{ text: u.username }, { text: u.email }, { text: u.role }, { text: u.created_at }] };
  })));
}

async function users() {
  var r = await api('GET', '/api/auth/users');
  add(main, table(['username', 'email', 'role', 'runs', 'quiz tries', 'created'],
    r.items.map(function (u) {
      return {
        cells: [{ text: u.username }, { text: u.email }, { text: u.role },
          { text: u.runs }, { text: u.quizzes }, { text: u.created_at }],
        onClick: function () { userDetail(u.id); },
      };
    })));
  add(main, el('p', 'dim', 'Click a row for what that account owns. The role also comes from '
    + 'ADMIN_USERNAMES at every sign-in, so a name added there is promoted on the next login.'));
}

async function userDetail(id) {
  var r = await api('GET', '/api/admin/users/' + id);
  main.textContent = '';
  add(main, el('h2', null, r.user.username));
  add(main, el('p', 'dim', r.user.email + ' - ' + r.user.role + ' - since ' + r.user.created_at));
  var cards = add(main, el('div', 'cards'));
  [['projects', r.counts.projects], ['files', r.counts.files], ['runs', r.counts.runs],
   ['threads', r.counts.threads], ['replies', r.counts.replies], ['libraries', r.counts.libraries]]
    .forEach(function (pair) { cards.appendChild(card(pair[0], pair[1])); });

  add(main, el('h2', null, 'Projects'));
  add(main, table(['name', 'files', 'updated'], r.projects.map(function (p) {
    return { cells: [{ text: p.name }, { text: p.files }, { text: p.updated_at }] };
  })));
  add(main, el('h2', null, 'Last runs'));
  add(main, table(['language', 'file', 'exit', 'when'], r.recent_runs.map(function (x) {
    return { cells: [{ text: x.language }, { text: x.filename }, { text: x.exit_code }, { text: x.created_at }] };
  })));
  add(main, el('h2', null, 'Invitations handed out'));
  add(main, table(['file', 'status'], r.shared_by_them.map(function (s) {
    return { cells: [{ text: s.path }, { text: s.status }] };
  })));
  add(main, el('h2', null, 'Waiting for their answer'));
  add(main, table(['file', 'from', 'status'], r.shared_with_them.map(function (s) {
    return { cells: [{ text: s.path }, { text: s.from }, { text: s.status }] };
  })));

  var reset = field('new temporary password (6 characters or more)', '', false);
  reset.box.type = 'password';
  var form = el('form');
  add(form, el('h2', null, 'Reset their password'), reset.wrap,
    button('Save', async function () {
      await api('POST', '/api/admin/users/' + id + '/password', { password: reset.box.value });
      reset.box.value = '';
      add(form, el('p', 'ok', 'Done. Tell them in person; the old password cannot be read back here.'));
    }));
  add(form, el('h2', null, 'Delete this account'),
    el('p', 'dim', 'Removes their projects, runs, quiz tries, posts and invitations. Irversible.'),
    button('Delete account', async function () {
      if (!window.confirm('Delete account ' + r.user.username + ' and everything it owns?')) return;
      await api('DELETE', '/api/admin/users/' + id);
      add(form, el('p', 'ok', 'Deleted.'));
    }, 'danger'));
  main.appendChild(form);
  add(main, button('Back to the list', function () { go('users'); }));
}

async function projects() {
  var r = await api('GET', '/api/admin/projects');
  add(main, table(['name', 'owner', 'files', 'updated'], r.items.map(function (p) {
    return {
      cells: [{ text: p.name }, { text: p.owner }, { text: p.files }, { text: p.updated_at }],
      onClick: function () { projectDetail(p.id); },
    };
  })));
  add(main, el('p', 'dim', 'Click a row to read the tree. Reading is all an admin needs: a student '
    + 'whose work vanished is usually asking about a save that never reached the server.'));
}

async function projectDetail(id) {
  var r = await api('GET', '/api/admin/projects/' + id);
  main.textContent = '';
  add(main, el('h2', null, r.name));
  add(main, el('p', 'dim', 'owner ' + r.owner.username + ' - updated ' + r.updated_at));
  r.files.forEach(function (f) {
    add(main, el('h2', null, f.path + '  (' + f.language + ')'));
    main.appendChild(el('pre', null, f.content));
  });
  add(main, el('h2', null, 'Readers'));
  add(main, table(['file', 'username', 'status'], r.readers.map(function (s) {
    return { cells: [{ text: s.path }, { text: s.username }, { text: s.status }] };
  })));
  add(main, el('h2', null, 'Comments'));
  add(main, table(['file', 'line', 'who', 'text', 'resolved'], r.comments.map(function (c) {
    return { cells: [{ text: c.path }, { text: c.line }, { text: c.author },
      { text: c.body }, { text: c.resolved ? 'yes' : 'no' }] };
  })));
  var actions = el('div', 'row');
  actions.appendChild(button('Delete this project', async function () {
    if (!window.confirm('Delete the project ' + r.name + '?')) return;
    await api('DELETE', '/api/admin/projects/' + id);
    add(actions, el('span', 'ok', 'Deleted.'));
  }, 'danger'));
  actions.appendChild(button('Back to the list', function () { go('projects'); }));
  main.appendChild(actions);
}

async function docs() {
  var list = await api('GET', '/api/docs');
  add(main, table(['slug', 'language', 'title'], list.items.map(function (d) {
    return {
      cells: [{ text: d.slug }, { text: d.language }, { text: d.title }],
      onClick: function () { docDetail(d.slug); },
    };
  })));
  var form = el('form');
  var slug = field('slug (used in the url)', '');
  var lang = field('language', 'python');
  var title = field('title', '');
  var body = field('body (markdown)', '', true);
  add(form, el('h2', null, 'Add a page'), slug.wrap, lang.wrap, title.wrap, body.wrap,
    button('Create', async function () {
      await api('POST', '/api/docs', {
        slug: slug.box.value.trim(), language: lang.box.value.trim(),
        title: title.box.value.trim(), body: body.box.value,
      });
      add(form, el('p', 'ok', 'Created.'));
      go('docs');
    }));
  main.appendChild(form);
  main.appendChild(quizMaker());
}

/// The QCM generator. A file is read here in the browser (FileReader), sent as
/// text to this same server, and comes back as the JSON the editor above already
/// understands - so there is no upload route and nothing stored until the teacher
/// presses "Create the page" after having read the questions.
function quizMaker() {
  var wrap = el('form');
  add(wrap, el('h2', null, 'Generate a QCM from a file or a page'));
  var source = field('material: the text of a lesson (or pick a file below)', '', true);
  source.box.rows = 8;
  var pick = el('input');
  pick.type = 'file';
  pick.accept = '.txt,.md,.markdown,.html,.htm,.json,.csv,.rst';
  var slug = field('slug for the new page', '');
  var lang = field('language', 'python');
  var title = field('title', '');
  var ask = field('how many questions (max 10)', '6');
  var status = el('p', 'dim', 'A text file is read on this computer and sent as text; a pdf or a word '
    + 'document has to be copied into the box above. Nothing is saved until the last button.');
  var out = el('div');

  pick.addEventListener('change', function () {
    var f = pick.files && pick.files[0];
    if (!f) return;
    if (f.size > 400000) {
      status.className = 'err';
      status.textContent = f.name + ' is ' + f.size + ' bytes, which is more than the assistant can read.';
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      source.box.value = String(reader.result || '');
      status.className = 'dim';
      status.textContent = f.name + ': ' + source.box.value.length + ' characters read on this page.';
      if (!title.box.value) title.box.value = f.name.replace(/\.[a-z0-9]+$/i, '');
    };
    reader.onerror = function () {
      status.className = 'err';
      status.textContent = 'the browser could not read that file.';
    };
    reader.readAsText(f);
  });

  var made = null;
  function showQuestions() {
    out.textContent = '';
    if (!made) return;
    add(out, el('h2', null, made.quizzes.length + ' questions'
      + (made.dropped ? ' (' + made.dropped + ' came back unusable and were left out)' : '')));
    made.quizzes.forEach(function (q, i) {
      var card = el('div', 'card');
      card.appendChild(el('p', null, (i + 1) + '. ' + q.question));
      q.options.forEach(function (o, j) {
        card.appendChild(el('p', j === q.answer_index ? 'ok' : 'dim',
          (j === q.answer_index ? '\u2713 ' : '\u2022 ') + o));
      });
      out.appendChild(card);
    });
    add(out, el('h2', null, 'Or correct them before saving'));
    var raw = field('questions (JSON)', JSON.stringify(made.quizzes, null, 2), true);
    raw.box.rows = 16;
    out.appendChild(raw.wrap);
    out._box = raw.box;
  }

  var actions = el('div', 'row');
  actions.appendChild(button('Generate', async function () {
    status.className = 'dim';
    status.textContent = 'Asking the assistant...';
    var r = await api('POST', '/api/ai/qcm', {
      text: source.box.value,
      title: title.box.value.trim(),
      language: lang.box.value.trim(),
      count: Number(ask.box.value) || undefined,
    });
    made = r;
    status.textContent = r.left + ' assistant questions are left on this account this hour.'
      + (r.truncated ? ' This answer was cut short: generate again with fewer questions.' : '');
    showQuestions();
  }));
  actions.appendChild(button('Create the page with these questions', async function () {
    if (!made) throw new Error('generate the questions first');
    var quizzes;
    try { quizzes = out._box ? JSON.parse(out._box.value) : made.quizzes; }
    catch (e) { throw new Error('the questions box is not valid JSON: ' + e.message); }
    var newSlug = slug.box.value.trim();
    await api('POST', '/api/docs', {
      slug: newSlug, language: lang.box.value.trim(),
      title: title.box.value.trim(), body: source.box.value,
    });
    try {
      await api('PUT', '/api/docs/' + encodeURIComponent(newSlug), { quizzes: quizzes });
    } catch (e) {
      status.className = 'err';
      status.textContent = 'The page exists, but its questions were refused: ' + e.message
        + ' - open it from the list above and fix the box there.';
      return;
    }
    status.className = 'ok';
    status.textContent = 'Created ' + newSlug + ' with ' + quizzes.length + ' questions.';
  }));
  add(wrap, source.wrap, pick, status, slug.wrap, lang.wrap, title.wrap, ask.wrap, actions, out);
  return wrap;
}

async function docDetail(slug) {
  var r = await api('GET', '/api/docs/' + encodeURIComponent(slug) + '/full');
  main.textContent = '';
  var title = field('title', r.title);
  var lang = field('language', r.language);
  var body = field('body', r.body, true);
  var quiz = field('questions (one JSON list: [{"question":"...","options":["a","b"],"answer_index":0}])',
    JSON.stringify(r.quizzes, null, 2), true);
  quiz.box.rows = 14;
  var form = el('form');
  add(form, el('h2', null, r.slug), title.wrap, lang.wrap, body.wrap, quiz.wrap);
  var note = el('p', 'dim', 'The answers are visible here because this is the only page allowed to see them; '
    + 'the students get the same questions without them.');
  form.appendChild(note);
  var ask = field('how many questions to generate (max 10)', '6');
  form.appendChild(ask.wrap);
  var actions = el('div', 'row');
  actions.appendChild(button('Generate questions from this page', async function () {
    note.className = 'dim';
    note.textContent = 'Asking the assistant...';
    var r = await api('POST', '/api/ai/qcm', {
      text: body.box.value,
      title: title.box.value.trim(),
      language: lang.box.value.trim(),
      count: Number(ask.box.value) || undefined,
    });
    quiz.box.value = JSON.stringify(r.quizzes, null, 2);
    note.className = 'ok';
    note.textContent = r.quizzes.length + ' questions written into the box above'
      + (r.dropped ? ' (' + r.dropped + ' came back unusable and were left out)' : '')
      + '. Read them, correct what is wrong, then press Save - nothing is stored yet.';
  }));
  actions.appendChild(button('Save', async function () {
    var quizzes;
    try { quizzes = JSON.parse(quiz.box.value); }
    catch (e) { throw new Error('the questions box is not valid JSON: ' + e.message); }
    await api('PUT', '/api/docs/' + encodeURIComponent(slug), {
      title: title.box.value.trim(), language: lang.box.value.trim(),
      body: body.box.value, quizzes: quizzes,
    });
    note.className = 'ok';
    note.textContent = 'Saved.';
  }));
  actions.appendChild(button('Delete the page', async function () {
    if (!window.confirm('Delete the doc ' + slug + ' and every quiz try on it?')) return;
    await api('DELETE', '/api/docs/' + encodeURIComponent(slug));
    go('docs');
  }, 'danger'));
  actions.appendChild(button('Back', function () { go('docs'); }));
  form.appendChild(actions);
  main.appendChild(form);
}

async function forum() {
  var r = await api('GET', '/api/forum/threads?limit=100');
  add(main, table(['title', 'author', 'tags', 'replies', 'score', 'created'],
    r.items.map(function (t) {
      return {
        cells: [{ text: t.title }, { text: t.author }, { text: t.tags },
          { text: t.reply_count }, { text: t.score }, { text: t.created_at }],
        onClick: function () { threadDetail(t.id, t.title, t.body, t.tags); },
      };
    })));
  add(main, el('p', 'dim', 'Deleting a thread takes its replies and votes with it.'));
}

async function threadDetail(id, titleText, bodyText, tagsText) {
  main.textContent = '';
  var title = field('title', titleText);
  var body = field('body', bodyText, true);
  var tags = field('tags', tagsText);
  var full = await api('GET', '/api/forum/threads/' + id);
  var form = el('form');
  add(form, el('h2', null, 'Thread ' + id), title.wrap, body.wrap, tags.wrap,
    button('Save', async function () {
      await api('PATCH', '/api/forum/threads/' + id, {
        title: title.box.value.trim(), body: body.box.value, tags: tags.box.value.trim(),
      });
      add(form, el('p', 'ok', 'Saved.'));
    }));
  main.appendChild(form);
  add(main, el('h2', null, 'Replies'));
  var t = table(['who', 'when', 'body', ''], []);
  full.replies.forEach(function (r) {
    var tr = add(t, el('tr'));
    add(tr, el('td', null, r.author), el('td', null, r.created_at), el('td', null, r.body));
    var cell = add(tr, el('td'));
    cell.appendChild(button('remove', async function () {
      await api('DELETE', '/api/forum/replies/' + r.id);
      tr.parentNode.removeChild(tr);
    }, 'danger'));
  });
  main.appendChild(t);
  var actions = el('div', 'row');
  actions.appendChild(button('Delete the thread', async function () {
    if (!window.confirm('Delete thread ' + id + '?')) return;
    await api('DELETE', '/api/forum/threads/' + id);
    go('forum');
  }, 'danger'));
  actions.appendChild(button('Back', function () { go('forum'); }));
  main.appendChild(actions);
}

(async function boot() {
  try {
    var health = await api('GET', '/health');
    if (health.status !== 'ok') throw new Error('the api did not answer');
  } catch (e) {
    add(main, el('p', 'err', 'The backend is not reachable from this address: ' + e.message));
    return;
  }
  loginForm();
})();
</script>
</body>
</html>
`;
