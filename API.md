# CodePad API contract (v1)

Base URL: `http://localhost:3000` (dev). All bodies JSON, 4 MB limit. Auth via `Authorization: Bearer <token>`.
Error shape (always): `{ "error": "<message>" }` with a proper HTTP status.

Rule: each module owns its routes + tables. Do not import another module's tables; reference by id only.
Status key: ✅ implemented.

## Auth / Users — owner: Toi
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| POST | `/api/auth/register` | – | `{username,email,password}` | 201 `{token,user}` |
| POST | `/api/auth/login` | – | `{username,password}` (username or email) | 200 `{token,user}` |
| GET | `/api/auth/me` | Bearer | – | 200 `{user}` |
| POST | `/api/auth/refresh` | Bearer | – | 200 `{token,user}` |
| PATCH | `/api/auth/me` | Bearer | `{username?,email?}` | 200 `{token,user}` (new token: role may change) |
| POST | `/api/auth/password` | Bearer | `{current,next}` | 200 `{ok:true}` |
| GET | `/api/auth/lookup` | Bearer | `?q=<2+ chars>` | 200 `{items:[{id,username,hint}]}` (≤ 8, `hint` is the masked address) |
| GET | `/api/auth/users` | admin | – | 200 `{items:[{id,username,email,role,runs,quizzes}]}` |
| PATCH | `/api/auth/users/:id/role` | admin | `{role}` | 200 `{user}` |

`user` = `{id,username,email,role}`. Roles: `student`, `admin`; the role is derived from
`ADMIN_USERNAMES` (comma-separated, `server/.env`) at register and login, so the jury can be an
admin without touching SQL. The last admin cannot be demoted. 409 on duplicate, 401 bad credentials,
400 validation, 403 for a student calling an admin route.
`DELETE /api/auth/me` is not exposed: the account owns runs, quiz tries and projects, and deleting it
cascades all of them.

