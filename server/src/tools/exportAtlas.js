import fs from 'node:fs';
import path from 'node:path';
import { col, close, connect, COLLECTIONS } from '../db.js';
import { config } from '../config.js';

/// Dumps the live Atlas database to one JSON file, and puts it back.
///
/// This exists because the old backup tool (`exportJson.js`) still reads the
/// SQLite file, and the database the app actually writes is Atlas now: without a
/// dump like this, a snapshot of the code restores the *program* but not the
/// class's accounts, projects and history.
///
/// Shape is deliberately verbatim - every document exactly as Atlas holds it,
/// `_id` included - so a restore is `deleteMany` + `insertMany` and needs no
/// conversion. That also means this file is **not** the SQLite backup shape and
/// `importMongo.js` will not read it; each tool understands one format only.
///
/// Usage:
///   node src/tools/exportAtlas.js [out.json]
///   node src/tools/exportAtlas.js --restore <file.json> --force
///
/// A driver error can echo the connection string, so nothing is printed raw.
const scrub = (msg) => String(msg).replace(/mongodb(?:\+srv)?:\/\/\S+/g, 'mongodb://<redacted>');
const die = (msg) => { console.error(scrub(msg)); process.exit(1); };

const defaultOut = () => path.resolve(
  process.cwd(), 'data', `atlas-${new Date().toISOString().slice(0, 10)}.json`,
);

async function dump(target) {
  const collections = {};
  let total = 0;
  // `counters` last: it is what keeps a restore from handing out a taken id, so it is
  // read after the data it has to stay above. A collection this build no longer knows
  // is skipped rather than killing the whole dump.
  const ordered = COLLECTIONS.filter((n) => n !== 'counters');
  ordered.push('counters');
  for (const name of ordered) {
    let docs;
    try {
      docs = await col(name).find({}).toArray();
    } catch (e) {
      if (e && e.codeName === 'NamespaceNotFound') {
        console.log(`${name}: not in this database, skipped`);
        continue;
      }
      throw e;
    }
    collections[name] = docs;
    total += docs.length;
    console.log(`${name}: ${docs.length}`);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify({
    exportedAt: new Date().toISOString(),
    database: config.dbName,
    collections,
  }, null, 1));
  console.log(`${total} documents -> ${target}`);
  console.log('this file holds password hashes: keep it off a shared drive');
}

async function restore(source) {
  if (!fs.existsSync(source)) die(`no backup at ${source}`);
  const payload = JSON.parse(fs.readFileSync(source, 'utf8'));
  if (!payload.collections) die(`${source} is not an exportAtlas file - it has no "collections"`);
  // The SQLite-era backup is one `--force` away from being fed here and emptied
  // twelve collections in the process, so the shape is checked before anything writes.
  if (payload.tables) die(`${source} is an exportJson (SQLite) backup - use npm run db:import for it`);

  const names = Object.keys(payload.collections);
  const unknown = names.filter((n) => !COLLECTIONS.includes(n));
  if (unknown.length) die(`the backup holds collections this server does not know: ${unknown.join(', ')}`);

  // Nothing is written until every document parses back with an id, because a
  // half-applied restore is worse than none.
  for (const n of names) {
    for (const d of payload.collections[n]) {
      if (d._id === undefined) die(`${n} has a document without _id - refusing to rewrite that collection`);
    }
  }

  console.log(`restoring "${payload.database}" (dumped ${payload.exportedAt}) into "${config.dbName}"`);
  for (const n of names) {
    await col(n).deleteMany({});
    const docs = payload.collections[n];
    if (docs.length) await col(n).insertMany(docs, { ordered: false });
    console.log(`${n}: ${docs.length} back`);
  }
  console.log('done - the server may keep old documents in memory until it restarts');
}

const argv = process.argv.slice(2);
const restoring = argv.includes('--restore');
const flags = new Set(argv.filter((a) => a.startsWith('--')));
const arg = argv.find((a) => !a.startsWith('--'));

if (restoring && !flags.has('--force')) {
  die('--restore empties and rewrites every collection in the live database; add --force to mean it');
}

try {
  await connect();
  if (restoring) {
    if (!arg) die('--restore needs the backup path');
    await restore(path.resolve(arg));
  } else {
    await dump(path.resolve(arg || defaultOut()));
  }
} catch (e) {
  die(e && e.message ? e.message : String(e));
} finally {
  await close().catch(() => {});
}
