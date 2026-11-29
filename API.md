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
inside the sandbox, so nothing can be installed there.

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
