# CodePad

Code editor + learning app. **Front:** Flutter (web + Android). **Back:** Node + Express + SQLite.
5 standalone modules (Users, Editor, Execution, Documentation, Forum); each owns its screens + API routes + tables.

```
codepad/
  app/        Flutter front (lib/modules/<module>, lib/core)
  server/     Node back (src/routes/<module>, src/db.js)
  API.md      REST contract (freeze before parallel work)
  TASKS.md    WBS with owners + status
```

## What it does
- **Editor**: folders + files, syntax colouring, autocomplete, real-time problem markers (brackets,
  unknown names, missing imports), per-file keyboard input (`stdin`), and a copy of the whole tree on
  the account so a phone can pick up the laptop's work. The console below it is the student's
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
cp .env.example .env        # then set JWT_SECRET and ADMIN_USERNAMES=<your username>
npm install
npm start                   # http://localhost:3000
```
Smoke test: `curl http://localhost:3000/health`.
Server tests: `npm test` (Node's own runner, no dependency).
Demo content for the Forum tab: `npm run seed:demo` adds 8 threads with replies and votes under four
student accounts (`sami`, `nour`, `yasmine`, `karim`, password `Demo1234!`). It is idempotent and never
runs on boot, so a graded database cannot gain fake posts by itself.
What the database holds: `npm run db:inspect` (or `npm run db:inspect -- users 20`) prints every table
from the file, read-only. Columns whose name looks like a credential are dropped and long text is cut,
so a terminal screenshot is safe to put in a report.
Node >= 18. SQLite file auto-created at `server/data/codepad.db` (never committed). Docs and the
language list seed themselves on boot. Do not use `node --watch`: the SQLite journal inside the
project folder makes it restart forever.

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

## Run the frontend
```bash
cd app
flutter pub get
flutter test                                    # 131 tests
flutter run -d chrome                           # web
flutter run -d <phone or emulator>              # Android (needs ANDROID_SDK_ROOT)
```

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
build: **Users tab → the server icon → type `192.168.100.10:3000` → Test → Use this address**. It is
remembered, applied to all five modules at once, and `Back to the built-in address` reverses it.

The built-in address, used only when nobody typed one, can still be set at build time:
```bash
flutter run -d chrome --dart-define=API_BASE=http://localhost:3000
flutter build apk --dart-define=API_BASE=http://<PC-LAN-IP>:3000
```
(`10.0.2.2` is the default for the Android emulator, `localhost:3000` for web.) The phone must be on
the same network as the PC, and Windows must let port 3000 in:
`New-NetFirewallRule -DisplayName "CodePad server 3000" -Direction Inbound -LocalPort 3000 -Protocol TCP -Action Allow`

### Hosting the backend
Vercel was looked at and rejected: this server keeps a SQLite file, loads `better-sqlite3` (a native
module), and waits on the sandbox for up to a minute. A serverless function has no persistent disk,
no native SQLite, and a 10 s ceiling on the free plan, so all three would have to be replaced
(hosted Postgres/Turso, a rewritten `db.js`, an asynchronous run endpoint). Difficulty 4/5, and it
trades a working demo for a migration. A container host that runs the Express app unchanged
(Fly.io, Railway, a cheap VPS) is the honest option if a public URL is needed; until then the app
talks to the LAN address, which the screen above already handles.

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