## Editor projects (server-side storage) — owner: Mayssem
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/api/projects` | Bearer | – | 200 `{items:[{id,name,files,created_at,updated_at}]}` |
| GET | `/api/projects/:id` | Bearer | – | 200 `{id,name,folders,files:[{path,language,content,stdin}]}` |
| POST | `/api/projects` | Bearer | `{name,folders,files:[...]}` | 201 `{id,name,files}` |
| PUT | `/api/projects/:id` | Bearer | same body (rename + replace) | 200 `{id,name,files}` |
| DELETE | `/api/projects/:id` | Bearer | – | 200 `{deleted:<id>}` |

Validation is all-or-nothing before any write: name ≤ 60 chars, ≤ 200 files, ≤ 2 MB total, path must
stay inside the project (no `..`), language must be one of the supported ones, no duplicate path.
409 when the owner already has a project with that name, 404 for someone else's project.
The editor keeps working offline: this is the hand-off, not the storage it types into.

## Sharing a file with another account — owner: Toi
A share is granted for **one path inside one project**, never for a whole project and never for a
directory: an embedded file has no id of its own, so its identity is `(project_id, path)`. Rename or
delete the file and the permission is gone with it — the safe direction for a permission.

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| POST | `/api/shares` | owner of the file | `{project_id,path,to}` (`to` = username **or** email) | 201 `{id,status,invitee}` |
| GET | `/api/shares/inbox` | Bearer | – | 200 `{items:[{id,project_id,project_name,path,language,owner,status,available,created_at,answered_at}],unread}` |
| POST | `/api/shares/:id/answer` | the invitee | `{accept:true\|false}` | 200 `{id,status}` |
| DELETE | `/api/shares/:id` | owner of the file | – | 204 |
| GET | `/api/shares/sent` | owner of the file | – | 200 `{items:[{id,project_id,path,invitee,status,created_at,comments}]}` |
| GET | `/api/shares/file` | owner or accepted reader | `?project_id=&path=` | 200 `{project_id,project_name,path,language,content,updated_at,role,comments,[readers]}` |
| POST | `/api/shares/file/comments` | owner or accepted reader | `{project_id,path,line,body}` | 201 `{id,project_id,path,author_id,author,line,body,resolved,created_at}` |
| PATCH | `/api/shares/file/comments/:id` | its author or the file owner | `{resolved:true\|false}` | 200 `{id,resolved}` |
| DELETE | `/api/shares/file/comments/:id` | author, file owner, or admin | – | 204 |

`status` is `invited` → `accepted` \| `declined`. There is no mail and no push: the row itself is the
notification, which is why `GET /api/shares/inbox` also returns `unread` (the count of `invited` rows
whose file still exists) for the bell badge, and why one call answers both "what am I being asked" and
"what can I already open".

| Case | Answer |
|---|---|
| `to` matches no account | 404 — an address with no account here has nowhere to be delivered |
| inviting yourself | 400 — you already own that file |
| re-inviting an accepted reader | 200 `{note:"already a reader"}`, no duplicate row |
| re-inviting a declined one | 200 `{note:"invitation sent again"}` — the row is re-armed, not appended |
| the file, or the whole project, is not yours | 404, not 403, so the endpoint cannot enumerate projects |
| a reader who was revoked, or who declined | 404 on `GET /api/shares/file` |
| the owner deleted the file after inviting | the invitation still lists, with `available:false`, and no longer counts in `unread` — an invitation nobody can answer must not keep the bell lit |
| comment over 2 000 characters | truncated; empty after trimming is 400 |

A reader **reads and annotates**; nothing here lets them write the tree, run as the owner, or remove
someone else. `GET /api/shares/file` returns `readers` only for the owner, so a reader cannot see who
else was invited. Deleting a project drops its `shares` and `comments` rows in the same request.
The `shares`/`comments` collections are the last two of the 13; `dropProjectShares()` in `routes/shares.js`
is the only cascade `projects.js` calls.

## Execution — owner: Toi
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| POST | `/api/exec` | Bearer | `{language,filename,source,files?,stdin?}` | 200 `{stdout,stderr,exit_code}` |
| GET | `/api/exec/queue` | Bearer | – | 200 `{inflight,queued,maxInflight,served,retried,refused,cancelled,timedOut}` |
| GET | `/api/exec/history` | Bearer | `?limit=` | 200 `{items:[...]}` |

`language` allowlist: `python`, `javascript`, `java`, `cpp`, `c`, `html` (html is rendered on the
device, never sent). `stdin` is the text the program reads with `input()`, `Scanner.nextLine()`,
`scanf`…; the app only sends it for those languages. `files` carries sibling files, which the server
bundles into one source (the sandbox compiles a single file). The server forwards to Judge0 CE;
neither the sandbox URL nor any key is ever in the Flutter app. 400 unsupported language.

**The run is queued, not fired.** Judge0 CE is free, keyless and shared with everyone, so the server
keeps at most `SANDBOX_MAX_INFLIGHT` (2) submissions alive, one per student
(`SANDBOX_PER_USER_RUNNING`), and serves the waiting ones round-robin by student. The HTTP request
simply waits for its turn, so the app needs no change. 429/5xx from the sandbox is retried twice with
a short back-off before the student sees anything. If the wait exceeds `SANDBOX_MAX_WAIT_MS` (60 s)
the run is **not** sent and the answer is 504; if more than `SANDBOX_MAX_QUEUE` (30) are already
waiting the answer is 503; if the student leaves the page the queued run is dropped. 502 = the sandbox
answered with an error. Java in the sandbox is OpenJDK 8: no `record`, no `var`. There is no network
inside the sandbox, so a library has to travel with the program itself — see **Libraries** below.
A run that carried libraries answers them in `libs:["tabulate"]`, and the console says so.

## Libraries — ephemeral, one account at a time — owner: Toi
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/api/libs` | Bearer | `?language=` | 200 `{items:[…],budget:{packages,packed_characters,used,idle_minutes}}` |
| POST | `/api/libs` | Bearer | `{language,name,version?,files?}` | 201 `{name,version,language,packages,files,chars,cost,minutes_left,note}` |
| POST | `/api/libs/:name/renew` | Bearer | `?language=` | 200 `{name,minutes_left}` |
| DELETE | `/api/libs/:name` | Bearer | `?language=` | 200 `{removed:<name>}` |

A library is **not** installed anywhere: the server reads the package from an allowlist of hosts
(`pypi.org`, `files.pythonhosted.org`, `registry.npmjs.org`), keeps only its source text as
`[{path,text}]` in `user_libs`, and on every Run pastes it into the single source string the sandbox
accepts. Python gets a `sys.meta_path` finder so `import x` and `from x.y import z` resolve;
JavaScript gets a CommonJS loader so `require('x')` resolves; Java/C/C++ have no registry, so their
"library" is the `.java` / `.h` files the request itself carries.

