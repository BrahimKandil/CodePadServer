# CodePad — task list (WBS)

Stack: Flutter (Android+Windows) front · Node+Express+SQLite back. Owners: Toi / Mayssem / Rim / Oumaima.
`[x]` done · `[ ]` todo. Estimates in hours. Critical path: S-05 → B-01/B-02 → X-01 → I-01/I-03.

## Phase 0 — Setup
- [x] S-01 Repo + `codepad/{app,server}` + branches (Toi, 2)
- [x] S-02 Decide stack: Node+Express+SQLite (all, 1)
- [x] S-03 Server scaffold (Toi, 2) · [ ] Flutter `flutter create` (blocked: Flutter CLI, see README)
- [ ] S-04 CI: dart format/analyze/test + node lint/test (Toi, 3)
- [x] S-05 API contract `API.md` (Toi, 4)
- [ ] S-06 `flutter doctor` Android+Windows green (Toi, 2)

## Phase 1 — Backend core + Users (Toi)
- [x] B-01 Express + SQLite + schema + /health (6)
- [x] B-02 JWT auth register/login/me (8)
- [x] B-03 Validation + error handling + CORS (4)
- [x] B-04 .env config, no secrets in repo (2)
- [ ] U-01 Front auth screens + session + role guard (8)
- [ ] U-02 Front profile + account deletion (4)

## Phase 2 — Editor (Mayssem, front)
- [ ] E-01 File manager + mono-file templates (8)
- [ ] E-02 Editor + syntax highlight 4 langs (12)
- [ ] E-03 Autocomplete / type-ahead (10)
- [ ] E-04 Local persistence (drift) + unsaved indicator (4)

## Phase 3 — Execution (Toi)
- [ ] X-01 /api/exec proxy → Piston, allowlist, timeout (8)
- [ ] X-02 History store + list (4)
- [ ] X-03 Front Run active file + console (8)
- [ ] X-04 WebView HTML/JS; proxy py/java/cpp (8)
- [ ] X-05 Front history + re-run (4)

## Phase 4 — Documentation (Rim)
- [ ] D-01 /api/docs store + search (4)
- [ ] D-02 Original content 4 langs + quizzes (20)
- [ ] D-03 Front docs browser + search + editor link (8)
- [ ] D-04 Front quiz engine + progress (8)

## Phase 5 — Forum (Oumaima)
- [ ] F-01 /api/forum CRUD + votes + moderation (10)
- [ ] F-02 Front list/detail/composer w/ snippet (10)
- [ ] F-03 Front votes + tags + admin UI (6)

## Phase 6 — Integration (all)
- [ ] I-01 Composition root + nav shell + ports (Toi, 6)
- [ ] I-02 Isolation proofs per module (each, 4)
- [ ] I-03 Integration tests front↔back (Toi, 6)
- [ ] I-04 Bug bash + perf (all, 8)

## Phase 7 — Delivery
- [ ] L-01 APK release + Windows build (Toi, 4)
- [ ] L-02 Report + manual (each, 6)
- [ ] L-03 Rehearsal + backup video (all, 4)
