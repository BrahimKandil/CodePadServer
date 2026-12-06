import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config.js';

/// Dumps every table to one JSON file next to the database. Written before the
/// MongoDB migration because that migration is the one step of this project
/// with no undo: once the routes read Atlas, the only way back to this data is
/// a file like this one.
///
/// It therefore keeps reading SQLITE, directly from the file with
/// better-sqlite3 in readonly mode - the app's data layer is MongoDB now and
/// must not be imported here. Nothing in this file writes.
const TABLES = ['users', 'threads', 'replies', 'votes', 'executions', 'docs',
  'quizzes', 'quiz_attempts', 'projects', 'project_files', 'user_libs', 'lib_installs'];

const out = process.argv[2]
  || path.join(path.dirname(config.dbPath), `backup-${new Date().toISOString().slice(0, 10)}.json`);

if (!fs.existsSync(config.dbPath)) {
  console.error(`no SQLite database at ${config.dbPath}`);
  console.error('the path is relative to the working directory: run this from the server folder');
  process.exit(1);
}

// A pure readonly open can be refused while the server holds a WAL that still
// needs recovery; the message says what to do instead of echoing a stack.
let db;
try {
  db = new Database(config.dbPath, { readonly: true, fileMustExist: true });
} catch (e) {
  console.error(`cannot open ${config.dbPath} readonly: ${e.message}`);
  console.error('if the server is running, stop it so the WAL is checkpointed, then retry');
  process.exit(1);
}

const dump = {};
for (const t of TABLES) dump[t] = db.prepare(`SELECT * FROM ${t}`).all();
db.close();
fs.writeFileSync(out, JSON.stringify({ exportedAt: new Date().toISOString(), tables: dump }, null, 1));

const counts = TABLES.map((t) => `${t}=${dump[t].length}`).join(' ');
console.log(`${out}`);
console.log(`${fs.statSync(out).size} bytes · ${counts}`);
