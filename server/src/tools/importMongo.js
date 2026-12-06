import fs from 'node:fs';
import path from 'node:path';
import { col, connect, close } from '../db.js';
import { config } from '../config.js';

/// Replays a JSON backup (see exportJson.js) into the MongoDB Atlas cluster.
/// This file is both the data migration and the rollback path, so it is written
/// for correctness first: every row keeps the numeric id it had in SQLite, the
/// `counters` collection is seeded above the imported maxima so the next
/// `nextId()` can never collide with imported data, and nothing is written until
/// the whole payload has been validated in memory.
///
/// Usage:
///   node src/tools/importMongo.js [path-to-backup.json] [--force]
/// With no path, the newest `data/backup-*.json` is used. Without `--force` the
/// import refuses to touch a database whose target collections already hold
/// documents; with it, exactly those collections are emptied and rewritten.

// The twelve SQLite tables from the backup. `quizzes` and `project_files` are
// read but never written as collections: their rows are folded into `docs` and
// `projects` respectively, which is the shape the converted routes read.
const TABLES = ['users', 'threads', 'replies', 'votes', 'executions', 'docs',
  'quizzes', 'quiz_attempts', 'projects', 'project_files', 'user_libs', 'lib_installs'];
// The collections this import actually fills.
const WRITTEN = ['users', 'threads', 'replies', 'votes', 'executions', 'docs',
  'quiz_attempts', 'projects', 'user_libs', 'lib_installs'];

// A driver error can echo the connection string; strip it from anything printed.
const scrub = (msg) => String(msg).replace(/mongodb(?:\+srv)?:\/\/\S+/g, 'mongodb://<redacted>');
const die = (msg) => { console.error(scrub(msg)); process.exit(1); };

function resolveBackupPath(argPath) {
  if (argPath) return path.resolve(argPath);
  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) die(`no data directory at ${dataDir} - pass the backup path explicitly`);
  const candidates = fs.readdirSync(dataDir)
    .filter((f) => /^backup-.*\.json$/.test(f))
    .map((f) => path.join(dataDir, f));
  if (!candidates.length) die('no data/backup-*.json found - pass the backup path explicitly');
  // Newest first: modification time, then the ISO date in the file name.
  candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs || b.localeCompare(a));
  return candidates[0];
}

/// SQLite's `id` becomes Mongo's `_id`, unchanged and still a number, so every
/// foreign key in the payload (author_id, thread_id, user_id, doc_id,
/// project_id, owner_id) keeps pointing at the same row after the import.
function toDoc(table, r) {
  if (!Number.isInteger(r.id) || r.id <= 0) die(`${table}: row without a numeric id: ${JSON.stringify(r).slice(0, 80)}`);
  const { id, ...rest } = r;
  return { _id: id, ...rest };
}

function parseJsonArray(raw, what) {
  let value;
  try { value = JSON.parse(raw); } catch { die(`${what} holds text that is not valid JSON: ${String(raw).slice(0, 60)}`); }
  if (!Array.isArray(value)) die(`${what} parsed to ${typeof value}, expected an array`);
  return value;
}

