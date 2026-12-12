# CodePad — task list (WBS)

Stack: Flutter (web + Android) front · Node+Express+MongoDB (Atlas M0) back · code runs in a Judge0 sandbox.
Owners: Toi / Mayssem / Rim / Oumaima.
`[x]` done and verified · `[~]` partially done · `[ ]` todo. Estimates in hours.

Everything below is marked against what actually works today, not against what was planned: a box is
`[x]` only when someone (or `flutter test`, or a curl against the running server) has seen it work.

## Phase 0 — Setup
- [x] S-01 Repo + `codepad/{app,server}` + `.gitignore` (Toi, 2)
- [x] S-02 Decide stack: Node+Express+SQLite (all, 1)
- [x] S-03 Server scaffold + `flutter create` for both platforms (Toi, 2)
- [ ] S-04 CI: `dart analyze` + `flutter test` + `node --test` on push (Toi, 3) — runs locally today
- [x] S-05 API contract `API.md`, kept in sync with the routes (Toi, 4)
- [~] S-06 `flutter doctor`: Android green (SDK + emulator + licenses), Windows needs Visual Studio (absent) → use web
- [x] S-07 Sandbox gate: runs queue behind `SANDBOX_MAX_INFLIGHT`, one per student, round-robin by
  student, transparent retry on 429/5xx, 504 when the wait is too long, queued run dropped when the
  student leaves + `GET /api/exec/queue` (9 `node --test` cases in `server/test/sandboxGate.test.js`)
