import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from '../config.js';

/// A read-only look at what the server actually holds, without a GUI tool.
/// `npm run db:inspect` prints every table; `npm run db:inspect -- users 20`
/// prints one table with more rows.
///
/// Two things are deliberate. The columns that could leak a credential are
/// dropped by name, so nobody can paste a terminal screenshot of a hash into a
/// report by accident. And long text is cut, because one `user_libs.files` cell
/// is a whole package: tens of thousands of characters of somebody's library.

const SECRET_COLUMN = /hash|token|secret|password|salt/i;
const MAX_CELL = 34;

// A pure readonly open can be refused while the server holds the WAL. Falling
// back to read-write is still safe here because nothing in this file writes.
function open() {
  if (!fs.existsSync(config.dbPath)) {
    console.error(`no database at ${config.dbPath}`);
    console.error('the path is relative to the working directory: run this from the server folder');
    process.exit(1);
  }
  try {
    return new Database(config.dbPath, { readonly: true, fileMustExist: true });
  } catch {
    return new Database(config.dbPath);
  }
}

const cell = (value) => {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  text = text.replace(/\s+/g, ' ');
  return text.length > MAX_CELL ? `${text.slice(0, MAX_CELL - 1)}…` : text;
};

const columnsOf = (db, table) =>
  db.prepare(`PRAGMA table_info(${table})`).all()
    .map((c) => c.name).filter((name) => !SECRET_COLUMN.test(name));

function printTable(db, table, limit) {
  const columns = columnsOf(db, table);
  const total = db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
  const rows = db.prepare(`SELECT ${columns.map((c) => `"${c}"`).join(', ')} FROM ${table}
    ORDER BY rowid DESC LIMIT ?`).all(limit);

  const header = columns;
  const widths = header.map((h) => Math.max(h.length, ...rows.map((r) => cell(r[h]).length)));
  const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join(' │ ');

  console.log(`\n${table} — ${total} row${total === 1 ? '' : 's'}${total > rows.length ? `, last ${rows.length}` : ''}`);
  if (!columns.length) return console.log('  (every column is credential-shaped, nothing shown)');
  console.log('  ' + line(header));
  for (const r of rows) console.log('  ' + line(header.map((h) => cell(r[h]))));
}

const db = open();
const [wanted, limitArg] = process.argv.slice(2);
const limit = Math.min(Number(limitArg) || 5, 200);
const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table'
  AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map((t) => t.name);

if (wanted && !tables.includes(wanted)) {
  console.error(`no table "${wanted}" — known tables: ${tables.join(', ')}`);
  process.exit(1);
}

const size = fs.statSync(config.dbPath).size;
// In WAL mode the running server keeps the recent rows in the -wal file, so the
// main file alone under-reports the database and looks empty.
const wal = fs.existsSync(config.dbPath + '-wal') ? fs.statSync(config.dbPath + '-wal').size : 0;
console.log(`${path.basename(config.dbPath)}  ${(size / 1024).toFixed(0)} KB + ${(wal / 1024).toFixed(0)} KB wal` +
  `  ·  ${tables.length} tables  ·  credential-shaped columns are never printed`);
for (const t of (wanted ? [wanted] : tables)) printTable(db, t, limit);
db.close();
