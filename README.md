# CodePad

Code editor + learning app. **Front:** Flutter (web + Android). **Back:** Node + Express + MongoDB Atlas.
5 standalone modules (Users, Editor, Execution, Documentation, Forum); each owns its screens + API routes + collections.
The Admin surface is a 6th screen set with routes of its own (`/api/admin`) and **no collection**: it reads
the other modules through their totals and ids, never through their code.

```
codepad/
  app/        Flutter front (lib/modules/<module>, lib/core)
  server/     Node back (src/routes/<module>, src/db.js)
  API.md      REST contract (freeze before parallel work)
  TASKS.md    WBS with owners + status
```

## What it does
- **Editor**: folders + files, syntax colouring, autocomplete, real-time problem markers (brackets,
  unknown names, missing imports), per-file keyboard input (`stdin`), one file handed to a classmate as a
  **reader** with a bell and a note thread, and a copy of the whole tree on the account so a phone can
  pick up the laptop's work. Two more doors open from its top bar: **GitHub** (push the tree as one commit,
  or bring a repository in) and a **floating assistant** that reads the file being edited and can put its
  code block at the caret. The console below it is the student's
  choice: drag the grip to change its height, tap it to fold it away; on a phone it starts folded,
  because an output bar that eats a third of the screen leaves nothing to type in.
- **Execution**: python, javascript, java, c, cpp through a sandbox, plus multi-file projects bundled
  server-side; html/css render on the device.
- **Documentation**: 16 lessons with quizzes; tries and best score are stored per account.
- **Users**: register/login, profile editing, password change, admin roster.
- **Forum**: threads, replies, votes.

