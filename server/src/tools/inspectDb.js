import { col, connect, close, COLLECTIONS } from '../db.js';
import { config } from '../config.js';

/// A read-only look at what the Atlas database actually holds, without a GUI
/// tool. `npm run db:inspect` prints every collection; `npm run db:inspect --
/// users 20` prints one collection with more documents.
///
/// Two things from the SQLite version are kept deliberately. Fields whose name
/// could belong to a credential are dropped by name, so nobody can paste a
/// terminal screenshot of a hash into a report by accident. And long text is
/// cut, because one `user_libs.files` entry is a whole package: tens of
/// thousands of characters of somebody's library.
///
/// Nothing here prints the connection string: a driver error can echo the URI,
/// so every message is scrubbed of anything shaped like `mongodb+srv://…`.

const SECRET_FIELD = /hash|token|secret|password|salt/i;
const MAX_CELL = 34;

const scrub = (msg) => String(msg).replace(/mongodb(?:\+srv)?:\/\/\S+/g, 'mongodb://<redacted>');

const cell = (value) => {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  text = text.replace(/\s+/g, ' ');
  return text.length > MAX_CELL ? `${text.slice(0, MAX_CELL - 1)}…` : text;
};

// Credential-shaped keys are removed from the document before anything else
// looks at it, so they can never reach the console even as a column header.
const safeEntries = (doc) => Object.entries(doc).filter(([key]) => !SECRET_FIELD.test(key));

async function printCollection(name, limit) {
  const total = await col(name).countDocuments({});
  // "Last N" the way the SQLite viewer meant it: highest ids first, which the
  // numeric `_id` from the counter sequence orders the same as the old rowid.
  const docs = await col(name).find({}).sort({ _id: -1 }).limit(limit).toArray();

  console.log(`\n${name} — ${total} row${total === 1 ? '' : 's'}${total > docs.length ? `, last ${docs.length}` : ''}`);
  if (!docs.length) return;

  const columns = [];
  const seen = new Set();
  for (const d of docs) for (const [key] of safeEntries(d)) {
    if (!seen.has(key)) { seen.add(key); columns.push(key); }
  }
  if (!columns.length) return console.log('  (every field is credential-shaped, nothing shown)');

  const widths = columns.map((h) => Math.max(h.length,
    ...docs.map((d) => cell(d[h]).length)));
  const line = (cells) => cells.map((c, i) => String(c).padEnd(widths[i])).join(' │ ');
  console.log('  ' + line(columns));
  for (const d of docs) console.log('  ' + line(columns.map((h) => cell(d[h]))));
}

async function main() {
  const [wanted, limitArg] = process.argv.slice(2);
  const limit = Math.min(Number(limitArg) || 5, 200);

  if (wanted && !COLLECTIONS.includes(wanted)) {
    console.error(`no collection "${wanted}" — known collections: ${COLLECTIONS.join(', ')}`);
    process.exit(1);
  }

  // connect() opens its own pool: this viewer never needs the HTTP server to run.
  await connect();

  // The database name is safe to print; the URI is not, so it never appears.
  console.log(`${config.dbName}  ·  ${COLLECTIONS.length} collections  ·  credential-shaped fields are never printed`);
  for (const name of (wanted ? [wanted] : COLLECTIONS)) await printCollection(name, limit);
}

try {
  await main();
} catch (e) {
  console.error(scrub(e && e.message ? e.message : String(e)));
  process.exitCode = 1;
} finally {
  await close().catch(() => {});
}