- [x] S-08 Ephemeral per-account libraries: `POST /api/libs` fetches a pure-Python wheel or a
  CommonJS npm package (or the request's own `.java`/`.h`), keeps the source text in `user_libs` for
  that account only, and pastes it into the next Run; lease of `LIBS_IDLE_TTL_MINUTES` (120) from the
  last Run that used it, ceilings in packed characters, allowlist of hosts, honest 422/413/409/429;
  My libraries panel with `!install <package>` in the console (33 `node --test` cases + 14 Dart ones)

## Phase 1 — Backend core + Users (Toi)
- [x] B-01 Express + SQLite (WAL) + schema + /health (6)
- [x] B-02 JWT auth register/login/me + refresh (8)
- [x] B-03 Validation + error handling + CORS (4)
- [x] B-04 `.env.example` config, no secrets in repo, `ADMIN_USERNAMES` bootstrap (2)
- [x] U-01 Front auth + session that survives a reload + expired-token renewal (8)
- [~] U-02 Front profile edit + password change + admin roster (4); account deletion deliberately not exposed

## Phase 2 — Editor (Mayssem)
- [x] E-01 Folders + files + per-language templates (8)
- [x] E-02 Editor with syntax colouring for 5+ langs, caret-exact overlay, bundled mono font (12)
- [x] E-03 Autocomplete: language keywords, project symbols, sibling imports, html tags (10)
- [x] E-04 Persistence (shared_preferences) + unsaved-changes prompt + `stdin` per file (4)
- [x] E-05 Problems strip: unbalanced brackets, unknown names, missing modules before running
- [x] E-06 Project upload/download against `/api/projects` (device tree ⇄ account)
- [x] E-07 Console geometry: drag the grip to change its height, tap it to fold it; folded by
      default on a phone so the keyboard does not have to share the screen with the output (4)

## Phase 3 — Execution (Toi)
- [x] X-01 `/api/exec` proxy → Judge0, language allowlist, size limits, history (8)
- [x] X-02 History store + list + replay of the last run per file (4)
- [x] X-03 Front Run + console + `stdin` box for the languages that read input (8)
- [x] X-04 html/css rendered on the device: iframe on web, WebView on Android (APK builds with it)
- [~] X-05 Multi-file projects bundled server-side (python/java/cpp/c verified against the sandbox);
      Java is OpenJDK 8 there, and the sandbox has no network, so `!install` has no server-side path
- [ ] X-06 `!install <pkg>` as a real ephemeral install: needs Python on the device (Pyodide-style
      runtime in the WebView), an allowlist, visible progress (Toi + Mayssem, 16) — not started

## Phase 4 — Documentation (Rim)
- [x] D-01 `/api/docs` store + search + per-slug seeding on boot (4)
- [x] D-02 Original content for python, javascript, java, cpp, c, html, css + quizzes (20)
- [x] D-03 Front docs browser + search + "not runnable" note for dart/sql (8)
- [x] D-04 Front quiz engine + tries/best score stored per account (8)

## Phase 5 — Forum (Oumaima)
- [x] F-01 `/api/forum` threads + replies + votes + delete (10)
- [x] F-02 Front list/detail/composer with tags and snippet reference (10)
- [~] F-03 Front votes + tags; no moderation UI yet (admin role check is server-side) (6)

## Phase 6 — Integration (all)
- [x] I-01 Composition root + 5-tab nav shell + one shared api client (6)
- [x] I-02 Module isolation: no cross-module import; shared helpers live in `lib/core` only
- [~] I-03 Tests front↔back: 186 Dart tests with a stubbed transport (17 files) + 112 named
      `node --test` cases (7 test files: the git ones against a scripted GitHub, the assistant ones
      against a scripted Gemini) +
      manual curl of every endpoint; an automated end-to-end pass against a live
      server is still missing (6)
- [x] I-04 Bug bash: caret/stale-overlay crash, blur-closes-popup, phantom dirty, sign-out on reload,
      typing latency, and the caret landing a character or two off (the input layer inherited a
      letter spacing the painted layer never got — now pinned, and guarded by a test that measures
      both layers at 1× and 1.3× system font scale) (8)
- [x] I-05 Backend address chosen on the device (Users → server icon → Test / Use this address) and
      remembered, so a new IP means no rebuild; `--dart-define=API_BASE` stays as the built-in
      default only. Vercel was assessed and rejected for this backend — see README (6)

## Phase 7 — Delivery
- [~] L-01 Debug **and release** APKs built (release: 54,9 Mo vs 182 Mo, arm64+arm32+x86_64, same debug
      signing key so it installs over the debug one) + release web bundle; neither is signed with a real
      key and the release `applicationId` still points at a debug keystore (4)
- [ ] L-02 Report + per-module manual (each, 6)
- [ ] L-03 Rehearsal + backup video on a phone (all, 4)

## Phase 8 — Next (agreed 2026-12-02, cahier des charges §19)
- [ ] N-01 Shared remote: GitHub repository for the team, one branch per module, review before merge,
      `git push` at the end of every day. The local repository already has the history; only the
      remote and the habit are missing (Toi, 2)
- [ ] N-02 Automatic per-account sync: push the project a few seconds after the last keystroke, on
      file switch, on backgrounding and on reconnect; visible state `synced / pending / conflict`;
      never during a run, never a token, and the local copy wins until the server answers (Toi, 8)
- [ ] N-03 Conflict rule written down before N-02 ships: newest per file wins, server copy kept as a
      safety copy, the student is asked instead of being overwritten (Toi, 4)
- [ ] N-04 Public server address (tunnel or small container host) so the demo leaves the school Wi-Fi
      (Toi, 4)
- [ ] N-05 Judge0 API key: moves from 2 concurrent runs to a real quota; the queue is already in place
      so this is configuration, not code (Toi, 1)
- [ ] N-06 CI: `flutter analyze` + `flutter test` + `node --test` on push (= S-04, needs N-01) (2)
- [ ] N-07 Compiled libraries (numpy, pandas): needs a real runtime, Pyodide in the web page or the
      WebView, or a self-hosted sandbox. Out of scope until the graded part is safe (X-06, 16)
- [ ] N-08 Remainder of the editor + forum moderation UI (E-15 tabs, search/replace, F-03) (12)

## Phase 9 — Demandes du 5 décembre (6 points, decisions taken the same day)
- [x] R-01 Every tab refetches on each tap: `lib/core/tab_clock.dart` pulses the shell's destination,
      Forum / Docs / Run reload their own index, Editor deliberately has no index so an unsaved buffer
      can never be replaced by a background refresh. 7 tests, one of them tapping the real nav bar (6)
- [x] R-02 Two icons in the explorer root, gated on the connected account: `sync` asks the direction
      (send the tree to the server / take a project back from it) and refuses politely when signed out;
      `import` now takes several device files at once and never overwrites a local name (8)
- [x] R-03 Backend off SQLite onto MongoDB (decided 2026-12-05, done 2026-12-06). Atlas M0 holds
      13 collections; `src/db.js` is the only file that knows the driver exists (`mongodb@5.9.2`, pinned
      because newer lines declare Node >= 20). Three shape rules — integer ids from a `counters`
      collection, timestamps kept as `YYYY-MM-DD HH:MM:SS` strings, `quizzes`/`files` embedded and
      `_id` renamed back to `id` — are why the app needed **no** change: 131 Dart tests still pass.
      8 route/service/tool files rewritten, `test/libStore.test.js` ported, `test/api.test.js` added
      (17 cases: auth, admin, docs, forum, projects, libs, exec, 404); `npm test` 6 files green.
      Two Node-18 traps found on the way and fixed: Express 4 does not await an async handler, so one
      rejected Mongo query used to end the process (a guard in `src/app.js` forwards it to `next`), and
      `node:test` never runs a top-level `after`, so a suite that opens the pool hangs (each file now
      wraps its cases in one parent test using `t.after`). (24)
- [x] R-04 Admin who monitors and edits everything — delivered as both agreed surfaces: see `P-03`
      (server + the `/admin` page) and `P-04` (the in-app tab, only built when `role == admin`).
      Read/write of other users' docs, threads and projects lives on the page; the tab monitors and
      can reset a password or delete an account/project. (16)
- [ ] R-05 numpy for real: Pyodide inside the web build (decided 2026-12-05). Web only, ~35 MB on first
      load, and it also lifts the 2-run sandbox ceiling for Python/JS. Android keeps Judge0 (20)
- [ ] R-06 Git tab (6th destination) over the GitHub REST API with a per-account token: push the
      account project, list/fetch a repo, import a public repo as a project. No git binary, so it works
      from the browser and the phone (20)

## Phase 10 — Demandes du 12 décembre (partage, admin, git, assistant)
Delivered in two announced phases, so a broken share cannot block the demo:
**1 = P-01..P-04 (partage + admin), 2 = P-05..P-10 (git + assistant, then the rebuild).**
- [x] P-01 Share a **file**, not a project, as a reader. `server/src/routes/shares.js`: `POST /api/shares`
      invites by username **or** email (matched case-insensitively, no mail is ever sent, an unknown
      account is a 404), `GET /api/shares/inbox` is the bell (the unanswered invitation *is* the
      notification), `POST /api/shares/:id/answer` accepts or declines, `DELETE /api/shares/:id` revokes,
      `GET /api/shares/sent` shows the owner who said yes and how many notes they left, and
      `GET /api/shares/file` opens the file with `role` = `owner` | `reader`. A stranger gets a 404, never
      a 403, so the endpoint cannot be used to discover which projects exist. `projects.js` cascades the
      two new collections on delete; `GET /api/auth/lookup` feeds the picker with masked addresses
      (`ap…in@…tn`) and at most 8 rows. 13 `node --test` cases. The badge rule was settled on the server:
      `unread` counts the invitations that can still be **answered**, so a file the owner deleted after
      inviting stops lighting the bell instead of waiting forever (16)
- [x] P-02 Front of the share, done 2026-12-12. `lib/core/shares.dart` holds the inbox (one `ChangeNotifier`,
      a 60 s poll that only runs while a token exists) because the Editor reads it from two places and
      modules may not import each other; `lib/modules/editor/share_sheet.dart` is the whole UI: the share
      icon in the editor's top bar saves the buffer and pushes the project **before** opening the picker —
      so the sheet can print "readers open the copy that is on the account now" and mean it — the
      name/mail field suggesting accounts as the keystrokes land (debounced 300 ms, stale answers
      discarded, already-invited names dropped from the list), the list of readers with the count of notes
      each left and a revoke, the bell with its badge and Accept / Decline on each row, and the shared
      file itself: code + note threads, a line tap anchoring the next note, the owner's roster of readers,
      and thread controls that only appear where the server would accept them (author or owner closes,
      author, owner or admin deletes). An accepted file lands in the drawer under *Shared with me* as a
      **permission, not a copy**: never inserted into `_files`, so a reader cannot edit it or push it into
      their own account project. Adaptive: bottom sheet under 600 dp, centred dialog above it, code and
      notes side by side on a wide reader and a Code/Notes switch on a phone; the editor rebuilds its
      drawer from a signature of the unread count and the readable paths, so a poll that changes nothing
      cannot repaint the buffer being typed in. 19 new Dart tests (`app/test/shares_test.dart`), suite at
      150 (16)
- [x] P-03 Admin, server side (`R-04`), done 2026-12-12: `/api/admin/overview` (every total from
      `$group`/`countDocuments`, never a loop), `/api/admin/projects[/:id]` (any tree, with its readers and
      comments, plus admin delete that cascades the shares), `/api/admin/users/:id` (what one account
      owns), `POST /api/admin/users/:id/password` (a reset that can never read the old one), and
      `DELETE /api/admin/users/:id` (the one route that writes into every collection at once, because an
      orphan id breaks those lists). Content editing went to its owner module: `GET /api/docs/:slug/full`,
      `PUT`, `DELETE`, `PATCH /api/forum/threads/:id` (stamped `edited_at`), `DELETE /api/forum/replies/:id`.
      `GET /admin` is served by the backend itself: one HTML file in `src/adminPage.js`, token kept in a
      variable, every student string written with `textContent`. Found on the way and fixed: a JWT carries
      the role it was signed with for a **week**, so `isFreshAdmin` re-reads it for every admin call —
      without it, demoting or deleting an account would leave it in charge until its token expired
      (8 `node --test` cases). The page itself opens in a browser with an empty console; what has **not**
      been seen on screen is a dashboard full of rows, because nobody is an admin yet - it needs
      `ADMIN_USERNAMES=` in `server/.env` (16)
- [x] P-04 Admin, front side (`R-04`), done 2026-12-12: `app/lib/modules/admin/admin_screen.dart` is a
      **6th destination that only exists when the session says `role: 'admin'`**. The nav list is computed
      and admin is appended last, so `IndexedStack` index == destination index == the number each screen
      listens for on `tabClock` — the five tabs the module owners already had keep their positions, and a
      student's bar is unchanged. The shell listens to the same session the modules do: signing in as an
      admin adds the tab, signing out removes it and the selected index is clamped instead of pointing at
      a destination that vanished. Six labels do not fit 400 dp, so a crowded bar shows only the selected
      one. What the tab is for: the totals and the sandbox queue, the latest runs with who ran them, every
      account and **every project of the class** (not the caller's own), an account's inventory with a
      temporary-password reset and a delete that lists what it takes, and any student's file tree with its
      text folded behind a tap, its readers and its notes. Both writes confirm first, and the page reloads
      from the server afterwards rather than editing its own numbers. `kCodeFontFamily` moved to
      `lib/core/code_font.dart`, because the Editor paints code and this screen reads it and modules may
      not import each other. 14 Dart tests (`app/test/admin_tab_test.dart`), suite 164 (10)
- [x] P-05 Git, server side, done 2026-12-12: `server/src/routes/git.js` +
      `server/src/services/github.js` — `/api/git/repos`, `/branches`, `/push`, `/import` over the GitHub
      REST API. **No git binary and no repository on the server**, so the same code answers from a browser
      tab and from a phone. A push is **one commit for the whole tree** (GitHub takes every file in a
      single `git/trees` call: six calls for a 20-file project, and the branch advances with all of it or
      not at all), built on the branch tip and patched with `force: false`, so CodePad can never bury a
      teammate's commit - a branch that moved underneath us is a 409 that says *push again*. The token lives
      in its own `x-github-token` header for one request: this module **owns no collection**, the token is
      never part of a URL (so not in a log line or a driver error either), never echoed back in an answer,
      shape-checked before it is placed in an outbound header, and it is deliberately not the CodePad JWT -
      a GitHub credential must not ride inside a token replayed for a week. Only `api.github.com` is ever
      dialed, and a redirect from it is refused rather than followed, because a client that follows
      redirects keeps sending the token. A pasted `https://github.com/owner/repo` is accepted and reduced
      to `owner/name`; any other host, or a name with an extra segment, is a 400 before anything is sent.
      Budgets are measured locally (150 files / 1.5 M characters per push, 100 kB per imported file, 60
      files, 400 kB per import), a path that climbs (`../`) refuses the whole push instead of dropping one
      file, and GitHub trimming our tree (`truncated`) is a 413 - a repository that looks pushed and is not
      is worse than one never pushed. An import reads the recursive tree once, drops what the editor could
      not open **before** downloading it, decodes base64, calls a decoded file containing a NUL *binary*
      rather than pasting it, maps extensions with the same table as `project.dart` (`.h` is C++ in both),
      and returns a tree + a `skipped` list with a reason each - it does not create the project, because
      that belongs to the Editor module. 22 named cases in `server/test/git.test.js` against a scripted
      GitHub (nothing there dials the network or needs a token) + 1 route case in `api.test.js` proving the
      door: no session 401, no token 400, a bad name 400, and the account holding no copy of the credential
      afterwards (20)
- [x] P-06 Assistant, server side, done 2026-12-12: `server/src/routes/ai.js` +
      `server/src/services/gemini.js` — `GET /api/ai/status`, `GET /api/ai/models`,
      `POST /api/ai/answer`. The key is read from `server/.env` (`GEMINI_API_KEY`, with `GEMINI_MODEL`,
      default `gemini-flash-lite-latest`, see P-09) and travels **only** in the `x-goog-api-key` header of a call to
      `generativelanguage.googleapis.com`: never in a URL (a URL is what a log line prints), never in a
      response, never in the Flutter bundle. Only two fixed paths are ever dialed and a redirect is refused
      instead of followed, because a client that follows redirects keeps sending the key. The **model name
      comes from the environment, never from a request**, and is shape-checked before it is placed in a
      path - `/api/ai/models` exists so a wrong `GEMINI_MODEL` is a list to pick from rather than a 502 a
      student cannot fix. `status` is what the floating button reads before it lets anyone type: a server
      with no key says so once, in one place, instead of dying on the first question. The **budget is
      checked before the key** (`config.ai.perHour`, 15 an hour) and lives in `ai_calls`, the 14th
      collection, in the same spirit as the sandbox gate: a row is written only for a turn that actually
      left the process, so a too-long file (413), a wrong shape (400) or a keyless server (503) cost the
      student nothing, and a refused turn still counts. **The question and the code are never stored** - only
      their lengths, which is all a quota needs, because the file itself is already on Atlas under that
      account. Prompts are built here, not forwarded raw: a `// file (lang)` line, the code in a fence, the
      question, capped by `maxQuestionChars` / `maxCodeChars` / `maxPromptChars`; the system instruction
      tells the model the sandbox's real limits (no `pip install`, no `.jar`, OpenJDK 8, 5 s, stdin only),
      the student's own language, and *hint = next step, not the solution*. A refusal is reported as one
      (422 with the `blockReason`) and an empty answer names its `finishReason` rather than returning a
      blank panel; `MAX_TOKENS` sets `truncated`, and an answer longer than `maxAnswerChars` is cut and
      marked, because half a sentence pasted into a buffer is worse than a visible "it stopped here". Rows
      older than a day are pruned on the way in, not by a job nobody starts on a laptop. 14 named cases in
      `server/test/ai.test.js` against a scripted Gemini (no key, no network) + 1 route case in
      `api.test.js` for the door and the meter (12)
- [x] P-07 Assistant, front side, done 2026-12-12: `lib/core/assistant.dart` is the whole conversation
      (one in-memory `ChangeNotifier`: `status` read before anyone may type, one `ask`, a `spend()` that
      takes the remaining budget from the answer instead of a second round trip, and a 429 that re-reads
      `status` so the badge cannot disagree with the sheet). **Nothing of an exchange is written to disk** -
      not to `shared_preferences`, not to the project: a phone left unlocked in a classroom must not hand
      the next student somebody else's question. `lib/modules/editor/assistant_panel.dart` is the surface:
      a 52 px floating button the student **drags** anywhere in the editor and that remembers its place in
      a layout preference (`codepad.assistant.pos.v1`), clamped so it can never be pushed off screen and
      out of reach, because a fixed corner covers the line being typed, the problem strip or the run
      button. Its tooltip carries the hour's count, and the sheet opens on the file being edited: four
      intents (Explain / Fix it / Hint / Ask) instead of a blank box, the answer with Copy and *Insert the
      code*, and a refusal shown as one. Two decisions matter there: only a **fenced block** can be
      inserted (`extractCode` - prose pasted into a buffer produces a file that no longer compiles, while a
      block cut off by the token limit is still the code that was asked for), and the insert lands **at the
      caret** through the Editor's own `_insertFromAssistant`, leaving the buffer dirty - the assistant
      never saves behind the student's back, and never rewrites a file it was only asked about.
      `Assistant.start()` attaches the session listener from `main`, not from the constructor, so a test
      that only asks leaves no `Timer.periodic` behind. 13 Dart cases in
      `app/test/git_assistant_test.dart` (4 for `extractCode`, 9 for the button and its sheet) (10)
- [x] P-08 Git, front side, done 2026-12-12: `lib/core/git.dart` holds the credential and the four calls.
      `GitCredential` keeps the token in **one field of one in-memory object**, shape-checked
      (`^[A-Za-z0-9_.-]{1,255}$`) before it is accepted so a paste of a whole `https://github.com/...` page
      is refused on the spot, sent as `x-github-token` on that single request, and dropped the moment the
      session clears - so signing out takes it with it. It lives in `lib/core` because the Editor owns the
      UI and modules may not import each other, and the plumbing is shared with nothing else.
      `lib/modules/editor/git_sheet.dart` is the panel: token field, repository (typed, or picked from
      `GET /api/git/repos`, which marks what the token may actually write to), branch, optional subfolder,
      commit message, then *Push* and *Import*. The push saves the buffer first and sends the tree the
      student is looking at, each file as path + text only - no `language`, no `stdin`, no account id,
      because the repository is the student's, not CodePad's. A **409 is shown as a refusal, not retried**
      ("CodePad will not bury their work. Import the branch, or push again."), matching what the server
      promises. An import arrives as a result object rather than a mutation: the Editor replaces its own
      files, rebuilds the drawer, opens the first file, and says how many paths were left out and why.
      Adaptive like the share sheet - bottom sheet under 600 dp, centred window above. `presentPanel` /
      `panelHeader` were extracted into `lib/core/present.dart` from `share_sheet.dart` so the two sheets
      cannot drift apart. Found on the way and fixed: the new top-bar button reused
      `Icons.cloud_upload_outlined`, which is already *Save to account* - two identical icons meaning
      different things, and a `cloud_sync` test whose tap had become ambiguous; Git got
      `Icons.account_tree_outlined`. 12 Dart cases, including that the token never appears in a URL and
      that the text pushed is exactly the text on screen (12)
- [x] P-09 Assistant, live key installed and measured, 2026-12-12: the key went into `server/.env`
      (`GEMINI_API_KEY` + `GEMINI_MODEL`, both gitignored) and the backend was restarted to read it. Proved
      through its own routes, not against a fake: `/api/ai/status` answered `enabled:true`, one real question
      about a two-line python file came back in **0.99 s** in French with a fenced fix, and the meter moved
      `left 14 → 13` in `ai_calls`. Two findings changed the defaults: the thinking alias
      `gemini-flash-latest` took **37 s** for a hint and **61 s** for an explain — far past the 25 s window
      then configured, so every question would have been a 504 — and `gemini-2.5-flash`, which the model list
      advertises, answers **404 when called**, so the list narrows a name rather than proving it. The default
      is now `gemini-flash-lite-latest` (0.8-0.9 s here, and it caught the off-by-one in a bubble sort
      unprompted) with `AI_FETCH_TIMEOUT_MS` at 60 s so a heavier alias stays selectable. The refused turn is
      still charged, which is the documented rule: it reached Google and cost the key (10)
- [x] P-10 Final pass on the whole suite and the artifacts, 2026-12-12: `flutter analyze` 0 errors (5
      pre-existing infos), **186 Dart tests** and **112 named `node --test` cases** green, then the web bundle
      and both APKs rebuilt with `--dart-define=API_BASE=http://192.168.100.251:3000` — the lease had moved
      again (`.46 → .10 → .232 → .251`), which is the reason the address was verified **inside each produced
      file** rather than trusted from the build log: once in `main.dart.js`, once in `kernel_blob.bin`
      (alongside three compile-time-fallback `10.0.2.2`s that lose to the define), once in `libapp.so` and no
      emulator address at all, because release AOT drops the dead branch. The bundle is served on
      `http://127.0.0.1:8099` (or the PC's LAN address on 8099) so a phone can open the same artifact the PC is
      running. Still not checked on a device (2)


