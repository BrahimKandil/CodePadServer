import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { col, nextId, nowStamp, row, rows } from '../db.js';
import { config, roleFor } from '../config.js';
import { requireAuth, isFreshAdmin } from '../middleware/auth.js';

const router = Router();

const users = () => col('users');
const publicUser = (u) => ({ id: u.id, username: u.username, email: u.email, role: u.role });
const sign = (u) => jwt.sign({ sub: u.id, role: u.role }, config.jwtSecret, { expiresIn: config.jwtExpires });
const byId = async (id) => row(await users().findOne({ _id: id }));

// A typed search goes into a RegExp, so its metacharacters are data, not syntax.
const escapeRx = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/// `sami.b@esprit.tn` becomes `sa…i.b@…tn` - a person can recognise their own
/// address without the endpoint becoming a directory.
const maskEmail = (email) => {
  const at = String(email || '').indexOf('@');
  if (at < 1) return '';
  const name = email.slice(0, at);
  const domain = email.slice(at + 1);
  const shown = name.length <= 3 ? name : `${name.slice(0, 2)}…${name.slice(-2)}`;
  return `${shown}@…${domain.slice(-2)}`;
};

router.post('/register', async (req, res) => {
  const { username, email, password } = req.body || {};
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'username, email and password are required' });
  }
  if (String(password).length < 6) {
    return res.status(400).json({ error: 'password must be at least 6 characters' });
  }
  const exists = await users().findOne({ $or: [{ username }, { email }] });
  if (exists) return res.status(409).json({ error: 'username or email already taken' });

  const id = await nextId('users');
  const user = {
    _id: id,
    username,
    email,
    password_hash: bcrypt.hashSync(String(password), 10),
    role: roleFor(username),
    created_at: nowStamp(),
  };
  await users().insertOne(user);
  // `row()` before signing: the token's `sub` and the body's `id` must be the
  // plain number, not the raw document, whose key is still `_id`.
  const out = row(user);
  res.status(201).json({ token: sign(out), user: publicUser(out) });
});

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password are required' });
  const found = await users().findOne({ $or: [{ username }, { email: username }] });
  if (!found || !bcrypt.compareSync(String(password), found.password_hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  // Re-derived on every login, so naming an account in ADMIN_USERNAMES promotes
  // it the next time that person signs in rather than only at creation.
  const wanted = roleFor(found.username);
  if (wanted !== found.role) {
    await users().updateOne({ _id: found._id }, { $set: { role: wanted } });
    found.role = wanted;
  }
  const user = row(found);
  res.json({ token: sign(user), user: publicUser(user) });
});

router.get('/me', requireAuth, async (req, res) => {
  const user = await byId(req.user.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user: publicUser(user) });
});

/// A fresh token for a session that is still valid. Without this, the week-old
/// token a student kept in their app simply stops working mid-exercise.
router.post('/refresh', requireAuth, async (req, res) => {
  const user = await byId(req.user.sub);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ token: sign(user), user: publicUser(user) });
});

router.patch('/me', requireAuth, async (req, res) => {
  const { username, email } = req.body || {};
  const user = await users().findOne({ _id: req.user.sub });
  if (!user) return res.status(404).json({ error: 'User not found' });

  const nextName = username === undefined ? user.username : String(username).trim();
  const nextEmail = email === undefined ? user.email : String(email).trim().toLowerCase();
  if (!nextName) return res.status(400).json({ error: 'username cannot be empty' });
  if (nextEmail && !nextEmail.includes('@')) return res.status(400).json({ error: 'email looks invalid' });

  const taken = await users().findOne({
    _id: { $ne: user._id },
    $or: [{ username: nextName }, { email: nextEmail || user.email }],
  });
  if (taken) return res.status(409).json({ error: 'username or email already taken' });

  await users().updateOne({ _id: user._id }, { $set: { username: nextName, email: nextEmail } });
  user.username = nextName;
  user.email = nextEmail;
  // The username can be the admin marker, so the role is re-derived with it.
  const wanted = roleFor(nextName);
  if (wanted !== user.role) {
    await users().updateOne({ _id: user._id }, { $set: { role: wanted } });
    user.role = wanted;
  }
  const updated = row(user);
  res.json({ token: sign(updated), user: publicUser(updated) });
});

router.post('/password', requireAuth, async (req, res) => {
  const { current, next } = req.body || {};
  const user = await users().findOne({ _id: req.user.sub });
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (!current || !next) return res.status(400).json({ error: 'current and next password are required' });
  if (String(next).length < 6) return res.status(400).json({ error: 'password must be at least 6 characters' });
  if (!bcrypt.compareSync(String(current), user.password_hash)) {
    return res.status(401).json({ error: 'Current password is wrong' });
  }
  await users().updateOne({ _id: user._id }, { $set: { password_hash: bcrypt.hashSync(String(next), 10) } });
  res.json({ ok: true });
});

/// Not the admin roster. Sharing needs to turn a typed name or mail into an id,
/// and the whole account list cannot be handed to any signed-in student for that
/// - so this answers with at most 8 rows, and the mail only as a hint: enough to
/// tell `sami.b` from `sami.t`, not enough to harvest addresses.
router.get('/lookup', requireAuth, async (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase();
  if (q.length < 2) return res.json({ items: [] });
  const rx = new RegExp(escapeRx(q), 'i');
  const list = await users().find(
    { $or: [{ username: rx }, { email: rx }] },
    { projection: { username: 1, email: 1 }, limit: 8 },
  ).toArray();
  res.json({
    items: list.map((u) => ({
      id: u._id,
      username: u.username,
      hint: maskEmail(u.email),
    })),
  });
});

/// Admin only: who is on the account, with their quiz and run counts. The
/// list is what makes the role worth having in a school demo. Two grouped
/// counts rather than a count per row: seventeen accounts would otherwise be
/// thirty-four round trips to Frankfurt for one screen.
router.get('/users', requireAuth, async (req, res) => {
  if (!(await isFreshAdmin(req))) return res.status(403).json({ error: 'Forbidden' });
  const [list, runs, quizzes] = await Promise.all([
    users().find({}, { projection: { password_hash: 0 } }).sort({ username: 1 }).toArray(),
    col('executions').aggregate([{ $group: { _id: '$user_id', n: { $sum: 1 } } }]).toArray(),
    col('quiz_attempts').aggregate([{ $group: { _id: '$user_id', n: { $sum: 1 } } }]).toArray(),
  ]);
  const countOf = (grouped) => Object.fromEntries(grouped.map((g) => [g._id, g.n]));
  const runCounts = countOf(runs);
  const quizCounts = countOf(quizzes);
  res.json({
    items: rows(list).map((u) => ({
      ...u,
      runs: runCounts[u.id] ?? 0,
      quizzes: quizCounts[u.id] ?? 0,
    })),
  });
});

/// Admin only: change a role by hand, in case the env list is not enough for
/// the demo. Refuses to demote the last admin, which would lock everyone out.
router.patch('/users/:id/role', requireAuth, async (req, res) => {
  if (!(await isFreshAdmin(req))) return res.status(403).json({ error: 'Forbidden' });
  const { role } = req.body || {};
  if (!['admin', 'student'].includes(role)) return res.status(400).json({ error: 'role must be admin or student' });
  const target = await byId(Number(req.params.id));
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (target.role === 'admin' && role !== 'admin') {
    const admins = await users().countDocuments({ role: 'admin' });
    if (admins <= 1) return res.status(409).json({ error: 'cannot demote the last admin' });
  }
  await users().updateOne({ _id: target.id }, { $set: { role } });
  res.json({ user: publicUser(await byId(target.id)) });
});

export default router;
