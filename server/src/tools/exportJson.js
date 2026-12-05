import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db.js';
import { config } from '../config.js';

/// Dumps every table to one JSON file next to the database. Written before the
/// MongoDB migration because that migration is the one step of this project
/// with no undo: once the routes read Atlas, the only way back to this data is
/// a file like this one.
const TABLES = ['users', 'threads', 'replies', 'votes', 'executions', 'docs',
  'quizzes', 'quiz_attempts', 'projects', 'project_files', 'user_libs', 'lib_installs'];

const out = process.argv[2]
  || path.join(path.dirname(config.dbPath), `backup-${new Date().toISOString().slice(0, 10)}.json`);

const dump = {};
for (const t of TABLES) dump[t] = db.prepare(`SELECT * FROM ${t}`).all();
fs.writeFileSync(out, JSON.stringify({ exportedAt: new Date().toISOString(), tables: dump }, null, 1));

const counts = TABLES.map((t) => `${t}=${dump[t].length}`).join(' ');
console.log(`${out}`);
console.log(`${fs.statSync(out).size} bytes · ${counts}`);
