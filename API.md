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
| POST | `/api/auth/password` | Bearer | `{current,password}` | 200 `{ok:true}` |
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
notification, which is why `GET /api/shares/inbox` also returns `unread` (the count of `invited`) for the
bell badge, and why one call answers both "what am I being asked" and "what can I already open".

| Case | Answer |
|---|---|
| `to` matches no account | 404 — an address with no account here has nowhere to be delivered |
| inviting yourself | 400 — you already own that file |
| re-inviting an accepted reader | 200 `{note:"already a reader"}`, no duplicate row |
| re-inviting a declined one | 200 `{note:"invitation sent again"}` — the row is re-armed, not appended |
| the file, or the whole project, is not yours | 404, not 403, so the endpoint cannot enumerate projects |
| a reader who was revoked, or who declined | 404 on `GET /api/shares/file` |
| the owner deleted the file after inviting | the invitation still lists, with `available:false` |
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

## Shared
| Method | Path | Auth | Success |
|---|---|---|---|
| GET | `/health` | – | 200 `{status:"ok"}` ✅ |
