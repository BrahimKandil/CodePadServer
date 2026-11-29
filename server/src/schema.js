/// The whole schema, in one string, so a test can build the same database the
/// server builds without copying the DDL and drifting from it.
export const schema = `
CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  username      TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'student',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS threads (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  tags       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS replies (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id  INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  author_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS votes (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  value     INTEGER NOT NULL CHECK (value IN (-1, 1)),
  UNIQUE (user_id, thread_id)
);

CREATE TABLE IF NOT EXISTS executions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  language   TEXT NOT NULL,
  filename   TEXT NOT NULL,
  source     TEXT NOT NULL,
  stdout     TEXT NOT NULL DEFAULT '',
  stderr     TEXT NOT NULL DEFAULT '',
  exit_code  INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS docs (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  slug     TEXT NOT NULL UNIQUE,
  language TEXT NOT NULL,
  title    TEXT NOT NULL,
  body     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quizzes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id       INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  question     TEXT NOT NULL,
  options      TEXT NOT NULL,
  answer_index INTEGER NOT NULL
);

-- One row per try. "Quizzes with progress" cannot be served from a single
-- submit response: the score has to outlive the request to be worth showing.
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_id     INTEGER NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  score      INTEGER NOT NULL,
  total      INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS quiz_attempts_user_doc
  ON quiz_attempts (user_id, doc_id);

-- A project is the whole tree the editor holds, not one file: the sandbox can
-- only run a bundle, so a partial save would be a project nobody can execute.
CREATE TABLE IF NOT EXISTS projects (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  folders    TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (owner_id, name)
);

CREATE TABLE IF NOT EXISTS project_files (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id   INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path         TEXT NOT NULL,
  language     TEXT NOT NULL,
  content      TEXT NOT NULL,
  stdin        TEXT NOT NULL DEFAULT '',
  updated_at   TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (project_id, path)
);

-- A library is borrowed, never owned: it is the text of a package that only
-- exists for the account that asked for it, and it dies 2 h after the last Run
-- that used it. The files column is the whole package as [{ path, text }],
-- because the sandbox is handed one source string and the only way in is text.
CREATE TABLE IF NOT EXISTS user_libs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  version      TEXT NOT NULL,
  language     TEXT NOT NULL,
  files        TEXT NOT NULL,
  bytes        INTEGER NOT NULL DEFAULT 0,
  installed_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at   TEXT NOT NULL,
  UNIQUE (user_id, name, language)
);

CREATE INDEX IF NOT EXISTS user_libs_user_expiry
  ON user_libs (user_id, expires_at);

-- Not derivable from user_libs: an upsert overwrites the row, so the lease alone
-- cannot tell that the same package was installed twenty times this hour.
CREATE TABLE IF NOT EXISTS lib_installs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS lib_installs_user_time
  ON lib_installs (user_id, created_at);
`;
