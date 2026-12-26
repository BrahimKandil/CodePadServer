// Vercel serverless entrypoint for the CodePad Express backend.
// Reuses the MongoDB Atlas pool and one-time doc seed across warm invocations.
import { app } from '../src/app.js';
import { connect } from '../src/db.js';
import { ensureSeed as seedDocs } from '../src/routes/docs.js';

let ready = null;

function ensureReady() {
  if (!ready) {
    ready = (async () => {
      await connect();
      await seedDocs();
    })().catch((err) => {
      // Clear cached promise so a later request retries after a transient error.
      ready = null;
      throw err;
    });
  }
  return ready;
}

export default async function handler(req, res) {
  try {
    await ensureReady();
  } catch (err) {
    console.error('startup failed:', err.message);
    return res.status(503).json({ error: 'Database unavailable' });
  }
  return app(req, res);
}
