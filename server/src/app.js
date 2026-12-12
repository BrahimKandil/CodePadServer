import express from 'express';
import cors from 'cors';
import authRouter from './routes/auth.js';
import execRouter from './routes/exec.js';
import docsRouter from './routes/docs.js';
import forumRouter from './routes/forum.js';
import projectsRouter from './routes/projects.js';
import libsRouter from './routes/libs.js';
import sharesRouter from './routes/shares.js';
import gitRouter from './routes/git.js';
import aiRouter from './routes/ai.js';
import adminRouter from './routes/admin.js';
import { adminHtml } from './adminPage.js';

/// Express 4 does not await a handler. With SQLite every query was synchronous,
/// so a broken one threw inside the handler and the error middleware answered
/// 500. Every route is async against MongoDB now, and an unhandled rejection
/// does something far worse than a 500: Node 18 exits the process, and the whole
/// class loses the server mid-exercise. Each handler is therefore wrapped so a
/// rejection - or a throw before the first await - is handed to `next`.
const guard = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out && typeof out.catch === 'function') out.catch(next);
  } catch (err) {
    next(err);
  }
};

const mount = (router) => {
  for (const layer of router.stack) {
    if (!layer.route) continue;
    for (const call of layer.route.stack) call.handle = guard(call.handle);
  }
  return router;
};

// The wiring lives apart from the boot so the API test can listen on a random
// port against a test database instead of starting a second real server.
export const app = express();
app.use(cors());
// A pushed project is the whole tree, and 1mb is not enough for a real one.
app.use(express.json({ limit: '4mb' }));

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'codepad-server' }));
app.use('/api/auth', mount(authRouter));
app.use('/api/exec', mount(execRouter));
app.use('/api/docs', mount(docsRouter));
app.use('/api/forum', mount(forumRouter));
app.use('/api/projects', mount(projectsRouter));
app.use('/api/libs', mount(libsRouter));
app.use('/api/shares', mount(sharesRouter));
app.use('/api/git', mount(gitRouter));
app.use('/api/ai', mount(aiRouter));
app.use('/api/admin', mount(adminRouter));
// `no-store` so a teacher who reloaded the page after a server change gets the
// new markup instead of the browser's copy - the same trap as a stale web bundle.
app.get('/admin', (req, res) => {
  res.set('content-type', 'text/html; charset=utf-8');
  res.set('cache-control', 'no-store');
  res.send(adminHtml);
});

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

export default app;