What that makes impossible, and the status that says so:

| Case | Answer |
|---|---|
| package needs a compiler (numpy, any `.so`/`.pyd`/`.node`) | 422 — pure source only |
| `.jar` / `.class` offered as a Java library | 422 — bytecode cannot travel |
| npm package whose `type` is `module` | 422 — the sandbox runs CommonJS |
| name shadows a stdlib / Node builtin module | 422 — your import would break |
| one package over `LIBS_MAX_COST_PER_PACKAGE` (120 000 packed chars) | 413 |
| account over `LIBS_MAX_COST_PER_USER` (150 000) or `LIBS_MAX_PER_USER` (5) packages | 413 / 409 |
| more than `LIBS_MAX_INSTALLS_PER_HOUR` (10) in an hour | 429 |
| host that is not on the allowlist | 403, never dialed |

`cost` is characters **after deflate+base64**, which is what a submission actually pays; the raw
`chars` are 3-4× larger. The lease is `LIBS_IDLE_TTL_MINUTES` (120) counted from the last Run that
used the library — `expires_at` moves on its own, `renew` moves it without running. Nothing is shared:
every query is filtered by `user_id`, and another account importing the same package gets the honest
`ModuleNotFoundError`. `GET /api/libs` also prunes rows whose lease ended.

## Documentation — owner: Rim
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/api/docs` | Bearer optional | `?language=&q=` | 200 `{items:[{slug,language,title,progress}]}` |
| GET | `/api/docs/:slug` | Bearer optional | – | 200 `{slug,language,title,body,quizzes,progress}` |
| POST | `/api/docs/:slug/quiz/submit` | Bearer | `{answers:[index,...]}` | 200 `{score,total,progress}` |
| POST | `/api/docs` | admin | `{slug,language,title,body}` | 201 `{slug}` |

`progress` = `{attempts,best,correct,asked}` or `null` when nobody is signed in. `best` is the highest
percentage ever reached, not the last try. Pages are seeded on boot per slug, so a database created
before a page existed still receives it. Nine pages ship: python, javascript, java, cpp, c, html, css
(runnable) and dart, sql (reading only — the app says so).

## Forum — owner: Oumaima
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/api/forum/threads` | – | `?tag=&q=` | 200 `{items:[...]}` |
| POST | `/api/forum/threads` | Bearer | `{title,body,tags}` | 201 |
| GET | `/api/forum/threads/:id` | – | – | 200 `{thread,replies,votes}` |
| POST | `/api/forum/threads/:id/replies` | Bearer | `{body}` | 201 |
| POST | `/api/forum/threads/:id/vote` | Bearer | `{value:-1|1}` | 200 `{score}` |
| DELETE | `/api/forum/threads/:id` | author/admin | – | 204 |

