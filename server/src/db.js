import { MongoClient } from 'mongodb';
import { config } from './config.js';

// Everything the rest of the server knows about the database is in this file.
// Two properties drive its shape:
//
// 1. The cluster is in Frankfurt and the server runs on a laptop, so every
//    round trip costs tens of milliseconds. That is fine for a classroom, but
//    it means no call may be left synchronous by habit - hence `await`
//    everywhere and a single connection pool opened at boot.
// 2. The Flutter app reads `id` as an integer (`t['id'] as int`) and sorts on
//    `created_at` strings, so documents keep numeric ids from a counter and
//    timestamps in the exact `YYYY-MM-DD HH:MM:SS` form SQLite used to hand out.
//    Switching to ObjectId or Date would be a cleaner model and a broken client.
let client = null;
let database = null;
// Two boot paths can ask at once (the server and a test), and a second
// MongoClient would leak the first pool.
let opening = null;

export const COLLECTIONS = ['users', 'threads', 'replies', 'votes', 'executions',
  'docs', 'quiz_attempts', 'projects', 'user_libs', 'lib_installs',
  'shares', 'comments', 'ai_calls', 'counters'];

const INDEXES = [
  ['users', { username: 1 }, { unique: true }],
  ['users', { email: 1 }, { unique: true }],
  ['threads', { created_at: -1 }],
  ['replies', { thread_id: 1, created_at: 1 }],
  ['votes', { user_id: 1, thread_id: 1 }, { unique: true }],
  ['executions', { user_id: 1, created_at: -1 }],
  ['docs', { slug: 1 }, { unique: true }],
  ['quiz_attempts', { user_id: 1, doc_id: 1 }],
  ['projects', { owner_id: 1, name: 1 }, { unique: true }],
  ['user_libs', { user_id: 1, name: 1, language: 1 }, { unique: true }],
  ['user_libs', { user_id: 1, expires_at: -1 }],
  ['lib_installs', { user_id: 1, created_at: -1 }],
  // One invitation per (file, person): re-inviting a reader who already said no
  // updates that row instead of stacking a second notification.
  ['shares', { project_id: 1, path: 1, invitee_id: 1 }, { unique: true }],
  ['shares', { invitee_id: 1, status: 1 }],
  ['shares', { owner_id: 1, created_at: -1 }],
  // A comment thread is per file, not per invitation: three readers of the same
  // file argue in one place, and the owner reads that one list.
  ['comments', { project_id: 1, path: 1, created_at: 1 }],
  // The assistant's hourly budget is a count of one account's recent rows, and
  // `prune()` deletes the same window backwards, so both want this index.
  ['ai_calls', { user_id: 1, created_at: -1 }],
];

/// Opens the pool and creates the indexes. Called once, before the port is
/// bound, so a bad URI or a refused network fails at boot with a clear message
/// instead of on the first student request.
///
/// `database` exists for the test suite, which must never touch the database the
/// app writes to; production callers pass nothing and get `MONGODB_DB`.
export async function connect({ database: wanted = config.dbName } = {}) {
  if (database) return database;
  if (!opening) opening = open(wanted).finally(() => { opening = null; });
  return opening;
}

async function open(wanted) {
  if (!config.mongoUri) throw new Error('MONGODB_URI is not set - see server/.env');
  client = new MongoClient(config.mongoUri, {
    serverSelectionTimeoutMS: 15000,
    maxPoolSize: 10,
    appName: 'codepad-server',
  });
  await client.connect();
  database = client.db(wanted);
  // Seventeen index declarations against a cluster in Frankfurt cost about two
  // seconds one after the other, which is a boot the teacher notices.
  await Promise.all(INDEXES.map(([name, key, options]) =>
    database.collection(name).createIndexes([{ key, ...options }])));
  return database;
}

export async function close() {
  if (!client) return;
  await client.close();
  client = null;
  database = null;
}

function current() {
  if (!database) throw new Error('the database is not open yet - await connect() first');
  return database;
}

export function col(name) {
  return current().collection(name);
}

/// SQLite named its key `id`; Mongo calls it `_id`. Renaming on the way out
/// keeps every route's row shape - and therefore the whole Flutter client -
/// untouched, instead of scattering `doc._id` through the responses.
export function row(doc) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { id: _id, ...rest };
}

export const rows = (docs) => docs.map(row);

/// The other direction, for an insert built from a plain object.
export const doc = ({ id, ...rest }) => ({ _id: id, ...rest });

/// Atomic sequence per collection. `upsert` plus `$inc` is the one way to get a
/// gapless-ish integer id without a second round trip. `includeResultMetadata:
/// false` matters: without it this driver line hands back the raw
/// `{ value, lastErrorObject }` envelope and `doc.seq` is silently undefined.
export async function nextId(name) {
  const doc = await col('counters').findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after', includeResultMetadata: false },
  );
  return doc.seq;
}

/// Same string the old `datetime('now')` default produced, so responses and
/// lexicographic ordering survive the migration untouched.
export function nowStamp(at = new Date()) {
  return at.toISOString().slice(0, 19).replace('T', ' ');
}
