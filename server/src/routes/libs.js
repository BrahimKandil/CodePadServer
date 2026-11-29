import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { LibError, libStore } from '../services/libStore.js';

const router = Router();

/// Every handler answers a LibError with the status the store chose, because the
/// difference between "that package needs compiling" (422) and "you are out of
/// budget" (413) is the difference between two different things the student has
/// to do next.
function call(fn) {
  return async (req, res) => {
    try {
      const body = await fn(req, res);
      if (!res.headersSent) res.status(body?.status || 200).json(body?.data ?? body);
    } catch (err) {
      if (err instanceof LibError) return res.status(err.status).json({ error: err.message });
      console.error(err);
      res.status(500).json({ error: 'library install failed' });
    }
  };
}

router.get('/', requireAuth, call((req) => libStore.list(req.user.sub, req.query.language)));

router.post('/', requireAuth, call(async (req) => {
  const data = await libStore.install(req.user.sub, req.body);
  return { status: 201, data };
}));

router.post('/:name/renew', requireAuth, call((req) =>
  libStore.renew(req.user.sub, req.params.name, req.query.language)));

router.delete('/:name', requireAuth, call((req) =>
  libStore.remove(req.user.sub, req.params.name, req.query.language)));

export default router;