## Administration — owner: Toi
`GET /admin` serves the teacher's page from the backend itself (no build, no baked address,
`cache-control: no-store`). It keeps the token in a variable, never in localStorage, and writes every
student-supplied string with `textContent`, because a username and a forum post end up on this page.

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/admin` | – | – | 200 `text/html` |
| GET | `/api/admin/overview` | admin | – | 200 `{counts,languages,recent_runs,new_accounts,queue}` |
| GET | `/api/admin/projects` | admin | – | 200 `{items:[{id,name,owner_id,owner,files,created_at,updated_at}]}` |
| GET | `/api/admin/projects/:id` | admin | – | 200 `{id,name,owner,folders,updated_at,files:[...],readers,comments}` |
| DELETE | `/api/admin/projects/:id` | admin | – | 200 `{deleted:<id>}` (cascades shares + comments) |
| GET | `/api/admin/users/:id` | admin | – | 200 `{user,counts,projects,recent_runs,quizzes,shared_by_them,shared_with_them,libraries}` |
| POST | `/api/admin/users/:id/password` | admin | `{password}` | 200 `{ok:true}` |
| DELETE | `/api/admin/users/:id` | admin | – | 200 `{deleted,projects,threads}` |
| GET | `/api/docs/:slug/full` | admin | – | 200 `{slug,language,title,body,quizzes:[{question,options,answer_index}]}` |
| PUT | `/api/docs/:slug` | admin | `{title?,language?,body?,quizzes?}` | 200 `{slug,changed:[field,...]}` |
| DELETE | `/api/docs/:slug` | admin | – | 204 (takes the quiz tries with it) |
| PATCH | `/api/forum/threads/:id` | author or admin | `{title?,body?,tags?}` | 200 `{id,changed}` (stamps `edited_at`) |
| DELETE | `/api/forum/replies/:id` | author or admin | – | 204 |

`GET /api/admin/overview` is `$group`/`countDocuments` only — one pass per number, never a loop over
rows, and `files` is a `$size` sum so no project's tree crosses the network for a counter.

**The role is re-read from the database on every admin call** (`isFreshAdmin` in
`src/middleware/auth.js`). A JWT carries the role as it looked when it was signed and lives a week, so
without that check a token handed out before a demotion - or before an account was deleted - would keep
admin powers for the rest of that week. Student routes keep trusting the token: they only ever reach the
caller's own rows, and a round trip to Frankfurt on every keystroke-sync would cost the class more than
it buys.

Deleting an account is the one route that writes into every module's collection at once, because leaving
an orphan id in `projects` or `threads` breaks those lists for the student who sees them. It refuses to
delete the caller. Note what it cannot undo: a token already signed by that account keeps passing
`requireAuth` until it expires - stateless JWTs cannot be recalled one at a time, which is why
`JWT_SECRET` rotation is the documented kill switch for a whole deployment.

## Git — the GitHub API, not a git binary — owner: Toi
There is no git binary and no repository on the server: the backend speaks the GitHub REST API, which
is why the same code works from a browser tab and from a phone. **A GitHub token is not a CodePad
token.** It travels in its own header, `x-github-token`, for the duration of one request, and it is the
one credential in this project that the server never keeps: no collection holds it, no response repeats
it, it is never part of a URL (so it cannot reach an access log or a driver error), and it is never
inside the Flutter bundle. On the app side it is one field of one in-memory object (`app/lib/core/git.dart`):
checked against the same shape the server would accept before it is sent, reused for no other request, and
gone the moment the session is.

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/api/git/repos` | Bearer + `x-github-token` | – | 200 `{items:[{full_name,private,default_branch,pushed_at,can_push}]}` |
| GET | `/api/git/branches` | Bearer + `x-github-token` | `?repo=owner/name` | 200 `{repo,items:[{name,sha}]}` |
| POST | `/api/git/push` | Bearer + `x-github-token` | `{repo,branch?,dir?,message?,files:[{path,content}]}` | 200 `{repo,branch,created_branch,commit,url,files,characters}` |
| POST | `/api/git/import` | Bearer + `x-github-token` | `{repo,branch?}` | 200 `{repo,branch,name,files:[{path,language,content}],skipped:[{path,reason}],truncated}` |

`files` comes from the request, and that is the module rule rather than a shortcut: the git surface owns
no table, so it may not read the Editor's `projects` collection — and what reaches the repository is then
exactly the tree the student is looking at. The app saves before it pushes, so the two are the same text.
`import` answers with a tree instead of writing one: creating the project stays the Editor's job, so an
import gets the caller's own id, passes the same validation as any save, and hits the same 409 on a name
clash.

| Case | Answer |
|---|---|
| no `x-github-token` header | 400 `paste your github token first` |
| a token longer than 255 chars, or carrying a space or a newline | 400 — that is a header injection, not a token |
| `repo` that is not `owner/name` | 400 `give a repository as owner/name` — a pasted `https://github.com/o/r` is accepted and reduced to its name, any **other** host is refused |
| the only host ever dialed | `api.github.com`; a redirect from it is an error, because a client that follows redirects keeps sending the token |
| github says 401 | 401 `github does not accept that token` |
| the token cannot write that repository | 403, decided before a tree is built so nothing is paid for |
| the branch moved while the commit was being built | 409 `push again` — the ref update is sent with `force: false`, so CodePad can never bury a teammate's commit |
| over the push budget (`GIT_MAX_PUSH_FILES` 150 / `GIT_MAX_PUSH_CHARS` 1 500 000) | 413, measured locally |
| github trimmed the tree we sent (`truncated`) | 413 — a half-pushed repository is worse than one that was not pushed |
| a file path that climbs (`../`) | 400, and the whole push is refused rather than the file dropped |
| a repository file in a language the editor cannot open, or over `GIT_MAX_FILE_CHARS` (100 kB), or past `GIT_MAX_IMPORT_FILES` (60) | not downloaded at all, and listed in `skipped` with the reason |
| an import whose every file was skipped | 422 `that repository has no file codepad can open` |

