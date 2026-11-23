import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

const scoreOf = (id) =>
  db.prepare('SELECT COALESCE(SUM(value),0) s FROM votes WHERE thread_id = ?').get(id).s;

router.get('/threads', (req, res) => {
  const { tag, q } = req.query;
  let sql = `SELECT t.id, t.title, t.tags, t.created_at, u.username author,
             (SELECT COUNT(*) FROM replies r WHERE r.thread_id = t.id) reply_count
             FROM threads t JOIN users u ON u.id = t.author_id`;
  const cond = []; const params = [];
  if (tag) { cond.push('t.tags LIKE ?'); params.push(`%${tag}%`); }
  if (q) { cond.push('t.title LIKE ?'); params.push(`%${q}%`); }
  if (cond.length) sql += ' WHERE ' + cond.join(' AND ');
  const items = db.prepare(sql + ' ORDER BY t.id DESC').all(...params)
    .map((t) => ({ ...t, score: scoreOf(t.id) }));
  res.json({ items });
});

router.post('/threads', requireAuth, (req, res) => {
  const { title, body, tags } = req.body || {};
  if (!title || !body) return res.status(400).json({ error: 'title and body required' });
  const info = db.prepare('INSERT INTO threads (author_id, title, body, tags) VALUES (?, ?, ?, ?)')
    .run(req.user.sub, title, body, tags || '');
  res.status(201).json({ id: info.lastInsertRowid });
});

router.get('/threads/:id', (req, res) => {
  const t = db.prepare(`SELECT t.*, u.username author FROM threads t JOIN users u ON u.id = t.author_id WHERE t.id = ?`)
    .get(req.params.id);
  if (!t) return res.status(404).json({ error: 'thread not found' });
  const replies = db.prepare(`SELECT r.id, r.body, r.created_at, u.username author
                              FROM replies r JOIN users u ON u.id = r.author_id
                              WHERE r.thread_id = ? ORDER BY r.id`).all(t.id);
  res.json({ thread: { ...t, score: scoreOf(t.id) }, replies });
});

router.post('/threads/:id/replies', requireAuth, (req, res) => {
  const t = db.prepare('SELECT id FROM threads WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'thread not found' });
  const { body } = req.body || {};
  if (!body) return res.status(400).json({ error: 'body required' });
  const info = db.prepare('INSERT INTO replies (thread_id, author_id, body) VALUES (?, ?, ?)')
    .run(t.id, req.user.sub, body);
  res.status(201).json({ id: info.lastInsertRowid });
});

router.post('/threads/:id/vote', requireAuth, (req, res) => {
  const value = Number(req.body?.value);
  if (value !== 1 && value !== -1) return res.status(400).json({ error: 'value must be 1 or -1' });
  const t = db.prepare('SELECT id FROM threads WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'thread not found' });
  db.prepare(`INSERT INTO votes (user_id, thread_id, value) VALUES (?, ?, ?)
              ON CONFLICT(user_id, thread_id) DO UPDATE SET value = excluded.value`)
    .run(req.user.sub, t.id, value);
  res.json({ score: scoreOf(t.id) });
});

router.delete('/threads/:id', requireAuth, (req, res) => {
  const t = db.prepare('SELECT author_id FROM threads WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'thread not found' });
  if (t.author_id !== req.user.sub && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'only author or admin can delete' });
  }
  db.prepare('DELETE FROM threads WHERE id = ?').run(t.id);
  res.status(204).end();
});

export default router;
