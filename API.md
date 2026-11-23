# CodePad API contract (v0.1)

Base URL: `http://localhost:3000` (dev). All bodies JSON. Auth via `Authorization: Bearer <token>`.
Error shape (always): `{ "error": "<message>" }` with a proper HTTP status.

Rule: each module owns its routes + tables. Do not import another module's tables; reference by id only.
Status key: ✅ implemented · ⬜ planned (owner builds it).

## Auth / Users — owner: Toi ✅
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| POST | `/api/auth/register` | – | `{username,email,password}` | 201 `{token,user}` |
| POST | `/api/auth/login` | – | `{username,password}` (username or email) | 200 `{token,user}` |
| GET | `/api/auth/me` | Bearer | – | 200 `{user}` |
| DELETE | `/api/auth/me` | Bearer | – | 204 (cascade) ⬜ |

`user` = `{id,username,email,role}`. Roles: `student`, `admin`. 409 on duplicate, 401 bad creds, 400 validation.

## Execution — owner: Toi ⬜
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| POST | `/api/exec` | Bearer | `{language,filename,source}` | 200 `{stdout,stderr,exit_code}` |
| GET | `/api/exec/history` | Bearer | `?limit=` | 200 `{items:[...]}` |

`language` allowlist: `html`, `javascript`, `python`, `java`, `cpp`. HTML/JS may run client-side (WebView); the proxy is for python/java/cpp. Server forwards to Piston; key never leaves the server. 400 unsupported language, 502 sandbox down.

## Documentation — owner: Rim ⬜
| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/api/docs` | – | `?language=&q=` | 200 `{items:[{slug,language,title}]}` |
| GET | `/api/docs/:slug` | – | – | 200 `{slug,title,body,quizzes:[...]}` |
| POST | `/api/docs` | admin | `{slug,language,title,body}` | 201 |
| GET | `/api/docs/:slug/quiz` | – | – | 200 `{questions:[{id,question,options}]}` (no answers) |
| POST | `/api/docs/:slug/quiz/submit` | Bearer | `{answers:[index,...]}` | 200 `{score,total}` |

## Forum — owner: Oumaima ⬜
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
