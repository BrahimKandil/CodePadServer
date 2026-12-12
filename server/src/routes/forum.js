import { Router } from 'express';
import { col, nextId, nowStamp, row, rows } from '../db.js';
import { requireAuth, isFreshAdmin } from '../middleware/auth.js';

const router = Router();

const threads = () => col('threads');
const replies = () => col('replies');
const votes = () => col('votes');

/// SQLite compared a text parameter against an INTEGER PRIMARY KEY by coercion,
/// so `/threads/abc` simply matched nothing. Mongo compares types strictly, so
/// the path parameter is normalised here: an unusable id answers the same 404
/// the old route did instead of reaching the driver as NaN.
const idOf = (raw) => (Number.isInteger(Number(raw)) ? Number(raw) : null);

/// The old `SELECT COALESCE(SUM(value), 0) FROM votes WHERE thread_id = ?`.
/// Only used by the single-thread routes: the list computes it in bulk.
const scoreOf = async (threadId) => {
  const [summed] = await votes().aggregate([
    { $match: { thread_id: threadId } },
    { $group: { _id: null, s: { $sum: '$value' } } },
  ]).toArray();
  return summed ? summed.s : 0;
};

/// `LIKE '%x%'` in SQLite is an ASCII case-insensitive substring test, hence the
/// `i`. Metacharacters are escaped so a user's `(` is data and not a pattern.
const like = (text) => ({
  $regex: String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  $options: 'i',
});

/// Both numbers the app shows per row are computed, never stored. One pipeline
/// rather than a COUNT and a SUM per thread: eight threads used to be seventeen
/// round trips to Frankfurt, and a forty-thread forum would be eighty-one.
/// `$size` replaces the COUNT subquery and `$sum` the SUM, which yields 0 for a
/// thread with no votes exactly like COALESCE did.
router.get('/threads', async (req, res) => {
  const { tag, q } = req.query;
  const match = {};
  if (tag) match.tags = like(tag);
  if (q) match.title = like(q);

  const list = await threads().aggregate([
    { $match: match },
    { $sort: { _id: -1 } },
    { $lookup: { from: 'users', localField: 'author_id', foreignField: '_id', as: 'author' } },
    // An inner JOIN dropped a thread whose author was gone; unwinding without
    // `preserveNullAndEmptyArrays` keeps that behaviour.
    { $unwind: '$author' },
    { $lookup: { from: 'replies', localField: '_id', foreignField: 'thread_id', as: 'reply_rows' } },
    { $lookup: { from: 'votes', localField: '_id', foreignField: 'thread_id', as: 'vote_rows' } },
    { $addFields: {
        reply_count: { $size: '$reply_rows' },
        score: { $sum: '$vote_rows.value' },
      } },
    { $project: {
        title: 1, tags: 1, created_at: 1,
        author: '$author.username', reply_count: 1, score: 1,
      } },
  ]).toArray();

  res.json({ items: rows(list) });
});

router.post('/threads', requireAuth, async (req, res) => {
  const { title, body, tags } = req.body || {};
  if (!title || !body) return res.status(400).json({ error: 'title and body required' });
  const id = await nextId('threads');
  await threads().insertOne({
    _id: id,
    author_id: req.user.sub,
    title,
    body,
    tags: tags || '',
    // the column used to get this from a SQLite DEFAULT
    created_at: nowStamp(),
  });
  res.status(201).json({ id });
});

router.get('/threads/:id', async (req, res) => {
  const id = idOf(req.params.id);

  const [thread] = id === null ? [] : await threads().aggregate([
    { $match: { _id: id } },
    { $lookup: { from: 'users', localField: 'author_id', foreignField: '_id', as: 'author' } },
    { $unwind: '$author' },
    { $project: {
        author_id: 1, title: 1, body: 1, tags: 1, created_at: 1, edited_at: 1,
        author: '$author.username',
      } },
  ]).toArray();
  if (!thread) return res.status(404).json({ error: 'thread not found' });

  // Two queries for the whole rest of the screen, in parallel: the replies with
  // their author names joined in, and one grouped sum for the score.
  const [list, score] = await Promise.all([
    replies().aggregate([
      { $match: { thread_id: id } },
      { $sort: { _id: 1 } },
      { $lookup: { from: 'users', localField: 'author_id', foreignField: '_id', as: 'author' } },
      { $unwind: '$author' },
      { $project: { body: 1, created_at: 1, author: '$author.username' } },
    ]).toArray(),
    scoreOf(id),
  ]);

  res.json({ thread: { ...row(thread), score }, replies: rows(list) });
});

