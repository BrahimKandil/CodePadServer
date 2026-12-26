/// The teacher's page, served by the backend at `GET /admin`.
///
/// Same origin as the API it calls, so it works on localhost, LAN, and Vercel
/// without rebuilding or configuring a separate frontend.
///
/// Security rules kept strictly:
/// - the JWT token lives in a JS variable only (never localStorage);
/// - user/student text is ALWAYS assigned via `textContent`, never `innerHTML`.
export const adminHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>CodePad - Administration</title>
<style>
  :root {
    color-scheme: light;
    --bg: #f4f6fb;
    --surface: #ffffff;
    --surface-2: #f8fafc;
    --line: #e2e8f0;
    --ink: #0f172a;
    --dim: #64748b;
    --accent: #2563eb;
    --accent-hover: #1d4ed8;
    --accent-soft: #eff6ff;
    --ok: #15803d;
    --ok-soft: #f0fdf4;
    --danger: #be123c;
    --danger-soft: #fff1f2;
    --warn: #b45309;
    --warn-soft: #fffbeb;
    --radius: 12px;
    --shadow: 0 1px 3px rgba(15, 23, 42, .06), 0 1px 2px rgba(15, 23, 42, .04);
    --shadow-lg: 0 20px 50px rgba(15, 23, 42, .18);
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font: 14px/1.55 "Segoe UI", system-ui, -apple-system, sans-serif;
    color: var(--ink);
    background: var(--bg);
    -webkit-font-smoothing: antialiased;
  }
  header {
    position: sticky;
    top: 0;
    z-index: 20;
    background: rgba(255, 255, 255, .94);
    backdrop-filter: blur(8px);
    border-bottom: 1px solid var(--line);
    padding: 12px 20px;
    display: flex;
    gap: 14px;
    align-items: center;
    flex-wrap: wrap;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: 9px;
    margin-right: 6px;
  }
  .brand-mark {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    background: linear-gradient(135deg, #2563eb, #4f46e5);
    color: #fff;
    display: grid;
    place-items: center;
    font: 700 13px/1 Consolas, monospace;
    box-shadow: 0 2px 6px rgba(37, 99, 235, .3);
  }
  h1 { font-size: 16px; font-weight: 700; margin: 0; letter-spacing: -.2px; }
  h2 { font-size: 16px; font-weight: 700; margin: 20px 0 10px; letter-spacing: -.2px; }
  h3 { font-size: 14px; font-weight: 700; margin: 0 0 8px; }
  nav { display: flex; gap: 4px; flex-wrap: wrap; flex: 1; }
  nav button {
    border: 1px solid transparent;
    background: transparent;
    padding: 7px 12px;
    cursor: pointer;
    border-radius: 8px;
    font: 600 13px/1.2 inherit;
    color: var(--dim);
    transition: background .15s, color .15s;
  }
  nav button:hover { background: var(--surface-2); color: var(--ink); }
  nav button.on { background: var(--accent); color: #fff; box-shadow: 0 2px 6px rgba(37, 99, 235, .25); }
  .header-right { display: flex; gap: 10px; align-items: center; margin-left: auto; }
  main { padding: 20px 20px 56px; max-width: 1180px; margin: 0 auto; }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    border: 1px solid var(--line);
    background: var(--surface);
    padding: 7px 13px;
    cursor: pointer;
    border-radius: 8px;
    font: 600 13px/1.2 inherit;
    color: var(--ink);
    transition: background .15s, border-color .15s, transform .05s;
    white-space: nowrap;
  }
  .btn:hover:not(:disabled) { background: var(--surface-2); border-color: #cbd5e1; }
  .btn:active:not(:disabled) { transform: translateY(1px); }
  .btn:disabled { opacity: .55; cursor: not-allowed; }
  .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .btn.primary:hover:not(:disabled) { background: var(--accent-hover); border-color: var(--accent-hover); }
  .btn.danger { color: var(--danger); border-color: #fecdd3; background: var(--danger-soft); }
  .btn.danger:hover:not(:disabled) { background: #ffe4e6; border-color: #fda4af; }
  .btn.ghost { border-color: transparent; background: transparent; color: var(--dim); }
  .btn.ghost:hover:not(:disabled) { background: var(--surface-2); color: var(--ink); }
  .btn.sm { padding: 5px 9px; font-size: 12px; border-radius: 7px; }

  .toolbar {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
    margin-bottom: 14px;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 12px;
    box-shadow: var(--shadow);
  }
  .toolbar .grow { flex: 1; min-width: 190px; }

  .cards {
    display: grid;
    gap: 10px;
    grid-template-columns: repeat(auto-fill, minmax(145px, 1fr));
    margin-bottom: 16px;
  }
  .card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 12px 14px;
    box-shadow: var(--shadow);
  }
  .card b { display: block; font-size: 22px; font-weight: 700; letter-spacing: -.4px; }
  .card span { color: var(--dim); font-size: 12px; }

  .table-wrap {
    width: 100%;
    overflow-x: auto;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    box-shadow: var(--shadow);
  }
  table { width: 100%; border-collapse: collapse; min-width: 520px; }
  th, td {
    text-align: left;
    padding: 10px 12px;
    border-bottom: 1px solid var(--line);
    vertical-align: middle;
  }
  tbody tr:last-child td { border-bottom: 0; }
  th {
    font-size: 11px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: .5px;
    color: var(--dim);
    background: var(--surface-2);
  }
  tbody tr.click { cursor: pointer; transition: background .12s; }
  tbody tr.click:hover td { background: var(--accent-soft); }

  .course-grid {
    display: grid;
    gap: 12px;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  }
  .course-card {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 15px;
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
    gap: 10px;
    transition: border-color .15s, box-shadow .15s;
  }
  .course-card:hover { border-color: #bfdbfe; box-shadow: 0 6px 20px rgba(37, 99, 235, .08); }
  .course-title { font-size: 15px; font-weight: 700; color: var(--ink); line-height: 1.3; }
  .course-meta { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .course-actions { display: flex; gap: 6px; flex-wrap: wrap; margin-top: auto; padding-top: 6px; border-top: 1px solid var(--line); }

  .badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border-radius: 999px;
    padding: 2px 9px;
    font-size: 11px;
    font-weight: 700;
    background: var(--surface-2);
    border: 1px solid var(--line);
    color: var(--dim);
  }
  .badge.blue { background: var(--accent-soft); border-color: #bfdbfe; color: var(--accent); }
  .badge.green { background: var(--ok-soft); border-color: #bbf7d0; color: var(--ok); }
  .badge.red { background: var(--danger-soft); border-color: #fecdd3; color: var(--danger); }
  .badge.amber { background: var(--warn-soft); border-color: #fde68a; color: var(--warn); }

  .panel {
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 16px;
    box-shadow: var(--shadow);
    margin-bottom: 14px;
  }
  .login-wrap {
    max-width: 420px;
    margin: 56px auto;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 16px;
    padding: 28px;
    box-shadow: var(--shadow-lg);
  }
  .login-wrap h2 { margin-top: 12px; font-size: 20px; }

  input, textarea, select {
    font: inherit;
    padding: 9px 11px;
    border: 1px solid var(--line);
    border-radius: 8px;
    width: 100%;
    background: #fff;
    color: var(--ink);
    transition: border-color .15s, box-shadow .15s;
  }
  input:focus, textarea:focus, select:focus {
    outline: none;
    border-color: var(--accent);
    box-shadow: 0 0 0 3px rgba(37, 99, 235, .12);
  }
  textarea { resize: vertical; min-height: 110px; line-height: 1.5; }
  label { display: block; margin: 12px 0 4px; font-size: 12px; font-weight: 600; color: #334155; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .between { justify-content: space-between; }
  .grid-2 { display: grid; gap: 12px; grid-template-columns: 1fr 1fr; }
  .err { color: var(--danger); }
  .ok { color: var(--ok); }
  .dim { color: var(--dim); font-size: 13px; }
  .muted { color: var(--dim); font-size: 12px; }
  pre {
    background: #0f172a;
    color: #e2e8f0;
    padding: 12px 14px;
    overflow: auto;
    border-radius: 10px;
    font: 12px/1.5 "Cascadia Mono", Consolas, monospace;
    margin: 0;
  }
  .drop-bar {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
    padding: 10px 12px;
    background: var(--surface-2);
    border: 1px dashed #cbd5e1;
    border-radius: 10px;
    margin-top: 8px;
  }
  .drop-bar input[type="file"] { width: auto; max-width: 100%; border: 0; padding: 0; background: transparent; }

  .quiz-card {
    background: var(--surface-2);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 12px;
    margin-bottom: 10px;
  }
  .quiz-opt {
    display: flex;
    gap: 8px;
    align-items: center;
    margin-top: 6px;
  }
  .quiz-opt input[type="radio"] { width: 17px; height: 17px; flex: 0 0 auto; cursor: pointer; accent-color: var(--ok); }
  .quiz-opt input[type="text"] { flex: 1; padding: 7px 10px; }

  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 50;
    background: rgba(15, 23, 42, .45);
    backdrop-filter: blur(3px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  .modal {
    width: 100%;
    max-width: 780px;
    max-height: 90vh;
    background: var(--surface);
    border-radius: 16px;
    box-shadow: var(--shadow-lg);
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .modal.sm { max-width: 440px; }
  .modal-head {
    padding: 15px 18px;
    border-bottom: 1px solid var(--line);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .modal-head h2 { margin: 0; font-size: 17px; }
  .modal-body { padding: 16px 18px; overflow-y: auto; flex: 1; }
  .modal-foot {
    padding: 12px 18px;
    border-top: 1px solid var(--line);
    background: var(--surface-2);
    display: flex;
    gap: 8px;
    justify-content: flex-end;
    flex-wrap: wrap;
  }

  .toast-wrap {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 80;
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: 360px;
  }
  .toast {
    padding: 10px 14px;
    border-radius: 10px;
    font-weight: 600;
    font-size: 13px;
    background: #0f172a;
    color: #fff;
    box-shadow: var(--shadow-lg);
  }
  .toast.ok { background: var(--ok); }
  .toast.err { background: var(--danger); }

  .loading { padding: 28px; text-align: center; color: var(--dim); }
  .empty {
    padding: 28px;
    text-align: center;
    color: var(--dim);
    background: var(--surface);
    border: 1px dashed var(--line);
    border-radius: var(--radius);
  }
  .provider-row { display: flex; gap: 8px; flex-wrap: wrap; margin: 10px 0 6px; }

  @media (max-width: 680px) {
    header { padding: 10px 12px; }
    main { padding: 12px 12px 48px; }
    .grid-2 { grid-template-columns: 1fr; }
    .modal-backdrop { padding: 8px; }
    .modal { max-height: 94vh; border-radius: 14px; }
    .course-grid { grid-template-columns: 1fr; }
    .login-wrap { margin: 24px 12px; padding: 20px; }
  }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span class="brand-mark">&lt;/&gt;</span>
    <h1>CodePad Admin</h1>
  </div>
  <nav id="nav" hidden></nav>
  <div class="header-right">
    <span id="who" class="muted"></span>
    <span id="actions" class="row"></span>
  </div>
</header>
<main id="main"></main>
<div id="toasts" class="toast-wrap"></div>

<script>
var token = '';
var me = null;
var view = 'overview';
var main = document.getElementById('main');
var toastWrap = document.getElementById('toasts');

var LANGUAGES = [
  { value: 'python', label: 'Python' },
  { value: 'javascript', label: 'JavaScript' },
  { value: 'java', label: 'Java' },
  { value: 'c', label: 'C' },
  { value: 'cpp', label: 'C++' },
  { value: 'html', label: 'HTML' },
  { value: 'css', label: 'CSS' },
  { value: 'sql', label: 'SQL' },
  { value: 'dart', label: 'Dart' },
  { value: 'ruby', label: 'Ruby' },
  { value: 'php', label: 'PHP' },
  { value: 'go', label: 'Go' },
  { value: 'rust', label: 'Rust' },
  { value: 'other', label: 'Other...' }
];

function toast(msg, kind) {
  var t = el('div', 'toast' + (kind ? ' ' + kind : ''), String(msg || ''));
  toastWrap.appendChild(t);
  setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3800);
}

function show(err) {
  var msg = err ? String(err.message || err) : 'Unexpected error';
  toast(msg, 'err');
}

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
        if (res.status === 401) { signOut(); }
        throw new Error(json && json.error ? json.error : 'Request failed (HTTP ' + res.status + ')');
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
  for (var i = 1; i < arguments.length; i++) {
    if (arguments[i]) parent.appendChild(arguments[i]);
  }
  return parent;
}

function safeRun(fn) {
  return Promise.resolve().then(fn).catch(show);
}

function table(headers, rows) {
  var wrap = el('div', 'table-wrap');
  var t = el('table');
  var thead = el('thead');
  var headRow = el('tr');
  headers.forEach(function (h) { headRow.appendChild(el('th', null, h)); });
  thead.appendChild(headRow);
  t.appendChild(thead);

  var tbody = el('tbody');
  if (!rows || rows.length === 0) {
    var emptyTr = el('tr');
    var emptyTd = el('td', 'dim', 'Nothing here yet.');
    emptyTd.colSpan = headers.length;
    emptyTr.appendChild(emptyTd);
    tbody.appendChild(emptyTr);
  } else {
    rows.forEach(function (r) {
      var tr = el('tr', r.onClick ? 'click' : null);
      if (r.onClick) {
        tr.addEventListener('click', function () { safeRun(r.onClick); });
      }
      r.cells.forEach(function (c) {
        if (c && c.node) {
          var td = el('td', c.cls || null);
          td.appendChild(c.node);
          tr.appendChild(td);
        } else {
          tr.appendChild(el('td', c.cls || null, c.text));
        }
      });
      tbody.appendChild(tr);
    });
  }
  t.appendChild(tbody);
  wrap.appendChild(t);
  return wrap;
}

function card(label, value) {
  return add(el('div', 'card'), el('b', null, value), el('span', null, label));
}

function field(labelText, value, multiline, placeholder) {
  var wrap = el('div');
  if (labelText) add(wrap, el('label', null, labelText));
  var box = el(multiline ? 'textarea' : 'input');
  box.value = value === undefined || value === null ? '' : String(value);
  if (placeholder) box.placeholder = placeholder;
  if (multiline) box.rows = 8;
  wrap.appendChild(box);
  return { wrap: wrap, box: box };
}

function languagePicker(initial) {
  var norm = String(initial || 'python').trim().toLowerCase();
  var wrap = el('div');
  add(wrap, el('label', null, 'Language / Subject'));
  var sel = el('select');
  var known = false;
  LANGUAGES.forEach(function (item) {
    var opt = el('option', null, item.label);
    opt.value = item.value;
    if (item.value === norm) { opt.selected = true; known = true; }
    sel.appendChild(opt);
  });
  var custom = el('input');
  custom.placeholder = 'Enter language name (e.g. Kotlin, Swift)';
  custom.style.marginTop = '6px';
  if (!known && norm) {
    sel.value = 'other';
    custom.value = initial;
    custom.hidden = false;
  } else {
    custom.hidden = true;
  }
  sel.addEventListener('change', function () {
    custom.hidden = sel.value !== 'other';
    if (!custom.hidden) custom.focus();
  });
  add(wrap, sel, custom);
  return {
    wrap: wrap,
    value: function () {
      return (sel.value === 'other' ? custom.value : sel.value).trim().toLowerCase();
    },
    set: function (v) {
      var lv = String(v || 'python').trim().toLowerCase();
      var found = LANGUAGES.some(function (item) { return item.value === lv && item.value !== 'other'; });
      if (found) {
        sel.value = lv;
        custom.hidden = true;
      } else {
        sel.value = 'other';
        custom.value = v || '';
        custom.hidden = false;
      }
    }
  };
}

function button(label, fn, cls) {
  var b = el('button', 'btn' + (cls ? ' ' + cls : ''), label);
  b.type = 'button';
  b.addEventListener('click', function (ev) {
    ev.stopPropagation();
    b.disabled = true;
    Promise.resolve().then(fn).catch(show).then(function () { b.disabled = false; });
  });
  return b;
}

function openModal(titleText, opts) {
  opts = opts || {};
  var backdrop = el('div', 'modal-backdrop');
  var modal = el('div', 'modal' + (opts.small ? ' sm' : ''));
  var head = el('div', 'modal-head');
  head.appendChild(el('h2', null, titleText));
  var closeBtn = el('button', 'btn ghost sm', 'Close');
  closeBtn.type = 'button';
  var body = el('div', 'modal-body');
  var foot = el('div', 'modal-foot');
  add(head, closeBtn);
  add(modal, head, body, foot);
  backdrop.appendChild(modal);

  function close() {
    document.removeEventListener('keydown', onKey);
    if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    if (opts.onClose) opts.onClose();
  }
  function onKey(e) { if (e.key === 'Escape') close(); }
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  return { backdrop: backdrop, body: body, foot: foot, close: close };
}

function confirmModal(titleText, message, okLabel, okCls) {
  return new Promise(function (resolve) {
    var settled = false;
    function finish(val) {
      if (settled) return;
      settled = true;
      m.close();
      resolve(val);
    }
    var m = openModal(titleText, {
      small: true,
      onClose: function () { if (!settled) { settled = true; resolve(false); } }
    });
    m.body.appendChild(el('p', null, message));
    m.foot.appendChild(button('Cancel', function () { finish(false); }));
    m.foot.appendChild(button(okLabel || 'Confirm', function () { finish(true); }, okCls || 'primary'));
  });
}

function signOut() {
  token = '';
  me = null;
  document.getElementById('nav').hidden = true;
  document.getElementById('who').textContent = '';
  document.getElementById('actions').textContent = '';
  loginForm();
}

function loginForm() {
  main.textContent = '';
  var box = el('div', 'login-wrap');
  box.appendChild(el('span', 'brand-mark', '</>'));
  box.appendChild(el('h2', null, 'Sign in to CodePad Admin'));
  box.appendChild(el('p', 'dim', 'Manage accounts, student projects, courses, quizzes, and forum discussions.'));
  var name = field('Username or email', '', false, 'admin');
  var pass = field('Password', '', false, 'Your password');
  pass.box.type = 'password';
  var errBox = el('p', 'err');
  errBox.hidden = true;

  async function submit() {
    errBox.hidden = true;
    try {
      var r = await api('POST', '/api/auth/login', {
        username: name.box.value.trim(),
        password: pass.box.value,
      });
      token = r.token;
      me = r.user;
      if (r.user.role !== 'admin') {
        errBox.textContent = 'Signed in as ' + r.user.username + ', which is a student account. Admin access is required.';
        errBox.hidden = false;
        return;
      }
      chrome();
      go('overview');
    } catch (e) {
      errBox.textContent = String(e.message || e);
      errBox.hidden = false;
    }
  }

  pass.box.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
  var submitBtn = button('Sign in', submit, 'primary');
  submitBtn.style.width = '100%';
  submitBtn.style.marginTop = '14px';
  submitBtn.style.padding = '10px 14px';
  add(box, name.wrap, pass.wrap, errBox, submitBtn);
  main.appendChild(box);
}

function chrome() {
  var nav = document.getElementById('nav');
  nav.textContent = '';
  nav.hidden = false;
  [
    ['overview', 'Overview'],
    ['users', 'Accounts'],
    ['projects', 'Projects'],
    ['docs', 'Courses & Quizzes'],
    ['forum', 'Forum'],
  ].forEach(function (pair) {
    var b = el('button', null, pair[1]);
    b.type = 'button';
    b.dataset.view = pair[0];
    b.addEventListener('click', function () { go(pair[0]); });
    nav.appendChild(b);
  });
  document.getElementById('who').textContent = me.username + ' (admin)';
  var actions = document.getElementById('actions');
  actions.textContent = '';
  actions.appendChild(button('Sign out', function () { signOut(); }, 'sm'));
}

function go(next) {
  view = next;
  Array.prototype.forEach.call(document.getElementById('nav').children, function (b) {
    b.className = b.dataset.view === next ? 'on' : '';
  });
  main.textContent = '';
  main.appendChild(el('div', 'loading', 'Loading...'));
  var fn = { overview: overview, users: users, projects: projects, docs: docs, forum: forum }[next];
  Promise.resolve().then(fn).catch(function (err) {
    main.textContent = '';
    add(main, el('div', 'panel', null));
    main.lastChild.appendChild(el('p', 'err', String(err.message || err)));
    show(err);
  });
}

async function overview() {
  var r = await api('GET', '/api/admin/overview');
  main.textContent = '';
  var c = r.counts;
  var cards = el('div', 'cards');
  [
    ['Accounts', c.users], ['Admins', c.admins], ['Projects', c.projects], ['Files stored', c.files],
    ['Runs', c.runs], ['Failed runs', c.failed_runs], ['Courses', c.docs], ['Threads', c.threads],
    ['Replies', c.replies], ['Quiz tries', c.quiz_attempts], ['Invitations waiting', c.invitations_waiting],
    ['Reader grants', c.readers_active], ['Comments', c.comments], ['Library leases', c.library_leases],
    ['Installs', c.library_installs],
  ].forEach(function (pair) { cards.appendChild(card(pair[0], pair[1])); });
  main.appendChild(cards);

  var q = r.queue || {};
  var statusPanel = el('div', 'panel');
  add(statusPanel, el('h3', null, 'Execution Sandbox Status'),
    el('p', 'dim', 'Queue right now: ' + (q.inflight || 0) + ' running, '
      + (q.queued || 0) + ' waiting (limit ' + (q.maxInflight || 0) + ' simultaneous).'));
  if (Array.isArray(q.providers) && q.providers.length > 0) {
    var prow = el('div', 'provider-row');
    q.providers.forEach(function (p) {
      var cls = p.healthy ? 'badge green' : 'badge amber';
      var label = p.name + ': ' + (p.healthy ? 'ready' : 'cooling down')
        + ' (' + (p.ok || 0) + ' ok / ' + (p.fail || 0) + ' fail)';
      prow.appendChild(el('span', cls, label));
    });
    statusPanel.appendChild(prow);
  }
  main.appendChild(statusPanel);

  add(main, el('h2', null, 'Most used languages'));
  main.appendChild(table(['Language', 'Runs'], r.languages.map(function (l) {
    return { cells: [{ text: l.language }, { text: l.runs }] };
  })));
  add(main, el('h2', null, 'Last runs'));
  main.appendChild(table(['Who', 'Language', 'File', 'Exit', 'When'], r.recent_runs.map(function (x) {
    return { cells: [
      { text: x.author },
      { text: x.language },
      { text: x.filename },
      { node: el('span', 'badge ' + (x.exit_code === 0 ? 'green' : 'red'), String(x.exit_code)) },
      { text: x.created_at },
    ] };
  })));
  add(main, el('h2', null, 'Newest accounts'));
  main.appendChild(table(['Username', 'Email', 'Role', 'Created'], r.new_accounts.map(function (u) {
    return { cells: [
      { text: u.username },
      { text: u.email },
      { node: el('span', 'badge ' + (u.role === 'admin' ? 'blue' : ''), u.role) },
      { text: u.created_at },
    ] };
  })));
}

async function users() {
  var r = await api('GET', '/api/auth/users');
  main.textContent = '';
  var bar = el('div', 'toolbar');
  var search = el('input', 'grow');
  search.placeholder = 'Search by username or email...';
  bar.appendChild(search);
  main.appendChild(bar);
  var listWrap = el('div');
  main.appendChild(listWrap);

  function render() {
    var q = search.value.trim().toLowerCase();
    var items = r.items.filter(function (u) {
      return !q || String(u.username || '').toLowerCase().indexOf(q) >= 0
        || String(u.email || '').toLowerCase().indexOf(q) >= 0;
    });
    listWrap.textContent = '';
    listWrap.appendChild(table(['Username', 'Email', 'Role', 'Runs', 'Quiz tries', 'Created'],
      items.map(function (u) {
        return {
          cells: [
            { text: u.username },
            { text: u.email },
            { node: el('span', 'badge ' + (u.role === 'admin' ? 'blue' : ''), u.role) },
            { text: u.runs },
            { text: u.quizzes },
            { text: u.created_at },
          ],
          onClick: function () { return userDetail(u.id); },
        };
      })));
  }
  search.addEventListener('input', render);
  render();
  add(main, el('p', 'dim', 'Click any account to inspect projects, runs, sharing, reset password, or delete.'));
}

async function userDetail(id) {
  main.textContent = '';
  main.appendChild(el('div', 'loading', 'Loading account...'));
  var r = await api('GET', '/api/admin/users/' + id);
  main.textContent = '';

  var top = el('div', 'row between');
  var titleWrap = el('div');
  add(titleWrap, el('h2', null, r.user.username),
    el('p', 'dim', r.user.email + ' · ' + r.user.role + ' · joined ' + r.user.created_at));
  add(top, titleWrap, button('Back to accounts', function () { go('users'); }));
  main.appendChild(top);

  var cards = el('div', 'cards');
  [['Projects', r.counts.projects], ['Files', r.counts.files], ['Runs', r.counts.runs],
   ['Threads', r.counts.threads], ['Replies', r.counts.replies], ['Libraries', r.counts.libraries]]
    .forEach(function (pair) { cards.appendChild(card(pair[0], pair[1])); });
  main.appendChild(cards);

  add(main, el('h2', null, 'Projects'));
  main.appendChild(table(['Name', 'Files', 'Updated'], r.projects.map(function (p) {
    return { cells: [{ text: p.name }, { text: p.files }, { text: p.updated_at }],
      onClick: function () { return projectDetail(p.id); } };
  })));
  add(main, el('h2', null, 'Last runs'));
  main.appendChild(table(['Language', 'File', 'Exit', 'When'], r.recent_runs.map(function (x) {
    return { cells: [{ text: x.language }, { text: x.filename }, { text: x.exit_code }, { text: x.created_at }] };
  })));
  add(main, el('h2', null, 'Invitations sent'));
  main.appendChild(table(['File', 'To', 'Status'], r.shared_by_them.map(function (s) {
    return { cells: [{ text: s.path }, { text: s.to || '' }, { text: s.status }] };
  })));
  add(main, el('h2', null, 'Invitations received'));
  main.appendChild(table(['File', 'From', 'Status'], r.shared_with_them.map(function (s) {
    return { cells: [{ text: s.path }, { text: s.from || '' }, { text: s.status }] };
  })));

  var p = el('div', 'panel');
  var reset = field('New temporary password (at least 6 characters)', '', false, 'Enter new password');
  reset.box.type = 'password';
  add(p, el('h3', null, 'Reset password'), reset.wrap);
  var pwActions = el('div', 'row');
  pwActions.style.marginTop = '10px';
  pwActions.appendChild(button('Save password', async function () {
    await api('POST', '/api/admin/users/' + id + '/password', { password: reset.box.value });
    reset.box.value = '';
    toast('Password updated.', 'ok');
  }, 'primary'));
  p.appendChild(pwActions);
  main.appendChild(p);

  var delPanel = el('div', 'panel');
  add(delPanel, el('h3', null, 'Delete account'),
    el('p', 'dim', 'Removes their projects, runs, quiz tries, posts, and invitations. This cannot be undone.'),
    button('Delete account', async function () {
      var ok = await confirmModal('Delete account',
        'Delete account "' + r.user.username + '" and everything it owns?', 'Delete account', 'danger');
      if (!ok) return;
      await api('DELETE', '/api/admin/users/' + id);
      toast('Account deleted.', 'ok');
      go('users');
    }, 'danger'));
  main.appendChild(delPanel);
}

async function projects() {
  var r = await api('GET', '/api/admin/projects');
  main.textContent = '';
  main.appendChild(table(['Name', 'Owner', 'Files', 'Updated'], r.items.map(function (p) {
    return {
      cells: [{ text: p.name }, { text: p.owner }, { text: p.files }, { text: p.updated_at }],
      onClick: function () { return projectDetail(p.id); },
    };
  })));
  add(main, el('p', 'dim', 'Click any project to inspect its files, readers, and comments.'));
}

async function projectDetail(id) {
  main.textContent = '';
  main.appendChild(el('div', 'loading', 'Loading project...'));
  var r = await api('GET', '/api/admin/projects/' + id);
  main.textContent = '';
  var top = el('div', 'row between');
  var info = el('div');
  add(info, el('h2', null, r.name), el('p', 'dim', 'Owner: ' + r.owner.username + ' · Updated: ' + r.updated_at));
  var topBtns = el('div', 'row');
  topBtns.appendChild(button('Delete project', async function () {
    var ok = await confirmModal('Delete project', 'Delete "' + r.name + '" permanently?', 'Delete', 'danger');
    if (!ok) return;
    await api('DELETE', '/api/admin/projects/' + id);
    toast('Project deleted.', 'ok');
    go('projects');
  }, 'danger'));
  topBtns.appendChild(button('Back to projects', function () { go('projects'); }));
  add(top, info, topBtns);
  main.appendChild(top);

  r.files.forEach(function (f) {
    var p = el('div', 'panel');
    add(p, el('h3', null, f.path + ' (' + f.language + ')'), el('pre', null, f.content));
    main.appendChild(p);
  });
  add(main, el('h2', null, 'Readers'));
  main.appendChild(table(['File', 'Username', 'Status'], r.readers.map(function (s) {
    return { cells: [{ text: s.path }, { text: s.username }, { text: s.status }] };
  })));
  add(main, el('h2', null, 'Comments'));
  main.appendChild(table(['File', 'Line', 'Who', 'Text', 'Resolved'], r.comments.map(function (c) {
    return { cells: [{ text: c.path }, { text: c.line }, { text: c.author },
      { text: c.body }, { text: c.resolved ? 'yes' : 'no' }] };
  })));
}

/* ---------- File import & export helpers (txt, md, docx, pdf) ---------- */

function crc32(bytes) {
  var c = ~0;
  for (var i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (var k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (~c) >>> 0;
}

function u16(arr, off, v) { arr[off] = v & 255; arr[off + 1] = (v >>> 8) & 255; }
function u32(arr, off, v) {
  arr[off] = v & 255; arr[off + 1] = (v >>> 8) & 255;
  arr[off + 2] = (v >>> 16) & 255; arr[off + 3] = (v >>> 24) & 255;
}

function buildZipStore(entries) {
  var enc = new TextEncoder();
  var locals = [];
  var centrals = [];
  var offset = 0;
  entries.forEach(function (e) {
    var nameBytes = enc.encode(e.name);
    var data = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    var crc = crc32(data);
    var lh = new Uint8Array(30 + nameBytes.length);
    u32(lh, 0, 0x04034b50); u16(lh, 4, 20); u16(lh, 6, 0); u16(lh, 8, 0);
    u32(lh, 14, crc); u32(lh, 18, data.length); u32(lh, 22, data.length);
    u16(lh, 26, nameBytes.length); lh.set(nameBytes, 30);
    locals.push(lh, data);

    var ch = new Uint8Array(46 + nameBytes.length);
    u32(ch, 0, 0x02014b50); u16(ch, 4, 20); u16(ch, 6, 20); u16(ch, 8, 0); u16(ch, 10, 0);
    u32(ch, 16, crc); u32(ch, 20, data.length); u32(ch, 24, data.length);
    u16(ch, 28, nameBytes.length); u32(ch, 42, offset); ch.set(nameBytes, 46);
    centrals.push(ch);
    offset += lh.length + data.length;
  });
  var cdSize = centrals.reduce(function (s, a) { return s + a.length; }, 0);
  var end = new Uint8Array(22);
  u32(end, 0, 0x06054b50); u16(end, 8, entries.length); u16(end, 10, entries.length);
  u32(end, 12, cdSize); u32(end, 16, offset);
  return new Blob([].concat(locals, centrals, [end]), { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

function escXml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function exportFilename(title, ext) {
  var base = String(title || 'course').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'course';
  return base + '.' + ext;
}

function triggerDownload(blob, filename) {
  var url = URL.createObjectURL(blob);
  var a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 400);
}

function formatCourseText(doc) {
  var lines = [doc.title, 'Language: ' + doc.language, '', doc.body];
  if (Array.isArray(doc.quizzes) && doc.quizzes.length > 0) {
    lines.push('', '--- Quiz ---');
    doc.quizzes.forEach(function (q, i) {
      lines.push('', (i + 1) + '. ' + q.question);
      (q.options || []).forEach(function (o, j) {
        lines.push('   ' + (j === q.answer_index ? '[Correct] ' : '- ') + o);
      });
    });
  }
  return lines.join('\\n');
}

function downloadTxt(doc) {
  triggerDownload(new Blob([formatCourseText(doc)], { type: 'text/plain;charset=utf-8' }), exportFilename(doc.title, 'txt'));
  toast('Downloaded .txt file.', 'ok');
}

function downloadDocx(doc) {
  var lines = formatCourseText(doc).split(/\\r?\\n/);
  var paras = lines.map(function (line, i) {
    var bold = i === 0 || line === '--- Quiz ---';
    var rPr = bold ? '<w:rPr><w:b/><w:sz w:val="' + (i === 0 ? 32 : 24) + '"/></w:rPr>' : '';
    return '<w:p><w:r>' + rPr + '<w:t xml:space="preserve">' + escXml(line) + '</w:t></w:r></w:p>';
  }).join('');
  var docXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
    + paras + '<w:sectPr/></w:body></w:document>';
  var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
  var rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
  var blob = buildZipStore([
    { name: '[Content_Types].xml', data: contentTypes },
    { name: '_rels/.rels', data: rels },
    { name: 'word/document.xml', data: docXml },
  ]);
  triggerDownload(blob, exportFilename(doc.title, 'docx'));
  toast('Downloaded .docx file.', 'ok');
}

function printCourse(doc) {
  var win = window.open('', '_blank', 'width=860,height=700');
  if (!win) {
    toast('Please allow pop-ups to print or save as PDF.', 'err');
    return;
  }
  var d = win.document;
  d.open();
  d.write('<!doctype html><html><head><meta charset="utf-8"><title></title>'
    + '<style>body{font:14px/1.6 "Segoe UI",system-ui,sans-serif;color:#111;max-width:760px;margin:32px auto;padding:0 18px;}'
    + 'h1{margin:0 0 6px;font-size:24px;} .meta{color:#555;margin-bottom:20px;}'
    + '.lesson{white-space:pre-wrap;border-top:1px solid #ddd;padding-top:16px;}'
    + '.quiz{margin-top:26px;border-top:1px solid #ddd;padding-top:14px;}'
    + '.q{margin:12px 0;padding:10px 12px;border:1px solid #e2e8f0;border-radius:8px;page-break-inside:avoid;}'
    + '.ok{font-weight:700;color:#15803d;}</style></head><body></body></html>');
  d.close();
  d.title = doc.title || 'Course';
  d.body.appendChild(d.createElement('h1')).textContent = doc.title || '';
  var meta = d.createElement('div'); meta.className = 'meta';
  meta.textContent = 'Language: ' + (doc.language || '');
  d.body.appendChild(meta);
  var lesson = d.createElement('div'); lesson.className = 'lesson';
  lesson.textContent = doc.body || '';
  d.body.appendChild(lesson);
  if (Array.isArray(doc.quizzes) && doc.quizzes.length > 0) {
    var qwrap = d.createElement('div'); qwrap.className = 'quiz';
    qwrap.appendChild(d.createElement('h2')).textContent = 'Quiz (' + doc.quizzes.length + ' questions)';
    doc.quizzes.forEach(function (q, i) {
      var box = d.createElement('div'); box.className = 'q';
      var qt = d.createElement('div'); qt.style.fontWeight = '700';
      qt.textContent = (i + 1) + '. ' + q.question;
      box.appendChild(qt);
      (q.options || []).forEach(function (o, j) {
        var opt = d.createElement('div');
        if (j === q.answer_index) opt.className = 'ok';
        opt.textContent = (j === q.answer_index ? '✓ ' : '• ') + o;
        box.appendChild(opt);
      });
      qwrap.appendChild(box);
    });
    d.body.appendChild(qwrap);
  }
  setTimeout(function () { win.focus(); win.print(); }, 250);
}

function readU16(dv, o) { return dv.getUint16(o, true); }
function readU32(dv, o) { return dv.getUint32(o, true); }

async function extractDocxText(file) {
  var buf = new Uint8Array(await file.arrayBuffer());
  var dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  var eocd = -1;
  for (var i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (readU32(dv, i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Invalid .docx file.');
  var cdOffset = readU32(dv, eocd + 16);
  var entries = readU16(dv, eocd + 10);
  var dec = new TextDecoder();
  var p = cdOffset;
  for (var n = 0; n < entries; n++) {
    if (readU32(dv, p) !== 0x02014b50) break;
    var method = readU16(dv, p + 10);
    var compSize = readU32(dv, p + 20);
    var nameLen = readU16(dv, p + 28);
    var extraLen = readU16(dv, p + 30);
    var commentLen = readU16(dv, p + 32);
    var localOff = readU32(dv, p + 42);
    var name = dec.decode(buf.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== 'word/document.xml') continue;
    var lNameLen = readU16(dv, localOff + 26);
    var lExtraLen = readU16(dv, localOff + 28);
    var start = localOff + 30 + lNameLen + lExtraLen;
    var comp = buf.subarray(start, start + compSize);
    var xmlBytes;
    if (method === 0) {
      xmlBytes = comp;
    } else if (method === 8 && typeof DecompressionStream !== 'undefined') {
      var ds = new DecompressionStream('deflate-raw');
      var w = ds.writable.getWriter();
      w.write(comp); w.close();
      xmlBytes = new Uint8Array(await new Response(ds.readable).arrayBuffer());
    } else {
      throw new Error('Your browser cannot unpack this .docx file. Please paste the text or use a .txt file.');
    }
    var xml = dec.decode(xmlBytes);
    var parsed = new DOMParser().parseFromString(xml, 'application/xml');
    var ps = parsed.getElementsByTagName('w:p');
    var out = [];
    for (var pi = 0; pi < ps.length; pi++) {
      var ts = ps[pi].getElementsByTagName('w:t');
      var line = '';
      for (var ti = 0; ti < ts.length; ti++) line += ts[ti].textContent || '';
      out.push(line);
    }
    return out.join('\\n').trim();
  }
  throw new Error('Could not find lesson text inside this .docx file.');
}

var pdfJsPromise = null;
function loadPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (pdfJsPromise) return pdfJsPromise;
  pdfJsPromise = new Promise(function (resolve, reject) {
    var s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
    s.onload = function () {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      resolve(window.pdfjsLib);
    };
    s.onerror = function () {
      pdfJsPromise = null;
      reject(new Error('Could not load the PDF reader. Please copy-paste the text or upload a .txt/.docx file.'));
    };
    document.head.appendChild(s);
  });
  return pdfJsPromise;
}

async function extractPdfText(file) {
  var pdfjs = await loadPdfJs();
  var buf = new Uint8Array(await file.arrayBuffer());
  var pdf = await pdfjs.getDocument({ data: buf }).promise;
  var pages = [];
  for (var i = 1; i <= Math.min(pdf.numPages, 40); i++) {
    var page = await pdf.getPage(i);
    var tc = await page.getTextContent();
    pages.push(tc.items.map(function (it) { return it.str; }).join(' '));
  }
  var text = pages.join('\\n\\n').trim();
  if (!text) throw new Error('No readable text found in this PDF (it may be scanned images).');
  return text;
}

async function readUploadedLesson(file) {
  var name = String(file.name || '').toLowerCase();
  if (name.endsWith('.docx')) return extractDocxText(file);
  if (name.endsWith('.pdf')) return extractPdfText(file);
  if (file.size > 400000) throw new Error('File is too large (max 400 KB for text files).');
  return new Promise(function (resolve, reject) {
    var reader = new FileReader();
    reader.onload = function () { resolve(String(reader.result || '')); };
    reader.onerror = function () { reject(new Error('Could not read that file.')); };
    reader.readAsText(file);
  });
}

function makeFileBar(textarea, titleBox, statusEl) {
  var bar = el('div', 'drop-bar');
  var label = el('span', 'muted', 'Import from file (.txt, .md, .docx, .pdf):');
  var input = el('input');
  input.type = 'file';
  input.accept = '.txt,.md,.markdown,.docx,.pdf,.csv,.json';
  input.addEventListener('change', async function () {
    var f = input.files && input.files[0];
    if (!f) return;
    statusEl.className = 'muted';
    statusEl.textContent = 'Reading ' + f.name + '...';
    try {
      var text = await readUploadedLesson(f);
      textarea.value = text;
      if (titleBox && !titleBox.value.trim()) {
        titleBox.value = f.name.replace(/\\.[a-z0-9]+$/i, '');
      }
      statusEl.className = 'ok';
      statusEl.textContent = 'Loaded ' + f.name + ' (' + text.length + ' characters).';
    } catch (e) {
      statusEl.className = 'err';
      statusEl.textContent = String(e.message || e);
    }
    input.value = '';
  });
  add(bar, label, input);
  return bar;
}

/* ---------- Visual Quiz Builder (zero raw JSON) ---------- */

function createQuizBuilder(initial) {
  var items = (Array.isArray(initial) ? initial : []).map(function (q) {
    return {
      question: String(q.question || ''),
      options: Array.isArray(q.options) && q.options.length >= 2 ? q.options.slice() : ['', ''],
      answer_index: Number.isInteger(Number(q.answer_index)) ? Number(q.answer_index) : 0,
    };
  });
  var root = el('div');
  var list = el('div');
  var header = el('div', 'row between');
  var heading = el('h3', null, '');
  var addBtn = button('+ Add question', function () {
    items.push({ question: '', options: ['', '', '', ''], answer_index: 0 });
    render();
  }, 'sm');
  add(header, heading, addBtn);
  add(root, header, el('p', 'muted', 'Select the circle next to the right answer for each question.'), list);

  function render() {
    heading.textContent = 'Quiz questions (' + items.length + ')';
    list.textContent = '';
    if (items.length === 0) {
      list.appendChild(el('div', 'empty', 'No quiz questions yet. Add one manually or generate them with AI.'));
      return;
    }
    items.forEach(function (q, qi) {
      var card = el('div', 'quiz-card');
      var top = el('div', 'row between');
      top.appendChild(el('strong', null, 'Question ' + (qi + 1)));
      top.appendChild(button('Remove', function () { items.splice(qi, 1); render(); }, 'danger sm'));
      var qInput = el('input');
      qInput.placeholder = 'Write your question here...';
      qInput.value = q.question;
      qInput.style.marginTop = '6px';
      qInput.addEventListener('input', function () { q.question = qInput.value; });
      add(card, top, qInput);

      var groupName = 'ans_' + qi + '_' + Math.random().toString(36).slice(2, 7);
      q.options.forEach(function (optText, oi) {
        var row = el('div', 'quiz-opt');
        var radio = el('input');
        radio.type = 'radio';
        radio.name = groupName;
        radio.title = 'Mark as correct answer';
        radio.checked = q.answer_index === oi;
        radio.addEventListener('change', function () { q.answer_index = oi; });
        var oiInput = el('input');
        oiInput.type = 'text';
        oiInput.placeholder = 'Option ' + (oi + 1);
        oiInput.value = optText;
        oiInput.addEventListener('input', function () { q.options[oi] = oiInput.value; });
        row.appendChild(radio);
        row.appendChild(oiInput);
        if (q.options.length > 2) {
          row.appendChild(button('×', function () {
            q.options.splice(oi, 1);
            if (q.answer_index >= q.options.length) q.answer_index = 0;
            render();
          }, 'ghost sm'));
        }
        card.appendChild(row);
      });

      var addOpt = el('div', 'row');
      addOpt.style.marginTop = '6px';
      addOpt.appendChild(button('+ Add option', function () {
        if (q.options.length >= 6) return;
        q.options.push('');
        render();
      }, 'ghost sm'));
      card.appendChild(addOpt);
      list.appendChild(card);
    });
  }

  render();

  return {
    root: root,
    set: function (next) {
      items = (Array.isArray(next) ? next : []).map(function (q) {
        return {
          question: String(q.question || ''),
          options: Array.isArray(q.options) && q.options.length >= 2 ? q.options.slice() : ['', ''],
          answer_index: Number.isInteger(Number(q.answer_index)) ? Number(q.answer_index) : 0,
        };
      });
      render();
    },
    append: function (more) {
      (more || []).forEach(function (q) {
        items.push({
          question: String(q.question || ''),
          options: Array.isArray(q.options) ? q.options.slice() : ['', ''],
          answer_index: Number.isInteger(Number(q.answer_index)) ? Number(q.answer_index) : 0,
        });
      });
      render();
    },
    count: function () { return items.length; },
    getValidated: function () {
      var out = [];
      for (var i = 0; i < items.length; i++) {
        var q = items[i];
        var question = q.question.trim();
        var options = q.options.map(function (o) { return String(o || '').trim(); }).filter(Boolean);
        if (!question) throw new Error('Question ' + (i + 1) + ' is empty.');
        if (options.length < 2) throw new Error('Question ' + (i + 1) + ' needs at least 2 options.');
        var ans = q.answer_index;
        if (!Number.isInteger(ans) || ans < 0 || ans >= options.length) ans = 0;
        out.push({ question: question, options: options, answer_index: ans });
      }
      return out;
    },
  };
}

/* ---------- Documentation & Quizzes tab ---------- */

function docApiUrl(doc, suffix) {
  var id = doc && doc.id;
  if (id !== undefined && id !== null && id !== '') {
    return '/api/docs/by-id/' + encodeURIComponent(id) + (suffix || '');
  }
  return '/api/docs/' + encodeURIComponent(doc.slug) + (suffix || '');
}

async function docs() {
  var list = await api('GET', '/api/docs');
  main.textContent = '';

  var bar = el('div', 'toolbar');
  var search = el('input', 'grow');
  search.placeholder = 'Search courses by title or language...';
  var langFilter = el('select');
  langFilter.style.width = 'auto';
  langFilter.style.minWidth = '140px';
  var allOpt = el('option', null, 'All languages');
  allOpt.value = '';
  langFilter.appendChild(allOpt);
  var seenLangs = [];
  list.items.forEach(function (d) {
    var l = String(d.language || '').toLowerCase();
    if (l && seenLangs.indexOf(l) < 0) seenLangs.push(l);
  });
  seenLangs.sort().forEach(function (l) {
    var o = el('option', null, l);
    o.value = l;
    langFilter.appendChild(o);
  });

  var newCourseBtn = button('+ New course', function () { openNewCourseModal(); }, 'primary');
  var aiQuizBtn = button('Generate quiz (AI)', function () { openQuizGeneratorModal(list.items); });
  add(bar, search, langFilter, newCourseBtn, aiQuizBtn);
  main.appendChild(bar);

  var grid = el('div', 'course-grid');
  main.appendChild(grid);

  function render() {
    var q = search.value.trim().toLowerCase();
    var lf = langFilter.value;
    var items = list.items.filter(function (d) {
      if (lf && String(d.language || '').toLowerCase() !== lf) return false;
      if (!q) return true;
      return String(d.title || '').toLowerCase().indexOf(q) >= 0
        || String(d.language || '').toLowerCase().indexOf(q) >= 0;
    });
    grid.textContent = '';
    if (items.length === 0) {
      var emp = el('div', 'empty', 'No courses match your search.');
      emp.style.gridColumn = '1 / -1';
      grid.appendChild(emp);
      return;
    }
    items.forEach(function (d) {
      var c = el('div', 'course-card');
      var title = el('div', 'course-title', d.title);
      var meta = el('div', 'course-meta');
      meta.appendChild(el('span', 'badge blue', d.language));
      var qCount = Number(d.quiz_count || 0);
      meta.appendChild(el('span', 'badge ' + (qCount > 0 ? 'green' : ''),
        qCount + (qCount === 1 ? ' question' : ' questions')));

      var acts = el('div', 'course-actions');
      acts.appendChild(button('Open & Edit', function () { openCourseModal(d); }, 'primary sm'));
      acts.appendChild(button('Print / PDF', async function () {
        var full = await api('GET', docApiUrl(d, '/full'));
        printCourse(full);
      }, 'sm'));
      acts.appendChild(button('Export', async function () {
        var full = await api('GET', docApiUrl(d, '/full'));
        openExportModal(full);
      }, 'sm'));
      acts.appendChild(button('Delete', async function () {
        var ok = await confirmModal('Delete course',
          'Delete "' + d.title + '" and all student quiz tries on it? This cannot be undone.',
          'Delete course', 'danger');
        if (!ok) return;
        await api('DELETE', docApiUrl(d, ''));
        toast('Deleted "' + d.title + '".', 'ok');
        go('docs');
      }, 'danger sm'));
      add(c, title, meta, acts);
      grid.appendChild(c);
    });
  }

  search.addEventListener('input', render);
  langFilter.addEventListener('change', render);
  render();
}

function openExportModal(doc) {
  var m = openModal('Print or Export: ' + doc.title, { small: true });
  m.body.appendChild(el('p', 'dim', 'Choose how you want to print or download this course (includes its quiz questions).'));
  var stack = el('div');
  stack.style.display = 'grid';
  stack.style.gap = '8px';
  stack.appendChild(button('Print / Save as PDF', function () { printCourse(doc); m.close(); }, 'primary'));
  stack.appendChild(button('Download as Word (.docx)', function () { downloadDocx(doc); m.close(); }));
  stack.appendChild(button('Download as Plain Text (.txt)', function () { downloadTxt(doc); m.close(); }));
  m.body.appendChild(stack);
  m.foot.appendChild(button('Close', m.close));
}

function openNewCourseModal() {
  var m = openModal('Create a new course');
  var row2 = el('div', 'grid-2');
  var title = field('Course title', '', false, 'e.g. Ruby for Beginners');
  var lang = languagePicker('python');
  add(row2, title.wrap, lang.wrap);

  var body = field('Lesson content', '', true, 'Write or paste your lesson here, or upload a .txt / .md / .docx / .pdf file below...');
  body.box.rows = 9;
  var status = el('p', 'muted', 'Tip: You do not need to write any URL or code formatting — we handle that automatically.');
  var fileBar = makeFileBar(body.box, title.box, status);
  var quizBuilder = createQuizBuilder([]);

  var aiRow = el('div', 'row');
  aiRow.style.margin = '12px 0 8px';
  var askCount = el('input');
  askCount.type = 'number';
  askCount.min = '1';
  askCount.max = '10';
  askCount.value = '5';
  askCount.style.width = '76px';
  aiRow.appendChild(el('span', 'muted', 'AI quiz questions:'));
  aiRow.appendChild(askCount);
  aiRow.appendChild(button('Generate quiz with AI', async function () {
    if (!body.box.value.trim()) throw new Error('Add lesson content first (type or upload a file).');
    status.className = 'muted';
    status.textContent = 'Generating quiz questions...';
    var res = await api('POST', '/api/ai/qcm', {
      text: body.box.value,
      title: title.box.value.trim(),
      language: lang.value(),
      count: Number(askCount.value) || 5,
    });
    quizBuilder.set(res.quizzes);
    status.className = 'ok';
    status.textContent = 'Generated ' + res.quizzes.length + ' questions. Review them below before saving!';
  }, 'sm'));

  add(m.body, row2, body.wrap, fileBar, status, aiRow, quizBuilder.root);

  m.foot.appendChild(button('Cancel', m.close));
  m.foot.appendChild(button('Create course', async function () {
    var cleanTitle = title.box.value.trim();
    var cleanLang = lang.value();
    var cleanBody = body.box.value;
    if (!cleanTitle) throw new Error('Please enter a course title.');
    if (!cleanLang) throw new Error('Please pick a language or subject.');
    if (!cleanBody.trim()) throw new Error('Please enter lesson content or upload a file.');
    var quizzes = quizBuilder.getValidated();
    var ok = await confirmModal('Confirm new course',
      'Create "' + cleanTitle + '" (' + cleanLang + ') with ' + quizzes.length + ' quiz question(s)?',
      'Yes, create it', 'primary');
    if (!ok) return;
    await api('POST', '/api/docs', {
      title: cleanTitle,
      language: cleanLang,
      body: cleanBody,
      quizzes: quizzes,
    });
    m.close();
    toast('Course "' + cleanTitle + '" created!', 'ok');
    go('docs');
  }, 'primary'));
}

async function openCourseModal(docSummary) {
  var m = openModal('Loading course...');
  m.body.appendChild(el('div', 'loading', 'Loading course details...'));
  var doc;
  try {
    doc = await api('GET', docApiUrl(docSummary, '/full'));
  } catch (e) {
    m.close();
    show(e);
    return;
  }
  m.body.textContent = '';
  m.backdrop.querySelector('.modal-head h2').textContent = doc.title;

  var row2 = el('div', 'grid-2');
  var title = field('Course title', doc.title, false);
  var lang = languagePicker(doc.language);
  add(row2, title.wrap, lang.wrap);

  var body = field('Lesson content', doc.body, true);
  body.box.rows = 10;
  var status = el('p', 'muted', 'Edit your lesson below or upload a .txt / .md / .docx / .pdf file to replace it.');
  var fileBar = makeFileBar(body.box, title.box, status);
  var quizBuilder = createQuizBuilder(doc.quizzes);

  var aiRow = el('div', 'row');
  aiRow.style.margin = '12px 0 8px';
  var askCount = el('input');
  askCount.type = 'number';
  askCount.min = '1';
  askCount.max = '10';
  askCount.value = '5';
  askCount.style.width = '76px';
  aiRow.appendChild(el('span', 'muted', 'Generate with AI:'));
  aiRow.appendChild(askCount);
  aiRow.appendChild(button('Replace quiz', async function () {
    if (!body.box.value.trim()) throw new Error('Lesson content is empty.');
    if (quizBuilder.count() > 0) {
      var ok = await confirmModal('Replace existing quiz?',
        'This will replace the ' + quizBuilder.count() + ' current question(s) in the editor. Nothing is saved until you click Save.',
        'Replace', 'primary');
      if (!ok) return;
    }
    status.className = 'muted';
    status.textContent = 'Generating quiz questions...';
    var res = await api('POST', '/api/ai/qcm', {
      text: body.box.value,
      title: title.box.value.trim(),
      language: lang.value(),
      count: Number(askCount.value) || 5,
    });
    quizBuilder.set(res.quizzes);
    status.className = 'ok';
    status.textContent = 'Generated ' + res.quizzes.length + ' questions. Review them below and click Save changes.';
  }, 'sm'));
  aiRow.appendChild(button('Add more', async function () {
    if (!body.box.value.trim()) throw new Error('Lesson content is empty.');
    status.className = 'muted';
    status.textContent = 'Generating more questions...';
    var res = await api('POST', '/api/ai/qcm', {
      text: body.box.value,
      title: title.box.value.trim(),
      language: lang.value(),
      count: Number(askCount.value) || 5,
    });
    quizBuilder.append(res.quizzes);
    status.className = 'ok';
    status.textContent = 'Added ' + res.quizzes.length + ' questions. Click Save changes to keep them.';
  }, 'sm'));

  add(m.body, row2, body.wrap, fileBar, status, aiRow, quizBuilder.root);

  function currentSnapshot() {
    return {
      title: title.box.value.trim() || doc.title,
      language: lang.value() || doc.language,
      body: body.box.value,
      quizzes: quizBuilder.getValidated(),
    };
  }

  m.foot.appendChild(button('Print / PDF', function () { printCourse(currentSnapshot()); }));
  m.foot.appendChild(button('Export .docx', function () { downloadDocx(currentSnapshot()); }));
  m.foot.appendChild(button('Export .txt', function () { downloadTxt(currentSnapshot()); }));
  m.foot.appendChild(button('Delete course', async function () {
    var ok = await confirmModal('Delete course',
      'Delete "' + doc.title + '" and all student quiz tries on it? This cannot be undone.',
      'Delete course', 'danger');
    if (!ok) return;
    await api('DELETE', docApiUrl(doc, ''));
    m.close();
    toast('Deleted "' + doc.title + '".', 'ok');
    go('docs');
  }, 'danger'));
  m.foot.appendChild(button('Save changes', async function () {
    var snap = currentSnapshot();
    await api('PUT', docApiUrl(doc, ''), snap);
    m.close();
    toast('Saved "' + snap.title + '".', 'ok');
    go('docs');
  }, 'primary'));
}

function openQuizGeneratorModal(existingCourses) {
  var m = openModal('Generate a quiz with AI');
  var modeLabel = el('label', null, 'Where should these questions go?');
  var targetSel = el('select');
  var newOpt = el('option', null, 'Create a brand new course');
  newOpt.value = '__new__';
  targetSel.appendChild(newOpt);
  (existingCourses || []).forEach(function (c) {
    var o = el('option', null, 'Add to: ' + c.title + ' (' + c.language + ')');
    o.value = String(c.id);
    targetSel.appendChild(o);
  });

  var row2 = el('div', 'grid-2');
  var title = field('Course title', '', false, 'e.g. Ruby Basics');
  var lang = languagePicker('python');
  add(row2, title.wrap, lang.wrap);

  var source = field('Lesson material (paste text or upload a file)', '', true, 'Paste your lesson notes here...');
  source.box.rows = 7;
  var status = el('p', 'muted', 'Upload a .txt, .md, .docx, or .pdf file, or paste your lesson text.');
  var fileBar = makeFileBar(source.box, title.box, status);
  var askRow = el('div', 'row');
  askRow.style.margin = '10px 0';
  var countBox = el('input');
  countBox.type = 'number'; countBox.min = '1'; countBox.max = '10'; countBox.value = '6';
  countBox.style.width = '76px';
  var quizBuilder = createQuizBuilder([]);
  askRow.appendChild(el('span', 'muted', 'Number of questions (1–10):'));
  askRow.appendChild(countBox);
  askRow.appendChild(button('Generate questions', async function () {
    if (!source.box.value.trim()) throw new Error('Paste lesson text or upload a file first.');
    status.className = 'muted';
    status.textContent = 'Asking the assistant...';
    var res = await api('POST', '/api/ai/qcm', {
      text: source.box.value,
      title: title.box.value.trim(),
      language: lang.value(),
      count: Number(countBox.value) || 6,
    });
    quizBuilder.set(res.quizzes);
    status.className = 'ok';
    status.textContent = 'Generated ' + res.quizzes.length + ' questions (' + res.left + ' AI calls left this hour). Review and save below.';
  }, 'primary sm'));

  targetSel.addEventListener('change', function () {
    var isNew = targetSel.value === '__new__';
    row2.hidden = !isNew;
  });

  add(m.body, modeLabel, targetSel, row2, source.wrap, fileBar, status, askRow, quizBuilder.root);
  m.foot.appendChild(button('Cancel', m.close));
  m.foot.appendChild(button('Save quiz', async function () {
    var quizzes = quizBuilder.getValidated();
    if (quizzes.length === 0) throw new Error('Generate or add at least one question first.');
    if (targetSel.value === '__new__') {
      var cleanTitle = title.box.value.trim();
      var cleanLang = lang.value();
      var cleanBody = source.box.value;
      if (!cleanTitle) throw new Error('Enter a course title.');
      if (!cleanBody.trim()) throw new Error('Lesson content is required.');
      var okNew = await confirmModal('Confirm new course & quiz',
        'Create "' + cleanTitle + '" (' + cleanLang + ') with ' + quizzes.length + ' quiz question(s)?',
        'Yes, create', 'primary');
      if (!okNew) return;
      await api('POST', '/api/docs', { title: cleanTitle, language: cleanLang, body: cleanBody, quizzes: quizzes });
      toast('Created "' + cleanTitle + '" with ' + quizzes.length + ' questions!', 'ok');
    } else {
      var picked = (existingCourses || []).find(function (c) { return String(c.id) === targetSel.value; });
      if (!picked) throw new Error('Selected course not found.');
      var okAdd = await confirmModal('Confirm quiz update',
        'Save ' + quizzes.length + ' quiz question(s) onto "' + picked.title + '"?',
        'Yes, save', 'primary');
      if (!okAdd) return;
      await api('PUT', docApiUrl(picked, ''), { quizzes: quizzes });
      toast('Saved quiz to "' + picked.title + '"!', 'ok');
    }
    m.close();
    go('docs');
  }, 'primary'));
}

/* ---------- Forum tab ---------- */

async function forum() {
  var r = await api('GET', '/api/forum/threads?limit=100');
  main.textContent = '';
  main.appendChild(table(['Title', 'Author', 'Tags', 'Replies', 'Score', 'Created'],
    r.items.map(function (t) {
      return {
        cells: [
          { text: t.title },
          { text: t.author },
          { text: t.tags },
          { text: t.reply_count },
          { text: t.score },
          { text: t.created_at },
        ],
        onClick: function () { return threadDetail(t.id); },
      };
    })));
  add(main, el('p', 'dim', 'Click any thread to edit it, manage replies, or delete it.'));
}

async function threadDetail(id) {
  main.textContent = '';
  main.appendChild(el('div', 'loading', 'Loading thread...'));
  var full = await api('GET', '/api/forum/threads/' + id);
  main.textContent = '';
  var t = full.thread || {};
  var top = el('div', 'row between');
  add(top, el('h2', null, 'Thread #' + id),
    button('Back to forum', function () { go('forum'); }));
  main.appendChild(top);

  var panel = el('div', 'panel');
  var title = field('Title', t.title || '');
  var body = field('Body', t.body || '', true);
  body.box.rows = 6;
  var tags = field('Tags', t.tags || '');
  var acts = el('div', 'row');
  acts.style.marginTop = '12px';
  acts.appendChild(button('Save changes', async function () {
    await api('PATCH', '/api/forum/threads/' + id, {
      title: title.box.value.trim(), body: body.box.value, tags: tags.box.value.trim(),
    });
    toast('Thread saved.', 'ok');
  }, 'primary'));
  acts.appendChild(button('Delete thread', async function () {
    var ok = await confirmModal('Delete thread', 'Delete thread #' + id + ' and all its replies?', 'Delete', 'danger');
    if (!ok) return;
    await api('DELETE', '/api/forum/threads/' + id);
    toast('Thread deleted.', 'ok');
    go('forum');
  }, 'danger'));
  add(panel, title.wrap, body.wrap, tags.wrap, acts);
  main.appendChild(panel);

  add(main, el('h2', null, 'Replies (' + full.replies.length + ')'));
  main.appendChild(table(['Who', 'When', 'Message', 'Action'], full.replies.map(function (rep) {
    return {
      cells: [
        { text: rep.author },
        { text: rep.created_at },
        { text: rep.body },
        { node: button('Remove', async function () {
          var ok = await confirmModal('Remove reply', 'Delete this reply by ' + rep.author + '?', 'Remove', 'danger');
          if (!ok) return;
          await api('DELETE', '/api/forum/replies/' + rep.id);
          toast('Reply removed.', 'ok');
          threadDetail(id);
        }, 'danger sm') },
      ],
    };
  })));
}

(async function boot() {
  try {
    var health = await api('GET', '/health');
    if (health.status !== 'ok') throw new Error('The API did not answer correctly.');
  } catch (e) {
    main.textContent = '';
    var p = el('div', 'panel');
    p.appendChild(el('p', 'err', 'The backend is not reachable from this address: ' + e.message));
    main.appendChild(p);
    return;
  }
  loginForm();
})();
</script>
</body>
</html>
`;
