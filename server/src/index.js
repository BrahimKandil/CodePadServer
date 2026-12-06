import { config } from './config.js';
import { connect } from './db.js';
import { app } from './app.js';
import { ensureSeed as seedDocs } from './routes/docs.js';

// The pool opens and the indexes are checked before the port is bound: a wrong
// URI or a refused network then fails at boot with a readable message instead
// of on a student's first request.
const start = async () => {
  await connect();
  await seedDocs();
  app.listen(config.port, () => {
    if (config.isDevSecret) console.warn('[warn] JWT_SECRET not set - using insecure dev default');
    console.log(`codepad-server listening on http://localhost:${config.port}`);
  });
};

start().catch((e) => {
  console.error(`startup failed: ${e.message}`);
  process.exit(1);
});
