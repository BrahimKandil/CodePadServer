import express from 'express';
import cors from 'cors';
import { config } from './config.js';
import './db.js';
import authRouter from './routes/auth.js';
import execRouter from './routes/exec.js';
import docsRouter from './routes/docs.js';
import forumRouter from './routes/forum.js';
import projectsRouter from './routes/projects.js';
import libsRouter from './routes/libs.js';

const app = express();
app.use(cors());
// A pushed project is the whole tree, and 1mb is not enough for a real one.
app.use(express.json({ limit: '4mb' }));

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'codepad-server' }));
app.use('/api/auth', authRouter);
app.use('/api/exec', execRouter);
app.use('/api/docs', docsRouter);
app.use('/api/forum', forumRouter);
app.use('/api/projects', projectsRouter);
app.use('/api/libs', libsRouter);

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(config.port, () => {
  if (config.isDevSecret) console.warn('[warn] JWT_SECRET not set - using insecure dev default');
  console.log(`codepad-server listening on http://localhost:${config.port}`);
});