router.post('/threads/:id/replies', requireAuth, async (req, res) => {
  const id = idOf(req.params.id);
  const t = id === null ? null : await threads().findOne({ _id: id }, { projection: { _id: 1 } });
  if (!t) return res.status(404).json({ error: 'thread not found' });
  const { body } = req.body || {};
  if (!body) return res.status(400).json({ error: 'body required' });
  const replyId = await nextId('replies');
  await replies().insertOne({
    _id: replyId,
    thread_id: t._id,
    author_id: req.user.sub,
    body,
    created_at: nowStamp(),
  });
  res.status(201).json({ id: replyId });
});

router.post('/threads/:id/vote', requireAuth, async (req, res) => {
  const value = Number(req.body?.value);
  if (value !== 1 && value !== -1) return res.status(400).json({ error: 'value must be 1 or -1' });
  const id = idOf(req.params.id);
  const t = id === null ? null : await threads().findOne({ _id: id }, { projection: { _id: 1 } });
  if (!t) return res.status(404).json({ error: 'thread not found' });

  // The unique index on (user_id, thread_id) is the ON CONFLICT target, so the
  // upsert replaces `DO UPDATE SET value = excluded.value`. `_id` only matters
  // on insert. The retry covers the one case the single old statement
  // serialised for free: the same account double-clicking, where both upserts
  // find no row and the loser hits the unique index.
  const key = { user_id: req.user.sub, thread_id: t._id };
  try {
    await votes().updateOne(key, { $set: { value }, $setOnInsert: { _id: await nextId('votes') } },
      { upsert: true });
  } catch (err) {
    if (err.code !== 11000) throw err;
    await votes().updateOne(key, { $set: { value } });
  }
  res.json({ score: await scoreOf(t._id) });
});

router.delete('/threads/:id', requireAuth, async (req, res) => {
  const id = idOf(req.params.id);
  const t = id === null ? null
    : await threads().findOne({ _id: id }, { projection: { author_id: 1 } });
  if (!t) return res.status(404).json({ error: 'thread not found' });
  if (t.author_id !== req.user.sub && !(await isFreshAdmin(req))) {
    return res.status(403).json({ error: 'only author or admin can delete' });
  }
  // ON DELETE CASCADE, spelled out in the handler: the thread plus the two
  // collections that point at it, with no transaction to fall back on. The
  // thread goes first so a failed delete cannot leave a listable orphan.
  await threads().deleteOne({ _id: t._id });
  await Promise.all([
    replies().deleteMany({ thread_id: t._id }),
    votes().deleteMany({ thread_id: t._id }),
  ]);
  res.status(204).end();
});

/// Author fixes their own typo, admin keeps a title from misleading the class.
/// Deliberately does not move `author_id`: a thread is the evidence of who asked.
router.patch('/threads/:id', requireAuth, async (req, res) => {
  const id = idOf(req.params.id);
  const t = id === null ? null : await threads().findOne({ _id: id });
  if (!t) return res.status(404).json({ error: 'thread not found' });
  if (t.author_id !== req.user.sub && !(await isFreshAdmin(req))) {
    return res.status(403).json({ error: 'only author or admin can edit' });
  }
  const set = {};
  if (req.body?.title !== undefined) {
    const title = String(req.body.title).trim().slice(0, 140);
    if (!title) return res.status(400).json({ error: 'title cannot be empty' });
    set.title = title;
  }
  if (req.body?.body !== undefined) {
    const body = String(req.body.body).trim();
    if (!body) return res.status(400).json({ error: 'body cannot be empty' });
    set.body = body.slice(0, 20_000);
  }
  if (req.body?.tags !== undefined) set.tags = String(req.body.tags).trim().slice(0, 120);
  if (Object.keys(set).length === 0) return res.status(400).json({ error: 'nothing to change' });
  set.edited_at = nowStamp();
  await threads().updateOne({ _id: t._id }, { $set: set });
  res.json({ id: t._id, changed: Object.keys(set) });
});

/// The thread route above already lets an admin remove a whole question; this is
/// the smaller hammer, for one answer that is spam or wrong.
router.delete('/replies/:id', requireAuth, async (req, res) => {
  const id = idOf(req.params.id);
  const r = id === null ? null : await replies().findOne({ _id: id });
  if (!r) return res.status(404).json({ error: 'reply not found' });
  if (r.author_id !== req.user.sub && !(await isFreshAdmin(req))) {
    return res.status(403).json({ error: 'only author or admin can delete' });
  }
  await replies().deleteOne({ _id: r._id });
  res.status(204).end();
});

export default router;
