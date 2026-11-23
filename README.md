# CodePad

Mobile code editor + learning app. **Front:** Flutter (Android + Windows). **Back:** Node + Express + SQLite.
4 standalone modules (Users, Editor, Execution, Documentation, Forum); each owns its screens + API routes + tables.

```
codepad/
  app/        Flutter front (lib/modules/<module>, lib/core)
  server/     Node back (src/routes/<module>, src/db.js)
  API.md      REST contract (freeze before parallel work)
  TASKS.md    WBS with owners + status
```

## Run the backend
```bash
cd server
cp .env.example .env        # then set JWT_SECRET
npm install
npm start                   # http://localhost:3000
```
Test: `curl http://localhost:3000/health`.
Node >= 18. SQLite file auto-created at `server/data/codepad.db`. No native build needed (better-sqlite3 prebuilt).

## Run the frontend
The Flutter CLI in the current Git Bash shell is broken (PowerShell missing from PATH).
**Use a normal PowerShell / Windows Terminal window** (Start menu), then:
```powershell
cd app
flutter create --platforms=android,windows .   # generates platform folders once
flutter pub get
flutter run -d windows        # or -d chrome for a quick look; Android needs the SDK
```
If `flutter` still complains about PowerShell, add `C:\Windows\System32\WindowsPowerShell\v1.0` to your PATH.
Android APK requires the Android SDK (`flutter doctor` must be green).

## Ownership
| Module | Front | Back | Owner |
|---|---|---|---|
| Users | ✅ screens | ✅ auth | Toi |
| Editor | ✅ | – (local) | Mayssem |
| Execution | ✅ | ✅ /api/exec | Toi |
| Documentation | ✅ | ✅ /api/docs | Rim |
| Forum | ✅ | ✅ /api/forum | Oumaima |

## Rules
- No cross-module imports; talk via the shell / API by id only.
- Never commit `.env`, `node_modules/`, `data/`, or build output (see .gitignore).
- Piston API key stays in `server/.env`, never in the Flutter app.