A push is **one commit for the whole tree**: GitHub takes every file in a single `git/trees` call, so a
20-file project costs six calls, and the branch either advances with all of it or not at all. The
extension → language map on an import is the same one the app's project model uses (`.h` is C++ there,
so it is C++ here), and a decoded file containing a NUL is reported as binary instead of pasted into the
editor.

## Assistant — the server is the only thing that has the key — owner: Toi
The floating button in the editor asks CodePad, and CodePad asks Gemini. The Flutter app never holds a
Gemini key, never sees Google's URL, and cannot point the assistant at a model of its choosing: the key and
the model name come from `server/.env`, so the whole surface is three routes about one question.

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/api/ai/status` | Bearer | – | 200 `{enabled,model,kinds,per_hour,used,left,characters:{question,code}}` |
| GET | `/api/ai/models` | Bearer | – | 200 `{items:[{name,label}],current}` |
| POST | `/api/ai/answer` | Bearer | `{question,code?,language?,filename?,kind?}` (`kind` = `explain`\|`fix`\|`hint`\|`question`) | 200 `{answer,truncated,model,question_chars,code_chars,kind,per_hour,left}` |

`status` is the call the button makes before it lets anyone type: a server with no `GEMINI_API_KEY` answers
`enabled:false` once, in one place, instead of failing on the first question. `models` exists because
otherwise "which name goes in `GEMINI_MODEL`" is a guess and a wrong guess is a 502 a student cannot fix.
No screen calls it yet: it is there for whoever writes that line in `.env`.
The key travels in the `x-goog-api-key` **header** and never in a query string — a URL is what a log line
prints — and only `generativelanguage.googleapis.com` is ever dialed, on two fixed paths, with a redirect
refused rather than followed.

The default model was picked by **measurement on this machine, 2026-12-12**, through these very routes: a
two-line python question came back in **0.99 s** from `gemini-flash-lite-latest`, while the thinking alias
`gemini-flash-latest` took 37 s for a hint and 61 s for an explain. And `gemini-2.5-flash` answers **404 on
a call** although it appears in `/api/ai/models`, so that list narrows the guess about a name; it does not
settle it. An answer carries the concrete model that spoke (today the alias resolves to
`gemini-3.5-flash-lite`), because a slow reply has to be traceable to the alias that caused it.

| Case | Answer |
|---|---|
| no session | 401 |
| the hour is spent (`AI_MAX_PER_HOUR`, 15) | 429, decided **before** anything is dialed, so the budget holds whether or not a key is installed |
| a question that is not text / code that is not text | 400 `question must be text`, `code must be text` |
| question over 4 000, code over 30 000, prompt over 40 000 characters | 413 quoting the limit that was crossed |
| no key on this server | 503 `no assistant on this server yet: GEMINI_API_KEY is not set` |
| Google refuses the key or the request | 502 `the assistant key on this server was refused` (400/401/403), `no model of that name on this key` (404) |
| Google is rate limiting us | 429 |
| Google takes longer than `AI_FETCH_TIMEOUT_MS` (60 s) | 504 |
| the prompt was blocked | 422 naming the `blockReason`, lowercase |
| an empty answer | 502 `the assistant answered with nothing (safety / no text)` — a blank panel is never a success |
| unreadable JSON | 502 `the assistant returned something unreadable` |

`ai_calls` (the 14th collection) is a meter, not a transcript: it stores `user_id`, `kind`, `ok`, the
model, the **character counts** and `created_at`, and never the question or the code — the file is already
on Atlas under that account, and what a student asks belongs to them. A turn that never left the process
(400 / 413 / 503) is not charged; a turn that reached Google and failed still is, because it cost the key.
Rows older than a day are deleted on the way in, since a laptop-started server has no cron.

An answer longer than `AI_MAX_ANSWER_CHARS` (12 000) is cut and reported with `truncated:true`, as is a
`MAX_TOKENS` finish — half a sentence pasted into a buffer is worse than a visible "it stopped here". The
system instruction is what makes the advice runnable here at all: no `pip install`/`npm install`/`.jar`
(the sandbox has neither network nor package manager), Java is OpenJDK 8, a run has 5 seconds and stdin is
the only input channel, `html`/`css` are rendered and never run, and a `hint` is the next step rather than
the solution. Answers are asked for in the language the question was written in.

## Shared
| Method | Path | Auth | Success |
|---|---|---|---|
| GET | `/health` | – | 200 `{status:"ok"}` ✅ |
