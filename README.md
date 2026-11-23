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
  the account so a phone can pick up the laptop's work.
- **Execution**: python, javascript, java, c, cpp through a sandbox, plus multi-file projects bundled
  server-side; html/css render on the device.
- **Documentation**: 9 lessons with quizzes; tries and best score are stored per account.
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
Node >= 18. SQLite file auto-created at `server/data/codepad.db` (never committed). Docs and the
language list seed themselves on boot. Do not use `node --watch`: the SQLite journal inside the
project folder makes it restart forever.

## Run the frontend
```bash
cd app
flutter pub get
flutter test                                    # 80 tests
flutter run -d chrome                           # web
flutter run -d <phone or emulator>              # Android (needs ANDROID_SDK_ROOT)
```
Point the app at your machine if the backend is not on localhost:
```bash
flutter run -d chrome --dart-define=API_BASE=http://localhost:3000
flutter run -d android --dart-define=API_BASE=http://<PC-LAN-IP>:3000
```
(`10.0.2.2` is already the default for the Android emulator, and `localhost:3000` for web.)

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
- The sandbox has **no network**: `pip install`, Maven or apt anything is impossible there, and a
  submission's extra `files` are ignored, which is why multi-file projects are bundled as text.
- Java in the sandbox is OpenJDK 8 (no `record`, no `var`).
- Python 3 can only use the standard library, so `numpy`/`pandas` demos must be replaced.
- `!install <package>` therefore cannot be honoured by the server. The console says so plainly and
  lists what does work in the sandbox (standard library, sibling files of the project) instead of
  leaving a bare `ModuleNotFoundError`.