/// Builds the whole payload in memory before any write, so a malformed row
/// aborts the run with the collections left exactly as they were.
function build(tables) {
  const byTable = {};
  for (const t of TABLES) {
    if (!Array.isArray(tables[t])) die(`backup has no "${t}" array - refusing to guess its contents`);
    byTable[t] = tables[t].map((r) => toDoc(t, r));
  }

  // Referential checks against the backup's own id sets: a dangling reference
  // would import as a silently unreachable document.
  const ids = (t) => new Set(byTable[t].map((d) => d._id));
  const [userId, threadId, docId, projectId] = [ids('users'), ids('threads'), ids('docs'), ids('projects')];
  const check = (t, field, set) => byTable[t].forEach((d) => {
    if (!set.has(d[field])) die(`${t} #${d._id}: ${field}=${d[field]} has no row in the backup`);
  });
  check('threads', 'author_id', userId);
  check('replies', 'author_id', userId); check('replies', 'thread_id', threadId);
  check('votes', 'user_id', userId); check('votes', 'thread_id', threadId);
  check('executions', 'user_id', userId);
  check('quiz_attempts', 'user_id', userId); check('quiz_attempts', 'doc_id', docId);
  check('projects', 'owner_id', userId);
  check('user_libs', 'user_id', userId);
  check('lib_installs', 'user_id', userId);
  check('quizzes', 'doc_id', docId);
  check('project_files', 'project_id', projectId);

  // Fold 1: quizzes live embedded in their doc, as the routes now read them:
  // quizzes: [{question, options (real array), answer_index}], in quiz id order
  // because the submit endpoint scores answers positionally (ORDER BY id).
  const docsById = new Map(byTable.docs.map((d) => [d._id, d]));
  for (const d of docsById.values()) d.quizzes = [];
  for (const q of [...byTable.quizzes].sort((a, b) => a._id - b._id)) {
    docsById.get(q.doc_id).quizzes.push({
      question: q.question,
      options: parseJsonArray(q.options, `quiz #${q._id}.options`),
      answer_index: q.answer_index,
    });
  }

  // Fold 2: project files live embedded in the project, sorted by path
  // because the GET /:/:id route used to read them ORDER BY path. The old row id
  // and project_id are dropped by design: an embedded `_id` is legal in Mongo but
  // would be echoed to the app as an id of a file that no longer has one.
  const projectsById = new Map(byTable.projects.map((d) => [d._id, d]));
  for (const d of projectsById.values()) {
    d.folders = parseJsonArray(d.folders, `project #${d._id}.folders`);
    d.files = byTable.project_files
      .filter((f) => f.project_id === d._id)
      .sort((a, b) => String(a.path).localeCompare(String(b.path)))
      .map(({ _id, id, project_id, ...f }) => f);
  }

  // Fold 3: user_libs.files becomes the real [{path, text}] array.
  for (const d of byTable.user_libs) {
    d.files = parseJsonArray(d.files, `user_lib #${d._id}.files`);
    d.files.forEach((f, i) => {
      if (!f || typeof f.path !== 'string' || typeof f.text !== 'string') {
        die(`user_lib #${d._id}.files[${i}] is not a {path, text} object`);
      }
    });
  }

  return byTable;
}

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--force');
  const force = process.argv.includes('--force');
  const file = resolveBackupPath(args[0]);

  console.log(`backup file: ${file}`);
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { die(`cannot read ${file}: ${e.message}`); }
  const tables = parsed.tables || parsed; // exportJson writes {exportedAt, tables}
  if (parsed.exportedAt) console.log(`exported at: ${parsed.exportedAt}`);

  const byTable = build(tables);

  await connect();

  // Guard: never partially overwrite. Either every target is empty, or --force
  // clears exactly the targets first.
  const nonEmpty = [];
  for (const t of WRITTEN) {
    const n = await col(t).countDocuments({});
    if (n > 0) nonEmpty.push(`${t} (${n} docs)`);
  }
  if (nonEmpty.length) {
    if (!force) {
      die(`refusing to import: these collections already hold documents - ${nonEmpty.join(', ')}\n` +
        'rerun with --force to clear those collections and import over them');
    }
    for (const t of WRITTEN) await col(t).deleteMany({});
    console.log(`--force: cleared ${WRITTEN.join(', ')}`);
  }

  for (const t of WRITTEN) {
    if (byTable[t].length) await col(t).insertMany(byTable[t], { ordered: true });
  }

  // The one line that decides whether the next registration lands on top of an
  // imported user: counters._id = table, seq = highest _id imported (0 when the
  // table is empty), so nextId()'s $inc hands out max+1 and never a taken id.
  // $max instead of $set so a re-import can never move a sequence backwards.
  const maxSeq = Object.fromEntries(TABLES.map((t) =>
    [t, byTable[t].reduce((m, d) => Math.max(m, d._id), 0)]));
  for (const t of TABLES) {
    await col('counters').updateOne(
      { _id: t },
      { $max: { seq: maxSeq[t] } },
      { upsert: true },
    );
  }

  for (const t of TABLES) {
    const note = t === 'quizzes' ? ' (embedded in docs)'
      : t === 'project_files' ? ' (embedded in projects)' : '';
    console.log(`${t}: ${byTable[t].length} docs${note}`);
  }
  console.log(`counters: ${TABLES.length} sequences, max per table = ${
    TABLES.map((t) => `${t}:${maxSeq[t]}`).join(' ')}`);
  console.log(`done - wrote to database "${config.dbName}"`);
}

try {
  await main();
} catch (e) {
  die(e && e.message ? e.message : String(e));
} finally {
  await close().catch(() => {});
}