## Run the backend
```bash
cd server
cp .env.example .env        # then set MONGODB_URI, JWT_SECRET and ADMIN_USERNAMES=<your username>
                            # GEMINI_API_KEY is optional: without it the assistant says so and nothing
                            # else in the app changes
npm install
npm start                   # http://localhost:3000
```
Smoke test: `curl http://localhost:3000/health`.
Server tests: `npm test` (Node's own runner, 7 test files / 112 named cases). It needs the cluster
reachable: the server has no local database any more, so neither do its tests. The two suites that
write use their own databases (`codepad_test`, `codepad_api_test`) and clear themselves.
Demo content for the Forum tab: `npm run seed:demo` adds 8 threads with replies and votes under four
student accounts (`sami`, `nour`, `yasmine`, `karim`, password `Demo1234!`). It is idempotent and never
runs on boot, so a graded database cannot gain fake posts by itself.
What the database holds: `npm run db:inspect` (or `npm run db:inspect -- users 20`) prints every
collection from the cluster, read-only. Columns whose name looks like a credential are dropped and
long text is cut, so a terminal screenshot is safe to put in a report.
Node >= 18. Nothing is created on disk: `npm start` opens the Atlas pool, checks the indexes and only
then binds the port, so a wrong `MONGODB_URI` fails at boot with a readable message. The documentation
and the language list seed themselves on that first boot.

### Where the data lives
One cluster (MongoDB Atlas M0, AWS eu-central-1), one database (`codepad`), fourteen collections:
`users`, `threads`, `replies`, `votes`, `executions`, `docs`, `quiz_attempts`, `projects`,
`user_libs`, `lib_installs`, `shares`, `comments`, `ai_calls`, `counters`. `src/db.js` is the only file that knows
the driver exists.

Three rules keep the Flutter client untouched across the move off SQLite, and they are the reason the
app did not need a single line changed:
- **ids stay integers** — `_id` is a number handed out by the `counters` collection (`nextId()`), and
  `row()` renames it back to `id` on the way out, because the client does `t['id'] as int`;
- **timestamps stay strings** — `nowStamp()` writes exactly the `YYYY-MM-DD HH:MM:SS` text SQLite
  produced, so the existing sorts and the library lease still compare as text;
- **children are embedded, not joined** — a doc carries its `quizzes`, a project carries its `files`.
  What used to be `quizzes` and `project_files` tables are no longer collections, so a page and its
  questions come back in one round trip to Frankfurt instead of two.

The exception is the reader permission. `shares` and `comments` stay their own collections, keyed by
`(project_id, path)`, because a file inside a project has no id of its own and both sides have to ask
from the other direction — "who may read this file" and "what has this account been invited to". Copying
the list into the project document would mean the owner's save overwrites the readers' answers.

`ai_calls` is a meter, not a transcript: it counts the questions one account asked this hour and stores
their character counts, never the question or the code. The Git routes deliberately own no collection at
all — a push carries its own tree in the request and the credential arrives in a header for that one
request, so there is nothing for the server to keep.

`npm run db:export` reads the old SQLite file and writes `server/data/backup-<date>.json`;
`npm run db:import` replays that file into the cluster. It is how this data got into Atlas. For the data
as it lives **now**, `npm run db:atlas -- <file.json>` dumps all fourteen collections verbatim and
`npm run db:atlas -- --restore <file.json> --force` puts them back - the two formats are not
interchangeable, and the tool says so instead of emptying collections on a wrong file. Keep such a dump off
a shared drive: it holds bcrypt hashes, and this folder is inside OneDrive.
`mongodb@5.9.2` is pinned on purpose: newer driver lines declare Node >= 20 and crash at import
on this machine's Node 18.

### Runs wait their turn
Judge0 CE is free, keyless and shared with the whole world: it starts refusing submissions when too
many arrive at once, and one student hammering Run can starve a classroom. So `POST /api/exec` does not
call the sandbox directly — it goes through `server/src/services/sandboxGate.js`, which keeps
`SANDBOX_MAX_INFLIGHT` (2) submissions alive, never two for the same student, and picks the next one
round-robin **by student**. The HTTP request waits for its turn, so nothing changes in the app. A
sandbox 429/5xx is retried twice with a back-off; a wait longer than `SANDBOX_MAX_WAIT_MS` (60 s)
returns 504 *without* having sent anything; more than `SANDBOX_MAX_QUEUE` (30) waiting returns 503; a
student who leaves the page has their queued run dropped. `GET /api/exec/queue` shows the counters.

```bash
SANDBOX_MAX_INFLIGHT=1 SANDBOX_MAX_WAIT_MS=90000 npm start   # a slower network, a longer patience
```

### Libraries a student can borrow
`POST /api/libs` with `{language:"python",name:"tabulate"}` fetches the package from PyPI, keeps its
**source text** on that account only, and folds it into every later Run — a Python import hook for
`import tabulate`, a CommonJS loader for `require("ms")`. Nothing is installed on the server or on the
phone, the sandbox is still the only thing that executes code, and another account gets a plain
`ModuleNotFoundError` for the same import. Java and C/C++ take the files of the student's own project
instead of a registry, because a jar is bytecode and only text travels.

Each library is borrowed: it dies 2 h after the last Run that used it, the panel shows the minutes
left, and `/api/libs/:name/renew` adds them back. The ceilings exist because a submission is a single
string of at most 300 000 characters, so a package is paid for in characters, not in disk:

```bash
LIBS_IDLE_TTL_MINUTES=120 LIBS_MAX_PER_USER=5 \
LIBS_MAX_COST_PER_PACKAGE=120000 LIBS_MAX_COST_PER_USER=150000 \
LIBS_MAX_DEPS=8 LIBS_MAX_INSTALLS_PER_HOUR=10 npm start
```

The app exposes it as the `!install <package>` command line in the console header (My libraries).

### One file, read by somebody else
The editor's top bar shares a **file**, not a project: `POST /api/shares` invites an account by username
or email, and the invitation is stored as a `(project_id, path)` row. Nothing is mailed and nothing is
pushed — the row is the notification, so the app's bell reads `GET /api/shares/inbox` and its badge is
the number still waiting for an answer. Accepting turns the file into a **reader** copy: the same text,
no write path back (`PUT /api/projects/:id` still refuses anyone but the owner), plus comments the owner
sees. A stranger asking for a file they were never invited to gets a 404 rather than a 403, so no route
here can be walked to discover which projects exist. `GET /api/auth/lookup` feeds the picker, and answers
with `sa…i.b@…tn` instead of an address: an invitation endpoint that doubled as a directory of the class
would not belong in a school app.

On the phone and on the laptop the feature is three things the student already knows how to tap. The
**share icon** in the editor's top bar opens the picker for the file on screen — it saves the buffer and
pushes the project first, so "readers open what is on the account now" is a sentence the app is allowed
to print. Typing a name or an address suggests accounts as the keystrokes land, and a name already
invited disappears from the list. The **bell** lists what is waiting, with Accept and Decline on the row,
and an accepted file appears in the drawer under *Shared with me* — read-only, never merged into the
student's own tree, because a copy inside `_files` could be edited and pushed to someone else's account.
Opening one gives the code and the notes: on a wide screen side by side, on a phone a Code/Notes switch,
and tapping a line of code anchors the next note to it (tap it again to let go, and the composer always
shows whether it will say "line 12" or "whole file"). The owner sees the roster of readers and can close a
thread a reader raised; the controls shown are exactly the ones the server would accept, so no button is
offered that would answer 403.

Both popups are one widget drawn two ways: `showModalBottomSheet` under 600 dp, a centred `Dialog` above
it, the same rule the rest of the app follows. The inbox polls once a minute **only while a token
exists**, and the editor rebuilds its drawer from a signature of the unread count and the readable paths,
so a poll that changes nothing never repaints the buffer the student is typing in.


### Who watches the class
`ADMIN_USERNAMES` in `server/.env` is the only way an account becomes an admin, and the role is re-read
from the database on every admin call — demoting someone takes their powers back on the next request
instead of on the next week. Two surfaces use it, deliberately split:

- **the in-app Admin tab** (`app/lib/modules/admin/`) appears as a sixth destination **only when the
  signed-in session says `role: 'admin'`**, and it is appended last so the other five tabs keep their
  index — which matters because a tab's index is how it hears the reload pulse. The nav bar listens to
  the same session the modules do, so signing in as an admin adds the tab without a restart, and signing
  out takes it away instead of stranding the screen on a destination that no longer exists. On a phone six
  labels do not fit, so only the selected one is written out.
- **`http://<server>:3000/admin`**, a page the backend serves itself: no build, no baked address, and
  room for the things a phone screen has no business doing — writing a lesson, editing a forum post.

What only the tab can do is be there when the teacher has no laptop: the totals (accounts, projects,
files, runs and failures, quiz tries, invitations waiting, live library leases, sandbox queue), the latest
runs with who ran them and whether they failed, every account and **every project in the class** (not the
caller's own), an account's whole inventory with a temporary-password reset and a deletion that names
every project and post it will take, and any student's file tree with its text, its readers and its
notes. Both destructive actions ask for confirmation first, and the page reloads from the server after one
rather than editing its own numbers, because a monitor a teacher cannot quote is worse than no monitor.
A student who reaches the tab anyway — demoted while the app was open — sees the server's own refusal,
not an empty dashboard.

### Out to GitHub, and back
The tree icon in the editor's top bar opens one panel that both leaves and arrives.

**Push** sends what is on screen, not what was last saved: the buffer is written first, then every file
goes out as a path and its text — no `language`, no `stdin`, no account id, because the repository belongs
to the student and not to CodePad. It becomes **one commit for the whole tree**, built on the branch tip
and patched with `force: false`, so a branch that moved underneath the push is refused with a message that
says *import the branch, or push again* rather than quietly burying a teammate's work.

**Import** reads a branch once and answers with a tree plus a list of what was left out and why (an image,
a 4 MB vendor file, a format the editor cannot open). It does not create a project: the Editor takes the
files through its own validation, so an import collides with existing work the same way a save does.

There is **no git binary and no repository on the server**, and CodePad stores no GitHub token: the panel
keeps it in one in-memory field for the length of the session, checks its shape before accepting the paste,
sends it in an `x-github-token` header on that single request, and drops it the moment the account signs
out. Because it never rides in a URL, it never reaches an access log, a browser history or an error
message either — and the server refuses to follow a redirect rather than keep sending a credential to
wherever it points. A personal token only needs the `repo` scope; a fine-grained one needs Contents: Read
(and Write to push).

### The floating assistant
`GEMINI_API_KEY` in `server/.env` turns a 52 px button on the editor into a question box about the file
being edited, with four intents — Explain, Fix it, Hint, Ask — because a learner who is offered a blank
field asks for the answer, and one who is offered a hint gets the next step.

The app never speaks to Google. It reads `GET /api/ai/status` before it lets anyone type, so a server
without a key says so once, in one place, instead of failing on the first question; a question then goes to
CodePad, which builds the prompt and holds the key. The model (`GEMINI_MODEL`, default
`gemini-flash-lite-latest`) was chosen by the clock: the same question took 0.9 s there and 37-61 s on the
thinking alias, and a learner who waits a minute for a hint closes the tab.
The budget (`AI_MAX_PER_HOUR`, 15) is the server's, and
when it runs out the sheet says so in a sentence and re-reads the count, so the badge on the button cannot
disagree with what was just refused.

Two rules keep it a study tool rather than a rewrite machine:

- **only a fenced code block can enter the buffer**, and it lands at the caret. Prose pasted into a file
  produces something that no longer compiles, and the assistant never touches the disk: the buffer is left
  dirty, so the student sees exactly what arrived and saves it themselves.
- **nothing of the conversation is stored anywhere on the phone** — not in preferences, not in the project.
  A server-side row records that a turn happened and how long the two texts were, never their content, since
  the code is already on the account.

The button is draggable and remembers its place, because the editor is the one screen where the space
matters: any fixed corner covers a line of code, the problem strip or the run button.

## Run the frontend
```bash
cd app
flutter pub get
flutter test                                    # 186 tests
flutter run -d chrome                           # web
flutter run -d <phone or emulator>              # Android (needs ANDROID_SDK_ROOT)
```
Both APKs and the web bundle are built with `--dart-define=API_BASE=http://<PC-LAN-IP>:3000`, and the
address is then **read back out of the produced file** (`kernel_blob.bin` for the debug APK,
`libapp.so` for the release one, `main.dart.js` for web) - a build that exits 0 does not prove the
define reached it.

### A tab that stays fresh, and the two hand-off icons
The nav bar keeps every screen mounted, so Forum, Docs and Run now re-read the server
on **each tap**: they listen to one pulse emitted by `lib/core/tab_clock.dart`, and a
thread posted from another phone shows up on the second tap. Tapping the tab you are
already on counts too - that is the gesture a student uses to ask "any answer yet?".
Editor is deliberately the one tab with no reload: an unsaved buffer is worth more than
a refresh.

In the explorer root, two icons do the hand-off and both look at who is connected:
**sync** asks the direction (send this project to the account, or take one of the
account's projects back), **import** adds files from this device - several at a time, and
a name that already exists is renamed rather than overwritten. With no account signed in,
sync says so instead of failing on a server error.

### Which backend the app talks to
The address is chosen **on the device**, so a new Wi-Fi or a new DHCP lease no longer means a new
build: **Users tab → the server icon → type `192.168.100.251:3000` → Test → Use this address**. It is
remembered, applied to all five modules at once, and `Back to the built-in address` reverses it.
(That number is an example, and it will be wrong by the time you read it: this PC's lease has moved
four times - `.46`, `.10`, `.232`, `.251` - which is exactly why the screen exists. Re-read it with
`Get-NetIPAddress -AddressFamily IPv4`, ignoring the `VMnet`/`vEthernet` adapters.)

The built-in address, used only when nobody typed one, can still be set at build time:
```bash
flutter run -d chrome --dart-define=API_BASE=http://localhost:3000
flutter build apk --dart-define=API_BASE=http://<PC-LAN-IP>:3000
```
(`10.0.2.2` is the default for the Android emulator, `localhost:3000` for web.) The phone must be on
the same network as the PC, and Windows must let port 3000 in:
`New-NetFirewallRule -DisplayName "CodePad server 3000" -Direction Inbound -LocalPort 3000 -Protocol TCP -Action Allow`

### Hosting the backend
The database is already public (Atlas), so a phone anywhere can reach the data - what still runs on
this PC is the Express process. Vercel was looked at and rejected: a serverless function is cold
started per request, so the sandbox gate (which keeps 2 runs in flight *for the whole process*)
would restart with every student, and the free plan stops a function at 10 s while a queued run may
wait a minute. `db:export` also loads `better-sqlite3`, a native module. Fixing that means an
asynchronous run endpoint (submit, return an id, poll) - difficulty 4/5, and it trades a working demo
for a rewrite. A host that runs the Express app unchanged (Fly.io, Railway, a cheap VPS) is the honest
option if a public URL is needed; until then the app talks to the LAN address, which the screen above
already handles.

On this PC the Git Bash copy of `flutter` fails with `'PowerShell.exe' is not recognized`. Either use
a normal PowerShell window, or call the cached tool directly:
```bash
export FLUTTER_ROOT=/e/flutter
/e/flutter/bin/cache/dart-sdk/bin/dart.exe /e/flutter/bin/cache/flutter_tools.snapshot test
```
Windows desktop builds need Visual Studio, which is not installed here — use web or Android.

## Ownership
| Module | Front | Back | Owner |
|---|---|---|---|
| Users | ✅ | ✅ `/api/auth` | Toi |
| Editor | ✅ | ✅ `/api/projects` | Mayssem |
| Execution | ✅ | ✅ `/api/exec` | Toi |
| Documentation | ✅ | ✅ `/api/docs` | Rim |
| Forum | ✅ | ✅ `/api/forum` | Oumaima |
| Admin (cross-module, role-gated) | ✅ app tab + `/admin` page | ✅ `/api/admin` | Toi |
| Sharing (an Editor surface, a route of its own) | ✅ share sheet + bell + reader view | ✅ `/api/shares` | Toi |
| Git (an Editor surface, no table) | ✅ panel in `lib/core/git.dart` | ✅ `/api/git` | Toi |
| Assistant (an Editor surface, no key on the app) | ✅ floating button + sheet | ✅ `/api/ai` | Toi |

## Rules
- No cross-module imports; talk through `lib/core` or the API by id only.
- Never commit `.env`, `node_modules/`, `server/data/`, or build output (see .gitignore).
- The sandbox URL and key stay on the server, never in the Flutter app.
- User code only ever runs inside the sandbox — never on the machine hosting the server.

## Known limits (measured, not guessed)
- The sandbox has **no network**: `pip install`, Maven or apt anything is impossible *there*, and a
  submission's extra `files` are ignored, which is why multi-file projects are bundled as text.
- Java in the sandbox is OpenJDK 8 (no `record`, no `var`).
- A library is therefore source text, never a real install: a package that needs a compiler
  (`numpy`, `pandas`) is refused with an explanation, and so is a `.jar`, which is bytecode.
- `!install <package>` works for pure-Python wheels and CommonJS npm packages, and for your own
  `.java` / `.h` files. `underscore`-style ES-module-only packages and anything bigger than the
  character budget are not reachable, and the panel says so before wasting the run.
- The assistant has answered once for real — **from the backend, not from the app**: a two-line python
  question came back in 0.99 s and the hourly meter moved. The Git panel has never landed a commit on
  GitHub, and neither surface has been driven from a phone. The Dart tests run against scripted answers, so
  they prove what leaves the phone (one header, one commit, the exact buffer) but not what GitHub replies.
- None of this batch has been seen on a phone screen. The web build is rebuilt at the end of the phase, and
  the editor's layout on a 400 dp device (floating button over the problem strip) still needs a look.
